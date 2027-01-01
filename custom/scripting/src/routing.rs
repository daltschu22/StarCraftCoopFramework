//! Deterministic ground routing for the game client and the offline checker.
//! A request reads this frame's terrain only. No cached pointers, global map
//! copies, mutable engine queues or dependence on another player's camera.
use super::{Battlefield, Context, number};
use mlua::{Error, Result, Scope, Table, Value};
use std::cell::Cell;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

type Point = (i16, i16);
type Search<T> = std::result::Result<T, &'static str>;
const MAX_NODES: usize = 4096;
const MAX_PROBES: usize = 65_536;

struct Ground<'a> {
    width: i16,
    height: i16,
    half: i16,
    probe: &'a dyn Fn(i16, i16) -> bool,
    remaining: usize,
    checked: BTreeMap<Point, bool>,
}

impl Ground<'_> {
    fn clear(&mut self, (x, y): Point) -> Search<bool> {
        if let Some(&ok) = self.checked.get(&(x, y)) {
            return Ok(ok);
        }
        if x < self.half
            || y < self.half
            || x > self.width - self.half
            || y > self.height - self.half
        {
            return Ok(false);
        }
        // Request the center of every eight-pixel minitile intersecting
        // the square, including both partial tiles when it straddles one.
        for row in (y - self.half) / 8..=(y + self.half - 1) / 8 {
            for col in (x - self.half) / 8..=(x + self.half - 1) / 8 {
                self.remaining = self.remaining.checked_sub(1).ok_or("limit")?;
                if !(self.probe)(col * 8 + 4, row * 8 + 4) {
                    self.checked.insert((x, y), false);
                    return Ok(false);
                }
            }
        }
        self.checked.insert((x, y), true);
        Ok(true)
    }

    // Each step is at most eight pixels on either axis. Checking both
    // orthogonal corners covers the swept square and forbids corner cutting.
    fn step(&mut self, a: Point, b: Point) -> Search<bool> {
        Ok(self.clear(b)?
            && (a.0 == b.0 || a.1 == b.1 || (self.clear((a.0, b.1))? && self.clear((b.0, a.1))?)))
    }

    fn route(&mut self, from: Point, to: Point) -> Search<Vec<Point>> {
        if !self.clear(from)? || !self.clear(to)? {
            return Err("blocked");
        }
        // Anchor the lattice at the real origin so a unit already in a
        // tight gap doesn't need to snap sideways to start walking.
        let goal = (
            from.0 + (to.0 - from.0) / 8 * 8,
            from.1 + (to.1 - from.1) / 8 * 8,
        );
        let estimate = |(x, y): Point| {
            let dx = u32::from(goal.0.abs_diff(x)) / 8;
            let dy = u32::from(goal.1.abs_diff(y)) / 8;
            dx.max(dy) * 10 + dx.min(dy) * 4
        };
        let mut queue = BinaryHeap::new();
        let mut seen = BTreeMap::from([(from, (0u32, from))]);
        queue.push(Reverse((estimate(from), estimate(from), from)));
        while let Some(Reverse((score, h, p))) = queue.pop() {
            let cost = seen[&p].0;
            if cost + h != score {
                continue;
            }
            // Allow the final short step from any reachable neighbor. The
            // nearest lattice point itself may touch a wall at the goal.
            if p.0.abs_diff(to.0) <= 8 && p.1.abs_diff(to.1) <= 8 && self.step(p, to)? {
                let mut path = vec![to];
                let mut current = p;
                let mut step = (to.0 - p.0, to.1 - p.1);
                while current != from {
                    let prev = seen[&current].1;
                    let incoming = (current.0 - prev.0, current.1 - prev.1);
                    if incoming != step && current != to {
                        if path.len() == 128 {
                            return Err("limit");
                        }
                        path.push(current);
                    }
                    current = prev;
                    step = incoming;
                }
                path.reverse();
                return Ok(path);
            }
            for (dx, dy) in [
                (8, 0),
                (0, 8),
                (-8, 0),
                (0, -8),
                (8, 8),
                (8, -8),
                (-8, 8),
                (-8, -8),
            ] {
                let next = (p.0 + dx, p.1 + dy);
                let next_cost = cost + if dx == 0 || dy == 0 { 10 } else { 14 };
                if seen.get(&next).is_some_and(|v| v.0 <= next_cost) || !self.step(p, next)? {
                    continue;
                }
                if seen.len() >= MAX_NODES {
                    return Err("limit");
                }
                seen.insert(next, (next_cost, p));
                let h = estimate(next);
                queue.push(Reverse((next_cost + h, h, next)));
            }
        }
        Err("unreachable")
    }
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    info: &'s Context,
    map: &'s Battlefield<'_>,
) -> Result<()> {
    let used = Cell::new(false);
    game.set(
        "route",
        scope.create_function(
            move |lua, (x, y, tx, ty, size): (Value, Value, Value, Value, Value)| {
                if used.replace(true) {
                    return Err(Error::runtime("One terrain route per frame"));
                }
                let from = super::orders::position(info, x, y)?;
                let to = super::orders::position(info, tx, ty)?;
                let size = number(size, 8, 32, "footprint")? as i16;
                if size % 8 != 0 {
                    return Err(Error::runtime("Use an 8, 16, 24 or 32 pixel footprint"));
                }
                let mut terrain = Ground {
                    width: info.width as i16,
                    height: info.height as i16,
                    half: size / 2,
                    probe: map.walkable,
                    remaining: MAX_PROBES,
                    checked: BTreeMap::new(),
                };
                let path = match terrain.route(from, to) {
                    Ok(path) => path,
                    Err(reason) => return Ok((None, Some(reason))),
                };
                let points = lua.create_table_with_capacity(path.len(), 0)?;
                for (i, (x, y)) in path.into_iter().enumerate() {
                    let point = lua.create_table_with_capacity(0, 2)?;
                    point.raw_set("x", x)?;
                    point.raw_set("y", y)?;
                    points.raw_set(i + 1, point)?;
                }
                Ok((Some(points), None))
            },
        )?,
    )
}

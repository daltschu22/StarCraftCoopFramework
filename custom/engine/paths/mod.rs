//! Deterministic terrain routing for a native Move order.
//!
//! Coordinates and map dimensions are pixels. Supply a stable test for 8px minitiles,
//! sampled at their centers. Include any additional blockers there and exclude the
//! moving unit itself. Recheck a segment when blockers can change between frames.
//! These are optional waypoints, with no changes to collision or unit state.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BinaryHeap};

pub type Point = (i16, i16);

/// Native inclusive distances from a unit center. Width is left + right + 1.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Footprint {
    pub left: u16,
    pub top: u16,
    pub right: u16,
    pub bottom: u16,
}

const MAX_SIDE: u32 = 512 * 32;
const MAX_BODY: i32 = 64;
const CELL: i32 = 8;
const MAX_POINTS: usize = 128;

/// Suggested shared allowance for one synchronized batch, independent of CPU speed.
/// Enough for 12 unobstructed diagonals on a 512-tile map with a 17×20 footprint.
/// The node charge also bounds priority queue work on small-footprint failures.
pub const BATCH_BUDGET: usize = 240_000;
const NODE: usize = 96;
// Allow a full diagonal sweep across 2048 columns even with a 64px body
// (up to 18 minitiles per column at a 45-degree slope).
const DIRECT: usize = 40_000;
const COARSE: usize = 196_608;
const FINE: usize = 262_144;
const SMOOTH: usize = 65_536;

/// Returns waypoints after the origin, always ending at the exact requested pixel.
/// One point means the move is already clear. None means keep native handling
/// (including unreachable, occupied, invalid or over-budget requests).
#[allow(dead_code)]
pub fn route(
    width: u32,
    height: u32,
    footprint: Footprint,
    from: Point,
    to: Point,
    walkable: impl FnMut(i16, i16) -> bool,
) -> Option<Vec<Point>> {
    let mut budget = BATCH_BUDGET;
    route_limited(width, height, footprint, from, to, &mut budget, walkable)
}

/// Share a deterministic budget across a selection. One credit per minitile
/// inspected (including cached tests), plus NODE for each frontier pop.
/// Never accept an unchecked edge when work runs out.
pub fn route_limited(
    width: u32,
    height: u32,
    footprint: Footprint,
    from: Point,
    to: Point,
    budget: &mut usize,
    walkable: impl FnMut(i16, i16) -> bool,
) -> Option<Vec<Point>> {
    let mut grid = Grid::new(width, height, footprint, walkable)?;
    grid.remaining = *budget;
    let result = grid.plan(from, to);
    *budget = grid.remaining;
    result
}

/// Checks the entire swept footprint, including both endpoints and corner tiles.
#[allow(dead_code)]
pub fn clear_segment(
    width: u32,
    height: u32,
    footprint: Footprint,
    from: Point,
    to: Point,
    walkable: impl FnMut(i16, i16) -> bool,
) -> bool {
    Grid::new(width, height, footprint, walkable)
        .is_some_and(|mut grid| grid.sweep(from, to) == Ok(true))
}

/// Index of the furthest directly reachable remaining waypoint in route order.
/// Returns None if no segment is clear or the shared recheck budget runs out.
#[allow(dead_code)]
pub fn next_visible(
    width: u32,
    height: u32,
    footprint: Footprint,
    from: Point,
    remaining: &[Point],
    walkable: impl FnMut(i16, i16) -> bool,
) -> Option<usize> {
    if remaining.is_empty() || remaining.len() > MAX_POINTS {
        return None;
    }
    let mut grid = Grid::new(width, height, footprint, walkable)?;
    for (index, &point) in remaining.iter().enumerate().rev() {
        if grid.sweep(from, point).ok()? {
            return Some(index);
        }
    }
    None
}

struct Grid<F> {
    width: i32,
    height: i32,
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    walkable: F,
    remaining: usize,
    work: usize,
    cache: Vec<u32>,
}

impl<F: FnMut(i16, i16) -> bool> Grid<F> {
    fn new(width: u32, height: u32, body: Footprint, walkable: F) -> Option<Self> {
        let Footprint {
            left,
            top,
            right,
            bottom,
        } = body;
        let (left, top, right, bottom) = (left as i32, top as i32, right as i32, bottom as i32);
        if !(8..=MAX_SIDE).contains(&width)
            || !(8..=MAX_SIDE).contains(&height)
            || width % 8 != 0
            || height % 8 != 0
            || left + right >= MAX_BODY
            || top + bottom >= MAX_BODY
        {
            return None;
        }
        Some(Self {
            width: width as i32,
            height: height as i32,
            left,
            top,
            right,
            bottom,
            walkable,
            remaining: DIRECT,
            work: DIRECT,
            cache: Vec::new(),
        })
    }

    fn plan(&mut self, from: Point, to: Point) -> Option<Vec<Point>> {
        if !self.sweep(from, from).ok()? || !self.sweep(to, to).ok()? {
            return None;
        }
        if self.sweep(from, to).ok()? {
            return Some(vec![to]);
        }

        // Most commands are direct. Allocate scratch storage only for a detour.
        if self.remaining < NODE {
            return None;
        }
        self.cache.resize(8192, 0);
        let start = self.align(from);
        if !self.sweep(from, start).ok()? {
            return None;
        }
        if distance(start, to).0 >= 512 {
            // Leave a quarter for a fresh fine search if a narrow opening
            // cannot be reached on this particular coarse grid.
            self.work = COARSE.min(self.remaining - self.remaining / 4);
            if let Some(points) = self.search(from, start, to, 32, 4096) {
                return Some(points);
            }
        }
        self.work = FINE;
        self.search(from, start, to, 8, 8192)
    }

    fn charge(&mut self, amount: usize) -> Result<(), ()> {
        self.work = self.work.checked_sub(amount).ok_or(())?;
        if self.remaining < amount {
            self.remaining = 0;
            return Err(());
        }
        self.remaining -= amount;
        Ok(())
    }

    fn fits(&self, x: i32, y: i32) -> bool {
        x >= self.left
            && y >= self.top
            && x + self.right < self.width
            && y + self.bottom < self.height
    }

    // Center the smallest possible cell span inside the starting footprint's
    // touched minitiles. An off-grid origin can still enter a one-cell gate.
    fn align(&self, (x, y): Point) -> Point {
        fn axis(n: i16, before: i32, after: i32) -> i16 {
            let base = ((n as i32 - before) / CELL) * CELL;
            let slack = CELL - 1 - (before + after) % CELL;
            (base + before + (slack + 1) / 2) as i16
        }
        (
            axis(x, self.left, self.right),
            axis(y, self.top, self.bottom),
        )
    }

    // Cache only within this request. A collision just invokes the probe again.
    // Charge the same deterministic work for hits as for misses.
    fn open(&mut self, col: i32, row: i32) -> Result<bool, ()> {
        self.charge(1)?;
        let x = (col * CELL + 4) as i16;
        let y = (row * CELL + 4) as i16;
        if self.cache.is_empty() {
            return Ok((self.walkable)(x, y));
        }
        let key = ((row as u32) << 11 | col as u32) + 1;
        let index = (key.wrapping_mul(0x9e3779b9) >> 19) as usize;
        let entry = self.cache[index];
        if entry >> 1 == key {
            return Ok(entry & 1 != 0);
        }
        let pass = (self.walkable)(x, y);
        self.cache[index] = (key << 1) | u32::from(pass);
        Ok(pass)
    }

    // Intersect each column with the swept pixel rectangle. Keep the y
    // intersections as integer numerators over dx. Half-open pixel bounds
    // let a unit slide along a wall while still checking oblique corners.
    // Even at MAX_SIDE all intermediate products and sums fit in i32.
    fn sweep(&mut self, a: Point, b: Point) -> Result<bool, ()> {
        let (a, b) = if a.0 > b.0 { (b, a) } else { (a, b) };
        let (x, y) = (a.0 as i32, a.1 as i32);
        let (end_x, end_y) = (b.0 as i32, b.1 as i32);
        if !self.fits(x, y) || !self.fits(end_x, end_y) {
            return Ok(false);
        }
        let (dx, dy) = (end_x - x, end_y - y);
        for col in (x - self.left) / CELL..=(end_x + self.right) / CELL {
            let (first, last) = if dx == 0 || dy == 0 {
                (
                    (y.min(end_y) - self.top) / CELL,
                    (y.max(end_y) + self.bottom) / CELL,
                )
            } else {
                let lo = (col * CELL - self.right - 1 - x).max(0) * dy;
                let hi = ((col + 1) * CELL + self.left - x).min(dx) * dy;
                let first = ((y - self.top) * dx + lo.min(hi)) / (CELL * dx);
                let last = ((y + self.bottom + 1) * dx + lo.max(hi) - 1) / (CELL * dx);
                (first, last)
            };
            for row in first..=last {
                if !self.open(col, row)? {
                    return Ok(false);
                }
            }
        }
        Ok(true)
    }

    // Weighted octile A*. Break ties by distance and finally pixel coordinates.
    // Check full edges even at the coarser resolution. The coarse grid can
    // miss a gate but can't jump a wall. No budgets depend on elapsed time.
    fn search(
        &mut self,
        origin: Point,
        start: Point,
        goal: Point,
        step: i16,
        limit: usize,
    ) -> Option<Vec<Point>> {
        let mut frontier = BinaryHeap::new();
        let mut seen = BTreeMap::new();
        frontier.push(Reverse((0, 0, start)));
        seen.insert(start, (0, start, false));
        for _ in 0..limit {
            self.charge(NODE).ok()?;
            let Reverse((_, _, pos)) = frontier.pop()?;
            let node = seen.get_mut(&pos)?;
            if node.2 {
                continue;
            }
            node.2 = true;
            let cost = node.0;
            if distance(pos, goal).0 <= step as i32 && self.sweep(pos, goal).ok()? {
                let mut path = vec![goal];
                let mut p = pos;
                while p != start {
                    extend(&mut path, p);
                    p = seen[&p].1;
                }
                extend(&mut path, start);
                extend(&mut path, origin);
                path.reverse();
                return self.simplify(&path);
            }
            for (x, y) in [
                (-step, 0),
                (step, 0),
                (0, -step),
                (0, step),
                (-step, -step),
                (-step, step),
                (step, -step),
                (step, step),
            ] {
                let next = (pos.0 + x, pos.1 + y);
                let g = cost + step as i32 * if x == 0 || y == 0 { 10 } else { 14 };
                if seen
                    .get(&next)
                    .is_some_and(|&(prev, _, closed)| closed || prev <= g)
                    || !self.sweep(pos, next).ok()?
                {
                    continue;
                }
                if seen.len() >= 16384 {
                    return None;
                }
                seen.insert(next, (g, pos, false));
                let (long, short) = distance(next, goal);
                let h = 10 * long + 4 * short;
                frontier.push(Reverse((g + 2 * h, h, next)));
            }
        }
        None
    }

    // Bounded lookahead after collinear runs have been collapsed. On budget
    // exhaustion the original adjacent segments remain fully checked.
    fn simplify(&mut self, path: &[Point]) -> Option<Vec<Point>> {
        self.work = SMOOTH;
        let mut result = Vec::new();
        let mut index = 0;
        while index + 1 < path.len() {
            if result.len() == MAX_POINTS {
                return None;
            }
            let mut next = index + 1;
            for candidate in (index + 2..=(index + 12).min(path.len() - 1)).rev() {
                match self.sweep(path[index], path[candidate]) {
                    Ok(true) => {
                        next = candidate;
                        break;
                    }
                    Ok(false) => {}
                    Err(()) => break,
                }
            }
            result.push(path[next]);
            index = next;
        }
        Some(result)
    }
}

fn distance(a: Point, b: Point) -> (i32, i32) {
    let dx = (a.0 as i32 - b.0 as i32).abs();
    let dy = (a.1 as i32 - b.1 as i32).abs();
    (dx.max(dy), dx.min(dy))
}

fn extend(points: &mut Vec<Point>, next: Point) {
    let n = points.len();
    let b = points[n - 1];
    if b == next {
        return;
    }
    if n >= 2 {
        let a = points[n - 2];
        let ab = ((b.0 - a.0) as i32, (b.1 - a.1) as i32);
        let bc = ((next.0 - b.0) as i32, (next.1 - b.1) as i32);
        if ab.0 * bc.1 == ab.1 * bc.0 && ab.0 * bc.0 + ab.1 * bc.1 > 0 {
            points[n - 1] = next;
            return;
        }
    }
    points.push(next);
}

#[cfg(test)]
mod tests;

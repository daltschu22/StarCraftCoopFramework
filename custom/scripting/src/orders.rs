//! A bounded simulation snapshot. No game pointers are retained by these
//! commands. The engine commits the entire checked batch after the Lua tick.
use super::{Context, Effects, MAX_WRITES, UnitEdit, Units, number, slot, units::id};
use mlua::{Error, Result, Scope, Table, Value};
use serde::Serialize;
use std::cell::{Cell, RefCell};

pub struct Battlefield<'a> {
    pub switches: [u8; 32],
    pub locations: Vec<super::Location>,
    pub walkable: &'a dyn Fn(i16, i16) -> bool,
    pub fits: &'a dyn Fn(u32, i16, i16) -> bool,
    pub removable: &'a dyn Fn(u32) -> bool,
    pub alliances: [[u8; 12]; 12],
    pub selected: [Vec<u32>; 8],
}
impl Default for Battlefield<'_> {
    fn default() -> Self {
        let mut alliances = [[0; 12]; 12];
        for (i, row) in alliances.iter_mut().enumerate() {
            row[i] = 1
        }
        Self {
            switches: [0; 32],
            locations: Vec::new(),
            walkable: &|_, _| true,
            fits: &|_, _, _| true,
            removable: &|_| true,
            alliances,
            selected: Default::default(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Order {
    Stop,
    Hold,
    Move,
    Attack(u32),
    AttackMove,
    Patrol,
}
impl Order {
    pub fn code(&self) -> u8 {
        match self {
            Self::Stop => 1,
            Self::Hold => 107,
            Self::Move => 6,
            Self::Attack(_) => 10,
            Self::AttackMove => 14,
            Self::Patrol => 152,
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Command {
    pub order: Order,
    pub x: i16,
    pub y: i16,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Spawn {
    pub slot: u8,
    pub kind: u16,
    pub x: i16,
    pub y: i16,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Ending {
    Kill(Option<u32>),
    Remove,
}

pub(super) fn position(info: &Context, x: Value, y: Value) -> Result<(i16, i16)> {
    Ok((
        number(x, 0, i64::from(info.width) - 1, "map x")? as i16,
        number(y, 0, i64::from(info.height) - 1, "map y")? as i16,
    ))
}

fn active(units: &Units, e: &Effects, key: u32) -> bool {
    units.get(&key).is_some_and(|u| !u.invincible) && !e.endings.contains_key(&key)
}

fn edit(e: &mut Effects, key: u32) -> Result<&mut UnitEdit> {
    if e.unit_writes.len() >= MAX_WRITES && !e.unit_writes.contains_key(&key) {
        return Err(Error::runtime("Too many unit changes in one frame"));
    }
    Ok(e.unit_writes.entry(key).or_default())
}
pub(super) fn reads<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    info: &'s Context,
    map: &'s Battlefield<'_>,
    selected: bool,
) -> Result<()> {
    game.set(
        "map",
        scope.create_function(|lua, ()| {
            let t = lua.create_table_with_capacity(0, 2)?;
            t.raw_set("width", info.width)?;
            t.raw_set("height", info.height)?;
            Ok(t)
        })?,
    )?;
    let calls = Cell::new(0);
    game.set(
        "walkable",
        scope.create_function(move |_, (x, y)| {
            if calls.get() >= 2048 {
                return Err(Error::runtime("Walkability query limit reached"));
            }
            calls.set(calls.get() + 1);
            let (x, y) = position(info, x, y)?;
            Ok((map.walkable)(x, y))
        })?,
    )?;
    game.set(
        "allied",
        scope.create_function(|_, (a, b)| {
            Ok(map.alliances[(slot(a)? - 1) as usize][(slot(b)? - 1) as usize] != 0)
        })?,
    )?;
    if selected {
        let calls = Cell::new(0);
        game.set(
            "selected",
            scope.create_function(move |lua, p: Value| {
                if calls.get() >= 64 {
                    return Err(Error::runtime("Selection read limit reached"));
                }
                calls.set(calls.get() + 1);
                lua.create_sequence_from(
                    map.selected[(slot(p)? - 1) as usize]
                        .iter()
                        .take(12)
                        .copied(),
                )
            })?,
        )?;
    }
    Ok(())
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    info: &'s Context,
    map: &'s Battlefield<'_>,
    units: &'s Units,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    game.set(
        "order",
        scope.create_function(
            move |_, (key, name, a, b): (Value, Value, Value, Value)| {
                let key = id(key)?;
                let Value::String(name) = name else {
                    return Err(Error::runtime("Expected order name"));
                };
                let (order, point) = match &*name.to_str()? {
                    "stop" if a.is_nil() && b.is_nil() => (Order::Stop, None),
                    "hold" if a.is_nil() && b.is_nil() => (Order::Hold, None),
                    "attack" if b.is_nil() => {
                        let target = id(a)?;
                        let Some(u) = units.get(&target) else { return Ok(false) };
                        if target == key || !active(units, &effects.borrow(), target) {
                            return Ok(false);
                        }
                        (Order::Attack(target), Some((u.x,u.y)))
                    }
                    name @ ("move" | "attack_move" | "patrol") => {
                        let point = if b.is_nil() {
                            let target = id(a)?;
                            let Some(u) = units.get(&target) else { return Ok(false) };
                            if effects.borrow().endings.contains_key(&target) { return Ok(false) }
                            (u.x, u.y)
                        } else {
                            position(info,a,b)?
                        };
                        let order = match name {
                            "move" => Order::Move,
                            "patrol" => Order::Patrol,
                            _ => Order::AttackMove,
                        };
                        (order, Some(point))
                    }
                    _ => return Err(Error::runtime(
                        "Use stop, hold, move, attack, attack_move or patrol with the matching arguments"
                    )),
                };
                let Some(u) = units.get(&key) else { return Ok(false) };
                let mut e = effects.borrow_mut();
                let stun = e.unit_writes.get(&key).map_or(u.stun_ticks, |edit| edit.stun_after(u.stun_ticks));
                if !active(units,&e,key) || u.building || u.disabled || stun > 0 {
                    return Ok(false)
                }
                let (x,y) = point.unwrap_or((u.x,u.y));
                e.orders.insert(key,Command{order,x,y});
                if e.orders.len() > 64 {
                    return Err(Error::runtime("Too many orders in one frame"));
                }
                Ok(true)
            },
        )?,
    )?;
    game.set(
        "set_energy",
        scope.create_function(|_, (key, amount)| {
            let key = id(key)?;
            let value = number(amount, 0, 255, "energy")? as u16;
            let mut e = effects.borrow_mut();
            if !active(units, &e, key) {
                return Ok(false);
            }
            edit(&mut e, key)?.energy = Some(value);
            Ok(true)
        })?,
    )?;
    game.set(
        "move_to",
        scope.create_function(|_, (key, x, y)| {
            let key = id(key)?;
            let point = position(info, x, y)?;
            let mut e = effects.borrow_mut();
            if !active(units, &e, key) || units[&key].building || !(map.fits)(key, point.0, point.1)
            {
                return Ok(false);
            }
            e.moves.insert(key, point);
            if e.moves.len() > 64 {
                return Err(Error::runtime("Too many moves in one frame"));
            }
            Ok(true)
        })?,
    )?;
    game.set(
        "create",
        scope.create_function(|_, (p, k, x, y)| {
            let slot = slot(p)?;
            let kind = number(k, 0, 227, "unit type")? as u16;
            let (x, y) = position(info, x, y)?;
            // A subunit, projectile, spell or resource cannot be requested as
            // a standalone unit. Reject unsupported kinds before the game call.
            if !creatable(kind) {
                return Ok(false);
            }
            let mut e = effects.borrow_mut();
            if e.spawns.len() >= 8 {
                return Err(Error::runtime("Too many creations in one frame"));
            }
            e.spawns.push(Spawn { slot, kind, x, y });
            Ok(true)
        })?,
    )?;
    for remove in [false, true] {
        let checks = Cell::new(0);
        game.set(
            if remove { "remove" } else { "kill" },
            scope.create_function(move |_, (key, by): (Value, Value)| {
                let key = id(key)?;
                if remove && !by.is_nil() {
                    return Err(Error::runtime("Removal does not take a killer"));
                }
                let by = if by.is_nil() { None } else { Some(id(by)?) };
                let mut e = effects.borrow_mut();
                if !active(units, &e, key)
                    || by.is_some_and(|v| {
                        v == key || !units.contains_key(&v) || e.endings.contains_key(&v)
                    })
                {
                    return Ok(false);
                }
                if e.endings
                    .values()
                    .any(|end| *end == Ending::Kill(Some(key)))
                {
                    return Ok(false);
                }
                if remove {
                    if checks.get() >= 32 {
                        return Err(Error::runtime("Too many removal checks in one frame"));
                    }
                    checks.set(checks.get() + 1);
                    if !(map.removable)(key) {
                        return Ok(false);
                    }
                }
                if e.endings.len() >= 16 {
                    return Err(Error::runtime(
                        "Too many unit deaths or removals in one frame",
                    ));
                }
                e.orders
                    .retain(|k, c| *k != key && c.order != Order::Attack(key));
                e.moves.remove(&key);
                e.unit_writes.remove(&key);
                e.endings.insert(
                    key,
                    if remove {
                        Ending::Remove
                    } else {
                        Ending::Kill(by)
                    },
                );
                Ok(true)
            })?,
        )?;
    }
    Ok(())
}

pub fn creatable(kind: u16) -> bool {
    // Standard movable units and heroes. Deliberately exclude turrets,
    // transient missiles, internal occupants, disabled entries and spells.
    matches!(kind,0..=3|5|7..=12|15..=17|19..=23|25|27..=30|32|34|37..=44|46|48..=58|60..=72|74..=84|86..=89|93..=96|98..=100|102..=104)
}
pub(super) fn looks<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    units: &'s Units,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    for (name, max) in [("set_facing", 255), ("set_lift", 127), ("set_layer", 31)] {
        game.set(
            name,
            scope.create_function(move |_, (key, value)| {
                let key = id(key)?;
                let value = number(value, 0, max, name)? as u8;
                let mut e = effects.borrow_mut();
                if !active(units, &e, key) {
                    return Ok(false);
                }
                let write = edit(&mut e, key)?;
                match name {
                    "set_facing" => write.facing = Some(value),
                    "set_lift" => write.lift = Some(value),
                    _ => write.layer = Some(value),
                }
                Ok(true)
            })?,
        )?;
    }
    Ok(())
}

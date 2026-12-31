//! Frame-local copies of synchronized game data. Lua never holds an engine unit.
use super::{Effects, MAX_WRITES, number, slot};
use mlua::{Error, Result, Scope, Table, Value};
use serde::{Deserialize, Serialize};
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
};

pub type Units = BTreeMap<u32, UnitState>;

// Engine tags identify the current occupant of a slot but have a finite
// generation field. Issue our own increasing IDs and retire absent units.
#[derive(Default)]
pub struct Handles {
    next: u32,
    active: BTreeMap<u32, u32>,
}

impl Handles {
    pub fn lookup(&self, tag: u32) -> Option<u32> {
        self.active.get(&tag).copied()
    }

    pub fn refresh<T>(&mut self, by_tag: &BTreeMap<u32, T>) -> Option<BTreeMap<u32, u32>> {
        self.active.retain(|tag, _| by_tag.contains_key(tag));
        let mut ids = BTreeMap::new();
        for tag in by_tag.keys() {
            let id = match self.active.get(tag) {
                Some(id) => *id,
                None => {
                    self.next = self.next.checked_add(1)?;
                    self.active.insert(*tag, self.next);
                    self.next
                }
            };
            ids.insert(id, *tag);
        }
        Some(ids)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnitState {
    pub slot: u8,
    pub kind: u16,
    pub x: i16,
    pub y: i16,
    pub hp: u32,
    pub max_hp: u32,
    #[serde(default)]
    pub hp256: u32,
    #[serde(default)]
    pub facing: u8,
    #[serde(default)]
    pub target: Option<u32>,
    #[serde(default)]
    pub target_x: i16,
    #[serde(default)]
    pub target_y: i16,
    #[serde(default)]
    pub animation: u8,
    #[serde(default)]
    pub script: Option<u16>,
    #[serde(default)]
    pub lift: i8,
    #[serde(default)]
    pub layer: u8,
    #[serde(default)]
    pub kills: u8,
    #[serde(default)]
    pub shields: u32,
    #[serde(default)]
    pub max_shields: u32,
    #[serde(default)]
    pub energy: u16,
    #[serde(default)]
    pub order: u8,
    #[serde(default)]
    pub air: bool,
    #[serde(default)]
    pub building: bool,
    #[serde(default)]
    pub invincible: bool,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub stun_ticks: u8,
    #[serde(default)]
    pub ground_cooldown: u8,
    #[serde(default)]
    pub air_cooldown: u8,
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Serialize)]
pub struct UnitEdit {
    pub pose: Option<super::Pose>,
    pub energy: Option<u16>,
    pub facing: Option<u8>,
    pub lift: Option<u8>,
    pub layer: Option<u8>,
    pub hp: Option<u32>,
    pub shields: Option<u32>,
    pub stun_ticks: u8,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub replace_stun: bool,
    pub delay: u8,
}

impl UnitEdit {
    /// The same resolution applies to Lua reads, orders, fixtures and the
    /// engine. Only an explicit set_stun may shorten a native timer.
    pub fn stun_after(&self, current: u8) -> u8 {
        if self.replace_stun {
            self.stun_ticks
        } else {
            current.max(self.stun_ticks)
        }
    }

    pub fn apply(self, u: &mut UnitState) {
        if let Some(pose) = self.pose {
            u.animation = pose.animation
        }
        if let Some(v) = self.energy {
            u.energy = v
        }
        if let Some(v) = self.facing {
            u.facing = v
        }
        if let Some(v) = self.lift {
            u.lift = v as i8
        }
        if let Some(v) = self.layer {
            u.layer = v
        }
        if let Some(hp) = self.hp {
            u.hp256 = hp * 256;
            u.hp = hp
        }
        if let Some(shields) = self.shields {
            u.shields = shields
        }
        u.stun_ticks = self.stun_after(u.stun_ticks);
        u.ground_cooldown = u.ground_cooldown.max(self.delay);
        u.air_cooldown = u.air_cooldown.max(self.delay);
    }
}

pub(super) fn id(v: Value) -> Result<u32> {
    Ok(number(v, 1, u32::MAX.into(), "unit handle")? as u32)
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    units: &'s Units,
    effects: &'s RefCell<Effects>,
    soft: bool,
    stun_control: bool,
    nearby: bool,
) -> Result<()> {
    // Lua instruction accounting does not include work performed inside
    // host functions. Bound full scans and copied records independently.
    let scans = std::rc::Rc::new(Cell::new(0_u32));
    let scan = move |lua: &mlua::Lua, p: Value, kind: Value, circle: Option<(i64, i64, i64)>| {
        if scans.get() >= 32 {
            return Err(Error::runtime("Unit scan limit reached"));
        }
        scans.set(scans.get() + 1);
        let player = if p.is_nil() { None } else { Some(slot(p)?) };
        let kind = if kind.is_nil() {
            None
        } else {
            Some(number(kind, 0, 227, "unit type")? as u16)
        };
        let effects = effects.borrow();
        lua.create_sequence_from(units.iter().filter_map(|(id, u)| {
            (player.is_none_or(|p| p == u.slot)
                && kind.is_none_or(|t| t == u.kind)
                && circle.is_none_or(|(x, y, r)| {
                    let dx = i64::from(u.x) - x;
                    let dy = i64::from(u.y) - y;
                    dx * dx + dy * dy <= r * r
                })
                && !effects.endings.contains_key(id))
            .then_some(*id)
        }))
    };
    if nearby {
        let scan = scan.clone();
        game.set(
            "nearby",
            scope.create_function(
                move |lua, (x, y, r, p, kind): (Value, Value, Value, Value, Value)| {
                    let circle = (
                        number(x, 0, 16384, "x")?,
                        number(y, 0, 16384, "y")?,
                        number(r, 0, 32768, "radius")?,
                    );
                    scan(lua, p, kind, Some(circle))
                },
            )?,
        )?;
    }
    game.set(
        "units",
        scope.create_function(move |lua, (p, kind): (Value, Value)| scan(lua, p, kind, None))?,
    )?;
    let reads = Cell::new(0_u32);
    game.set(
        "unit",
        scope.create_function(move |lua, key: Value| {
            if reads.get() >= 2048 {
                return Err(Error::runtime("Unit read limit reached"));
            }
            reads.set(reads.get() + 1);
            let handle = id(key)?;
            let Some(mut u) = units.get(&handle).copied() else {
                return Ok(None);
            };
            let effects = effects.borrow();
            if effects.endings.contains_key(&handle) {
                return Ok(None);
            }
            if let Some(edit) = effects.unit_writes.get(&handle) {
                edit.apply(&mut u)
            }
            let t = lua.create_table_with_capacity(0, 27)?;
            t.set(
                "hp256",
                if u.hp256 == 0 {
                    u.hp.saturating_mul(256)
                } else {
                    u.hp256
                },
            )?;
            t.set("target", u.target)?;
            t.set("target_x", u.target_x)?;
            t.set("target_y", u.target_y)?;
            t.set("facing", u.facing)?;
            t.set("lift", u.lift)?;
            t.set("layer", u.layer)?;
            t.set("animation", u.animation)?;
            t.set("kills", u.kills)?;
            t.set("id", handle)?;
            t.set("slot", u.slot)?;
            t.set("type", u.kind)?;
            t.set("x", u.x)?;
            t.set("y", u.y)?;
            t.set("hp", u.hp)?;
            t.set("max_hp", u.max_hp)?;
            t.set("shields", u.shields)?;
            t.set("max_shields", u.max_shields)?;
            t.set("energy", u.energy)?;
            t.set("order", u.order)?;
            t.set("air", u.air)?;
            t.set("building", u.building)?;
            t.set("invincible", u.invincible)?;
            t.set("disabled", u.disabled || u.stun_ticks != 0)?;
            t.set("stun_ticks", u.stun_ticks)?;
            t.set("ground_cooldown", u.ground_cooldown)?;
            t.set("air_cooldown", u.air_cooldown)?;
            Ok(Some(t))
        })?,
    )?;
    for name in ["set_hp", "set_shields", "stun", "delay_attacks", "set_stun"] {
        if name == "set_stun" && !stun_control {
            continue;
        }
        let soft = soft || name == "set_stun";
        game.set(
            name,
            scope.create_function(move |_, (key, v): (Value, Value)| {
                let handle = id(key)?;
                if soft {
                    let (lo, hi) = match name {
                        "set_hp" => (1, 8388607),
                        "set_shields" => (0, 65535),
                        "set_stun" => (0, 255),
                        _ => (1, 255),
                    };
                    number(v.clone(), lo, hi, "unit edit")?;
                    if effects.borrow().endings.contains_key(&handle)
                        || units.get(&handle).is_none_or(|unit| {
                            unit.invincible
                                || (name == "set_shields" && unit.max_shields == 0)
                                || (matches!(name, "stun" | "set_stun") && unit.building)
                        })
                    {
                        return Ok(mlua::MultiValue::from_vec(vec![Value::Boolean(false)]));
                    }
                }
                let unit = units
                    .get(&handle)
                    .ok_or_else(|| Error::runtime("Inactive unit handle"))?;
                if unit.invincible {
                    return Err(Error::runtime("Cannot change an invincible unit"));
                }
                let mut pending = effects.borrow_mut();
                if pending.endings.contains_key(&handle) {
                    return Err(Error::runtime("Inactive unit handle"));
                }
                let writes = &mut pending.unit_writes;
                if writes.len() >= MAX_WRITES && !writes.contains_key(&handle) {
                    return Err(Error::runtime("Too many unit changes in one frame"));
                }
                let change = writes.entry(handle).or_default();
                match name {
                    "set_hp" => change.hp = Some(number(v, 1, unit.max_hp.into(), "HP")? as u32),
                    "set_shields" if unit.max_shields > 0 => {
                        change.shields =
                            Some(number(v, 0, unit.max_shields.into(), "shields")? as u32)
                    }
                    "delay_attacks" => {
                        change.delay = change.delay.max(number(v, 1, 255, "attack delay")? as u8)
                    }
                    "stun" if !unit.building => {
                        change.stun_ticks = change
                            .stun_ticks
                            .max(number(v, 1, 255, "stun ticks")? as u8)
                    }
                    "set_stun" if !unit.building => {
                        change.stun_ticks = number(v, 0, 255, "stun ticks")? as u8;
                        change.replace_stun = true;
                    }
                    _ => return Err(Error::runtime("Unit does not support this change")),
                }
                Ok(if soft {
                    mlua::MultiValue::from_vec(vec![Value::Boolean(true)])
                } else {
                    mlua::MultiValue::new()
                })
            })?,
        )?;
    }
    Ok(())
}

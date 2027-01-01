//! Runtime for extended tables in the opt-in x64 client and offline checker.
//! These are owned simulation data, never pointers or paths supplied by a pack.
#![forbid(unsafe_code)]
pub mod dat;
pub mod mission;
pub mod side;
#[cfg(test)]
mod tests;

use crate::{Context, Counter, Effects, MAX_WRITES, Spawn, number, slot};
use mission::{Action, Limits};
use mlua::{Error, Result, Scope, Table, Value};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

const FAMILIES: &[(&str, usize)] = &[
    ("units", 261),
    ("weapons", 130),
    ("flingy", 209),
    ("sprites", 517),
    ("images", 999),
    ("upgrades", 61),
    ("techdata", 44),
    ("orders", 189),
    ("buttons", 1),
    ("portdata", 1),
    ("mapdata", 1),
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    tables: Vec<String>,
    #[serde(default)]
    briefing: bool,
    #[serde(default)]
    availability: bool,
    #[serde(default)]
    choices: Vec<(i32, u16)>,
}

pub(crate) struct Runtime {
    tables: BTreeMap<String, dat::Table>,
    storage: side::Storage,
    mission: mission::Mission,
    choices: Vec<(i32, u16)>,
    prepared: Option<mission::Plan>,
    specified: BTreeSet<(usize, usize, usize)>,
}

fn required<B: AsRef<[u8]>>(
    lookup: &mut impl FnMut(&str) -> Option<B>,
    key: &str,
    max: usize,
) -> Result<B> {
    let path = format!("scmod/data/{key}");
    let data = lookup(&path).ok_or_else(|| Error::runtime(format!("Missing {path}")))?;
    if data.as_ref().len() > max {
        return Err(Error::runtime(format!("Oversized {path}")));
    }
    Ok(data)
}

impl Runtime {
    pub(crate) fn load<B: AsRef<[u8]>>(lookup: &mut impl FnMut(&str) -> Option<B>) -> Result<Self> {
        let config: Config =
            serde_json::from_slice(required(lookup, "engine.json", 8192)?.as_ref())
                .map_err(|e| Error::runtime(format!("Invalid engine.json: {e}")))?;
        let mut tables = BTreeMap::new();
        let mut total = 0usize;
        for name in config.tables {
            let Some(&(_, min)) = FAMILIES.iter().find(|(n, _)| *n == name) else {
                return Err(Error::runtime("Unknown Dat+ family"));
            };
            if tables.contains_key(&name) {
                return Err(Error::runtime("Repeated Dat+ family"));
            }
            let file = format!("{name}.dat");
            let data = required(lookup, &file, 8 * 1024 * 1024)?;
            let t = dat::decode(&name, data.as_ref())
                .map_err(|e| Error::runtime(format!("{file}: {e}")))?;
            if t.entries < min {
                return Err(Error::runtime(format!("{file} needs at least {min} rows")));
            }
            total += t.fields.values().map(|f| f.bytes.len()).sum::<usize>();
            if total > 32 * 1024 * 1024 {
                return Err(Error::runtime("Dat+ storage exceeds 32 MiB"));
            }
            tables.insert(name, t);
        }
        let size = |key: &str, fallback: usize| tables.get(key).map_or(fallback, |t| t.entries);
        if !tables.contains_key("units") {
            return Err(Error::runtime("engine-dat requires units.dat"));
        }
        let storage = side::Storage::new(
            size("units", 0),
            size("upgrades", 61),
            size("techdata", 44),
            size("sprites", 517),
            size("images", 999),
        )
        .map_err(Error::runtime)?;
        let briefing = config
            .briefing
            .then(|| required(lookup, "briefing.bin", 65536))
            .transpose()?;
        let availability = config
            .availability
            .then(|| required(lookup, "availability.bin", 65536))
            .transpose()?;
        let mission = mission::parse(
            briefing.as_ref().map(AsRef::as_ref),
            availability.as_ref().map(AsRef::as_ref),
        )
        .map_err(Error::runtime)?;
        Ok(Self {
            tables,
            storage,
            mission,
            choices: config.choices,
            prepared: None,
            specified: BTreeSet::new(),
        })
    }

    pub(crate) fn prepare(&mut self, info: &Context, orders: bool) -> Result<()> {
        self.prepared = None;
        let rows =
            |key: &str, default: u16| self.tables.get(key).map_or(default, |t| t.entries as u16);
        let limits = Limits {
            width: info.width.into(),
            height: info.height.into(),
            units: rows("units", 0),
            upgrades: rows("upgrades", 61),
            techs: rows("techdata", 44),
        };
        let plan = self
            .mission
            .plan(&self.choices, limits)
            .map_err(Error::runtime)?;
        let mut spawns = 0;
        let mut counters = 0;
        let mut set = |id: usize, row: u16, player: u8, v: u8| -> Result<()> {
            self.storage
                .write(id, row as usize, player as usize, v.into())
                .map_err(Error::runtime)?;
            self.specified.insert((id, row as usize, player as usize));
            Ok(())
        };
        for &a in plan.actions() {
            match a {
                Action::Spawn { unit, player, .. } => {
                    spawns += 1;
                    if !orders || !crate::creatable(unit) || player >= 8 || spawns > 8 {
                        return Err(Error::runtime(format!(
                            "Unsupported briefing spawn for unit {unit}. Requires orders, P1-P8, a creatable stock unit and at most 8 spawns"
                        )));
                    }
                }
                Action::Deaths { player, unit, .. } => {
                    if player >= 8 || (228..261).contains(&unit) {
                        return Err(Error::runtime("Invalid death counter in briefing"));
                    }
                    counters += 1;
                    if counters > MAX_WRITES {
                        return Err(Error::runtime("Too many briefing counters"));
                    }
                }
                Action::Unit {
                    player,
                    unit,
                    available,
                } => set(6, unit, player, available.into())?,
                Action::Upgrade {
                    player,
                    upgrade,
                    level,
                    max,
                } => {
                    set(0, upgrade, player, level)?;
                    set(1, upgrade, player, max)?;
                }
                Action::Tech {
                    player,
                    tech,
                    researched,
                    available,
                } => {
                    set(2, tech, player, researched.into())?;
                    set(3, tech, player, available.into())?;
                }
            }
        }
        self.prepared = Some(plan);
        Ok(())
    }

    // Starting changes enter the same batch as script edits. The client only
    // applies it after the complete first simulation callback succeeds.
    pub(crate) fn start(&self, batch: &mut Effects, first: bool) -> Result<()> {
        if !first {
            return Ok(());
        }
        let plan = self
            .prepared
            .as_ref()
            .ok_or_else(|| Error::runtime("Set a mission context before using Dat+"))?;
        for &a in plan.actions() {
            match a {
                Action::Spawn { unit, player, x, y } => batch.spawns.push(Spawn {
                    slot: player + 1,
                    kind: unit,
                    x: x as i16,
                    y: y as i16,
                }),
                Action::Deaths {
                    player,
                    unit,
                    count,
                } => {
                    batch
                        .writes
                        .insert(Counter::Deaths(player + 1, unit), count);
                }
                Action::Unit { unit, .. } if unit < 228 => batch.dat_setup.push(a),
                Action::Upgrade { upgrade, .. } if upgrade < 61 => batch.dat_setup.push(a),
                Action::Tech { tech, .. } if tech < 44 => batch.dat_setup.push(a),
                _ => {}
            }
        }
        Ok(())
    }

    pub(crate) fn deaths(&self, p: Value, u: Value) -> Result<Counter> {
        let kind = number(u, 0, self.tables["units"].entries as i64 - 1, "unit")? as u16;
        if (228..261).contains(&kind) {
            return Err(Error::runtime("Reserved DAT unit ID"));
        }
        Ok(Counter::Deaths(slot(p)?, kind))
    }
    pub(crate) fn counter(&self, key: Counter) -> Option<u32> {
        match key {
            Counter::Deaths(p, k) if k >= 261 => self
                .storage
                .read(10, k as usize, (p - 1) as usize)
                .map(|n| n as u32),
            _ => None,
        }
    }
    pub(crate) fn commit(&mut self, batch: &mut Effects) -> Result<()> {
        // Extended counters must never reach the stock 228-element arrays.
        for (&key, &v) in &batch.writes {
            if let Counter::Deaths(p, k) = key
                && k >= 261
            {
                self.storage
                    .write(10, k as usize, (p - 1) as usize, v.into())
                    .map_err(Error::runtime)?;
            }
        }
        batch
            .writes
            .retain(|k, _| !matches!(k, Counter::Deaths(_, 228..)));
        Ok(())
    }

    pub(crate) fn bind<'s, 'e: 's>(&'s self, scope: &'s Scope<'s, 'e>, game: &Table) -> Result<()> {
        let family = move |v: Value| -> Result<&dat::Table> {
            let Value::String(s) = v else {
                return Err(Error::runtime("Expected a DAT family"));
            };
            self.tables
                .get(s.to_str()?.as_ref())
                .ok_or_else(|| Error::runtime("Undeclared DAT family"))
        };
        game.set(
            "dat_count",
            scope.create_function(move |_, name| Ok(family(name)?.entries))?,
        )?;
        game.set(
            "dat",
            scope.create_function(
                move |_, (name, field, index, component): (Value, Value, Value, Value)| {
                    let table = family(name)?;
                    let field = number(field, 0, 65535, "field ID")? as u16;
                    let row = number(index, 0, 32 * 1024 * 1024, "field row")? as usize;
                    let result = if component.is_nil() {
                        table.value(field, row)
                    } else {
                        table
                            .component(field, row, number(component, 0, 3, "component")? as usize)
                            .map(u32::from)
                    };
                    result.ok_or_else(|| {
                        Error::runtime(
                            "Missing DAT field, invalid row, or packed field requiring a component",
                        )
                    })
                },
            )?,
        )?;
        game.set(
            "dat_rule",
            scope.create_function(move |_, (name, p, id): (String, Value, Value)| {
                let row = number(id, 0, 65534, "rule ID")? as usize;
                let player = number(p, 1, 12, "rule player")? as usize - 1;
                let slot = match name.as_str() {
                    "level" => 0,
                    "max" => 1,
                    "researched" => 2,
                    "tech" => 3,
                    "unit" => 6,
                    _ => return Err(Error::runtime("Unknown DAT rule")),
                };
                let value = self
                    .storage
                    .read(slot, row, player)
                    .ok_or_else(|| Error::runtime("Rule outside DAT"))?;
                Ok(self
                    .specified
                    .contains(&(slot, row, player))
                    .then_some(value as u32))
            })?,
        )?;
        Ok(())
    }
}

//! Mission inputs belong to the shared setup. They never depend on which
//! machine is hosting or on display settings.
use super::{Battlefield, Document, Effects, Script, number};
use mlua::{Error, Result, Scope, Table, Value};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Location {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    #[serde(default)]
    pub flags: u16,
}

impl Effects {
    pub fn apply_switches(&self, bits: &mut [u8; 32]) {
        for (&index, &set) in &self.switches {
            let mask = 1 << (index % 8);
            let byte = &mut bits[usize::from(index / 8)];
            if set { *byte |= mask } else { *byte &= !mask }
        }
    }
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    map: &'s Battlefield<'_>,
    effects: &'s RefCell<Effects>,
    switches: bool,
    locations: bool,
) -> Result<()> {
    if switches {
        let index = |v| Ok::<_, Error>((number(v, 1, 256, "switch")? - 1) as u8);
        game.set(
            "switch",
            scope.create_function(move |_, v: Value| {
                let i = index(v)?;
                Ok(effects
                    .borrow()
                    .switches
                    .get(&i)
                    .copied()
                    .unwrap_or(map.switches[usize::from(i / 8)] & (1 << (i % 8)) != 0))
            })?,
        )?;
        game.set(
            "set_switch",
            scope.create_function(move |_, (v, set): (Value, Value)| {
                let Value::Boolean(set) = set else {
                    return Err(Error::runtime("Expected a switch boolean"));
                };
                effects.borrow_mut().switches.insert(index(v)?, set);
                Ok(())
            })?,
        )?;
    }
    if locations {
        game.set(
            "location",
            scope.create_function(move |lua, v: Value| {
                let id = number(v, 1, 255, "location")? as usize;
                let r = map.locations.get(id - 1).copied().unwrap_or_default();
                let t = lua.create_table_with_capacity(0, 5)?;
                t.raw_set("left", r.left)?;
                t.raw_set("top", r.top)?;
                t.raw_set("right", r.right)?;
                t.raw_set("bottom", r.bottom)?;
                t.raw_set("flags", r.flags)?;
                Ok(t)
            })?,
        )?;
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Variant {
    pub mission: String,
    pub difficulty: String,
    pub hash: String,
}

fn valid_mission(s: &str) -> bool {
    s.len() == 3 && s.starts_with('C') && s[1..].bytes().all(|b| b.is_ascii_digit()) && s != "C00"
}

impl Document {
    pub(super) fn check_variants(&self) -> Result<()> {
        if self.variants.len() > 198 {
            return Err(Error::runtime("Too many mission variants"));
        }
        let mut seen = std::collections::BTreeSet::new();
        let mut keys = std::collections::BTreeSet::new();
        for v in &self.variants {
            if !valid_mission(&v.mission)
                || !matches!(v.difficulty.as_str(), "regular" | "easy")
                || v.hash.len() != 64
                || !v
                    .hash
                    .bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
                || !seen.insert((&v.mission, &v.hash))
                || !keys.insert((&v.mission, &v.difficulty))
            {
                return Err(Error::runtime("Invalid or ambiguous mission variant"));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Context {
    pub mission: String,
    pub difficulty: String,
    pub humans: Vec<u8>,
    pub width: u16,
    pub height: u16,
}

impl Default for Context {
    fn default() -> Self {
        Self {
            mission: "C01".into(),
            difficulty: "regular".into(),
            humans: vec![1, 2],
            width: 8192,
            height: 8192,
        }
    }
}

impl Context {
    pub(super) fn info(&self, lua: &mlua::Lua) -> Result<Table> {
        let t = lua.create_table_with_capacity(0, 4)?;
        t.raw_set("mission", self.mission.as_str())?;
        t.raw_set("difficulty", self.difficulty.as_str())?;
        t.raw_set(
            "humans",
            lua.create_sequence_from(self.humans.iter().copied())?,
        )?;
        t.raw_set("solo", self.humans.len() == 1)?;
        Ok(t)
    }
}

impl Script {
    pub fn needs(&self, key: &str) -> bool {
        self.requires.iter().any(|s| s == key)
    }
    pub fn context(&mut self, mut info: Context, staged_hash: Option<&str>) -> Result<()> {
        if self.last.is_some()
            || !valid_mission(&info.mission)
            || !(1..=2).contains(&info.humans.len())
            || info.humans.iter().any(|p| !(1..=8).contains(p))
            || (info.humans.len() == 2 && info.humans[0] == info.humans[1])
            || !(1..=16384).contains(&info.width)
            || !(1..=16384).contains(&info.height)
        {
            return Err(Error::runtime(
                "Invalid mission, player slots or map dimensions",
            ));
        }
        if let Some(hash) = staged_hash
            && !self.variants.is_empty()
        {
            let v = self
                .variants
                .iter()
                .find(|v| v.mission == info.mission && v.hash == hash)
                .ok_or_else(|| {
                    Error::runtime("Staged map does not match the script variant list")
                })?;
            if !info.difficulty.is_empty() && v.difficulty != info.difficulty {
                return Err(Error::runtime(
                    "Script and launcher disagree about difficulty",
                ));
            }
            info.difficulty.clone_from(&v.difficulty);
        }
        if info.difficulty.is_empty() && !self.needs("info") {
            info.difficulty = "regular".into()
        }
        if !matches!(info.difficulty.as_str(), "regular" | "easy") {
            return Err(Error::runtime(
                "Missing difficulty. Rebuild with the Script Kit or use a compatible launcher",
            ));
        }
        #[cfg(feature = "engine")]
        if let Some(tables) = &mut self.extended {
            tables.prepare(&info, self.requires.iter().any(|name| name == "orders"))?;
        }
        self.info = info;
        Ok(())
    }
}

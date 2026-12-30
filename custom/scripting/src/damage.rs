//! Rules are installed after a successful tick. A weapon impact reads the
//! last published rules without calling Lua or retaining a game pointer.
use super::{Effects, MAX_WRITES, Script, Units, number, units::id};
use mlua::{Error, Result, Scope, Table, Value};
use std::{cell::RefCell, collections::BTreeMap};

#[derive(Clone, Default, Debug, PartialEq)]
pub struct DamageRules {
    percent: BTreeMap<(u16, Option<u8>), u16>,
    floors: BTreeMap<u32, u32>,
}

impl Script {
    pub fn damage(&self) -> &DamageRules {
        &self.damage
    }
}

impl DamageRules {
    /// HP only, in 1/256 points. Shield absorption and armor have already
    /// been resolved. A floor never heals a unit that is below it.
    pub fn adjust(&self, kind: u16, weapon: u8, id: u32, hp: u32, raw: u32) -> u32 {
        let percent = self
            .percent
            .get(&(kind, Some(weapon)))
            .or_else(|| self.percent.get(&(kind, None)))
            .copied()
            .unwrap_or(100);
        let scaled = (u64::from(raw) * u64::from(percent) / 100).min(i32::MAX as u64) as u32;
        match self.floors.get(&id) {
            Some(&min) => scaled.min(hp.saturating_sub(min)),
            None => scaled,
        }
    }

    /// The engine uses generation-tagged IDs while scripts use opaque
    /// monotonic handles. Rebind only current floors on the game thread.
    pub fn translated(&self, mut resolve: impl FnMut(u32) -> Option<u32>) -> Self {
        Self {
            percent: self.percent.clone(),
            floors: self
                .floors
                .iter()
                .filter_map(|(&id, &min)| Some((resolve(id)?, min)))
                .collect(),
        }
    }

    pub(super) fn commit(&mut self, edits: &Self, units: &Units) -> Result<()> {
        if self.percent.len()
            + edits
                .percent
                .keys()
                .filter(|k| !self.percent.contains_key(k))
                .count()
            > 256
        {
            return Err(Error::runtime("Too many damage rules (maximum 256)"));
        }
        self.percent.extend(&edits.percent);
        self.floors.extend(&edits.floors);
        self.floors
            .retain(|id, v| *v != 0 && units.contains_key(id));
        Ok(())
    }
    fn limit(&self) -> Result<()> {
        if self.percent.len() + self.floors.len() > MAX_WRITES {
            return Err(Error::runtime("Too many damage changes in one frame"));
        }
        Ok(())
    }
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    units: &'s Units,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    game.set(
        "damage_rule",
        scope.create_function(move |_, (kind, weapon, percent): (Value, Value, Value)| {
            let kind = number(kind, 0, 227, "unit type")? as u16;
            let weapon = if weapon.is_nil() {
                None
            } else {
                Some(number(weapon, 0, 129, "weapon")? as u8)
            };
            let percent = number(percent, 0, 1000, "damage percent")? as u16;
            let d = &mut effects.borrow_mut().damage;
            d.percent.insert((kind, weapon), percent);
            d.limit()
        })?,
    )?;
    game.set(
        "min_hp",
        scope.create_function(move |_, (handle, points)| {
            let key = id(handle)?;
            let points = number(points, 0, 8_388_607, "minimum HP")? as u32;
            let mut e = effects.borrow_mut();
            if e.endings.contains_key(&key)
                || units
                    .get(&key)
                    .is_none_or(|u| u.invincible || points > u.max_hp)
            {
                return Ok(false);
            }
            e.damage.floors.insert(key, points * 256);
            e.damage.limit()?;
            Ok(true)
        })?,
    )
}

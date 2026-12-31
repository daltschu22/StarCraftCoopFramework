//! Simulation inputs are copied into Lua on request. An event's units can
//! have left the active list by the time the callback receives the event.
use super::{Units, number};
use mlua::{Error, Result, Scope, Table, Value};
use std::cell::Cell;

pub const MAX_HITS: usize = 512;

#[derive(Debug)]
pub struct HitOverflow;

impl std::fmt::Display for HitOverflow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "game.hits() unavailable: more than {MAX_HITS} weapon impacts in one frame"
        )
    }
}

impl std::error::Error for HitOverflow {}

pub struct Inputs<'a> {
    pub units: &'a Units,
    pub hits: &'a [Hit],
    pub dropped: u32,
    pub actions: &'a [super::Action],
}

impl<'a> Inputs<'a> {
    pub fn new(units: &'a Units) -> Self {
        Self {
            units,
            hits: &[],
            dropped: 0,
            actions: &[],
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Hit {
    pub weapon: u8,
    pub source: Option<u32>,
    pub source_slot: u8,
    pub source_type: Option<u16>,
    pub target: Option<u32>,
    pub target_slot: u8,
    pub target_type: u16,
    pub raw_hp256: u32,
    pub hp256: u32,
    pub shields256: u32,
    pub fatal: bool,
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    hits: &'s [Hit],
    dropped: u32,
) -> Result<()> {
    // Apply the same global prefix before filtering in fixtures and live games.
    let kept = hits.len().min(MAX_HITS);
    let omitted = u64::from(dropped) + (hits.len() - kept) as u64;
    let hits = &hits[..kept];
    // Only scripts that explicitly checked this tick's loss count can
    // consume an incomplete prefix. Never carry that choice across ticks.
    let checked = std::rc::Rc::new(Cell::new(false));
    let acknowledge = checked.clone();
    game.set(
        "hits_dropped",
        scope.create_function(move |_, ()| {
            acknowledge.set(true);
            Ok(omitted)
        })?,
    )?;
    let scans = Cell::new(0);
    let copies = Cell::new(0);
    game.set(
        "hits",
        scope.create_function(move |lua, filter: Value| {
            if omitted != 0 && !checked.get() {
                return Err(Error::external(HitOverflow));
            }
            if scans.get() >= 32 {
                return Err(Error::runtime("Hit scan limit reached"));
            }
            scans.set(scans.get() + 1);
            let weapon = if filter.is_nil() {
                None
            } else {
                Some(number(filter, 0, 129, "weapon")? as u8)
            };
            let list = lua.create_table()?;
            for h in hits.iter().filter(|h| weapon.is_none_or(|w| w == h.weapon)) {
                if copies.get() >= 1024 {
                    return Err(Error::runtime("Hit copy limit reached"));
                }
                copies.set(copies.get() + 1);
                let row = lua.create_table_with_capacity(0, 11)?;
                row.raw_set("weapon", h.weapon)?;
                row.raw_set("source", h.source)?;
                row.raw_set("source_slot", h.source_slot)?;
                row.raw_set("source_type", h.source_type)?;
                row.raw_set("target", h.target)?;
                row.raw_set("target_slot", h.target_slot)?;
                row.raw_set("target_type", h.target_type)?;
                row.raw_set("raw_hp256", h.raw_hp256)?;
                row.raw_set("hp256", h.hp256)?;
                row.raw_set("shields256", h.shields256)?;
                row.raw_set("fatal", h.fatal)?;
                list.raw_push(row)?;
            }
            Ok(list)
        })?,
    )
}

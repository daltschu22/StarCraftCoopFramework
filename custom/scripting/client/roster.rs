//! Access game units only during the private simulation callback. Do not
//! retain pointers in the script, render state or between game frames.
use crate::bw::unit::UnitIterator;
use bw_dat::{Unit, UnitArray, order};
use scmod_script::{Handles, UnitEdit, UnitState, Units};
use std::collections::BTreeMap;

pub(super) struct Roster {
    pub snapshot: Units,
    live: BTreeMap<u32, Unit>,
    array: Option<UnitArray>,
}

fn eligible(u: Unit) -> bool {
    u.player() < 8
        && u.id().0 < 228
        && u.is_completed()
        && u.order() != order::DIE
        && u.hitpoints() > 0
        && !u.id().is_subunit()
        && (u.id().is_creature() || u.id().is_building())
}

pub(super) fn read(
    handles: &mut Handles,
    array: Option<UnitArray>,
    active: UnitIterator,
) -> Option<Roster> {
    let mut tags = BTreeMap::new();
    if let Some(units) = array {
        for u in active.filter(|u| eligible(*u)) {
            let tag = units.to_unique_id(u);
            if tags.insert(tag, u).is_some() {
                return None;
            }
        }
    }
    let mut roster = Roster {
        snapshot: Units::new(),
        live: BTreeMap::new(),
        array,
    };
    for (id, tag) in handles.refresh(&tags)? {
        let u = tags[&tag];
        let data = u.id();
        let pos = u.position();
        // SAFETY: The engine supplied this active unit on the simulation
        // thread. The game loop is paused until this callback returns.
        let raw = unsafe { &**u };
        roster.snapshot.insert(
            id,
            UnitState {
                slot: u.player() + 1,
                kind: data.0,
                x: pos.x,
                y: pos.y,
                hp: u.hp_displayed().max(0) as u32,
                max_hp: data.hitpoints().max(0) as u32 >> 8,
                shields: u.shields_displayed().max(0) as u32,
                max_shields: data.shields().max(0) as u32 >> 8,
                energy: u.energy() >> 8,
                order: u.order().0,
                air: u.is_air(),
                building: data.is_building(),
                invincible: u.is_invincible(),
                disabled: u.disabled_flag() || raw.lockdown_timer != 0 || raw.stasis_timer != 0,
                stun_ticks: raw.maelstrom_timer,
                ground_cooldown: raw.ground_cooldown,
                air_cooldown: raw.air_cooldown,
            },
        );
        roster.live.insert(id, u);
    }
    Some(roster)
}

impl Roster {
    pub(super) fn commit(&self, edits: &BTreeMap<u32, UnitEdit>) -> Option<()> {
        if edits.is_empty() {
            return Some(());
        }
        let array = self.array?;
        // Validate the entire batch before changing game state. Handles come
        // from this snapshot only. No script value becomes a pointer or index.
        for id in edits.keys() {
            let u = *self.live.get(id)?;
            if array.get_by_unique_id(array.to_unique_id(u)) != Some(u)
                || !eligible(u)
                || u.is_invincible()
            {
                return None;
            }
        }
        for (id, edit) in edits {
            let u = self.live[id];
            // SAFETY: The units were revalidated above. No engine call,
            // renderer or script runs between validation and these writes.
            // HP and shields use 1/256 points. Leave death and orders to BW.
            unsafe {
                let raw = &mut **u;
                if let Some(hp) = edit.hp {
                    raw.flingy.hitpoints = (hp * 256) as i32
                }
                if let Some(shields) = edit.shields {
                    raw.shields = (shields * 256) as i32
                }
                raw.ground_cooldown = raw.ground_cooldown.max(edit.delay);
                raw.air_cooldown = raw.air_cooldown.max(edit.delay);
                raw.maelstrom_timer = raw.maelstrom_timer.max(edit.stun_ticks);
            }
        }
        Some(())
    }
}

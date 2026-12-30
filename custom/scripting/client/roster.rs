//! Access game units only during the private simulation callback. Do not
//! retain pointers in the script, render state or between game frames.
use crate::bw::unit::UnitIterator;
use bw_dat::{Unit, UnitArray, order};
use scmod_script::{Effects, Ending, Handles, Order, UnitState, Units};
use std::collections::BTreeMap;

pub(super) struct Roster {
    pub snapshot: Units,
    live: BTreeMap<u32, Unit>,
    array: Option<UnitArray>,
    all: Vec<Unit>,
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
    animations: Option<&scmod_script::Animations>,
) -> Option<Roster> {
    let mut tags = BTreeMap::new();
    let mut all = vec![];
    if let Some(units) = array {
        for u in active {
            all.push(u);
            if !eligible(u) {
                continue;
            }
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
        all,
    };
    let identities = handles.refresh(&tags)?;
    for (id, tag) in identities {
        let u = tags[&tag];
        let data = u.id();
        let pos = u.position();
        // SAFETY: The engine supplied this active unit on the simulation
        // thread. The game loop is paused until this callback returns.
        let raw = unsafe { &**u };
        let target = u
            .target()
            .and_then(|t| handles.lookup(array?.to_unique_id(t)));
        let sprite = u.sprite()?;
        let image = sprite.main_image();
        roster.snapshot.insert(
            id,
            UnitState {
                slot: u.player() + 1,
                kind: data.0,
                x: pos.x,
                y: pos.y,
                hp: u.hp_displayed().max(0) as u32,
                hp256: u.hitpoints() as u32,
                facing: raw.flingy.facing_direction,
                target,
                target_x: raw.order_target.pos.x,
                target_y: raw.order_target.pos.y,
                kills: raw.kills,
                animation: image.map_or(0, |i| unsafe { (**i).iscript.animation }),
                script: animations.and_then(|table| {
                    let img = unsafe { &**image? };
                    // The current header can be an alternate pose. Resolve
                    // the original script from this image's images.dat row.
                    table.entry(img.iscript.header)?;
                    u16::try_from(bw_dat::ImageId::optional(img.image_id as u32)?.get_opt(7)?).ok()
                }),
                lift: image.map_or(0, |i| unsafe { (**i).y_offset.saturating_neg() }),
                layer: sprite.elevation_level(),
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
    pub(super) fn fits(&self, id: u32, x: i16, y: i16) -> bool {
        self.live
            .get(&id)
            .is_some_and(|&u| unsafe { crate::bw::get_bw().script_fits(u, x, y) })
    }
    pub(super) fn rules(&self, rules: &scmod_script::DamageRules) -> scmod_script::DamageRules {
        rules.translated(|id| Some(self.array?.to_unique_id(*self.live.get(&id)?)))
    }
    pub(super) fn selections(&self) -> Option<[Vec<u32>; 8]> {
        let mut selected: [Vec<u32>; 8] = Default::default();
        let by_ptr: BTreeMap<_, _> = self.live.iter().map(|(&id, &u)| (*u, id)).collect();
        for (i, row) in selected.iter_mut().enumerate() {
            let units = unsafe { crate::bw::get_bw().script_selection(i as u8 + 1)? };
            row.extend(
                units
                    .iter()
                    .take_while(|p| !p.is_null())
                    .filter_map(|ptr| by_ptr.get(ptr).copied()),
            );
        }
        Some(selected)
    }
    pub(super) fn removable(&self, id: u32) -> bool {
        let Some(&u) = self.live.get(&id) else {
            return false;
        };
        let p = u.position();
        !self.all.iter().any(|&other| {
            if other == u || other.id() != u.id() || other.player() != u.player() {
                return false;
            }
            let r = other.collision_rect();
            p.x + 1 >= r.left && p.x <= r.right && p.y + 1 >= r.top && p.y <= r.bottom
        })
    }
    pub(super) fn commit(&self, batch: &Effects) -> Option<()> {
        let edits = &batch.unit_writes;
        let engine = !batch.orders.is_empty()
            || !batch.moves.is_empty()
            || !batch.endings.is_empty()
            || !batch.spawns.is_empty();
        if edits.is_empty() && !engine {
            return Some(());
        }
        let array = self.array?;
        // Validate the entire batch before changing game state. Handles come
        // from this snapshot only. No script value becomes a pointer or index.
        let bw = crate::bw::get_bw();
        if engine && !bw.script_operations() {
            error!("SCMOD_SCRIPT detail Unit operations unavailable on this game build");
            return None;
        }
        for id in edits
            .keys()
            .chain(batch.orders.keys())
            .chain(batch.moves.keys())
            .chain(batch.endings.keys())
        {
            let u = *self.live.get(id)?;
            if array.get_by_unique_id(array.to_unique_id(u)) != Some(u)
                || !eligible(u)
                || u.is_invincible()
            {
                return None;
            }
        }
        for (&id, edit) in edits {
            if edit.lift.is_some() || edit.pose.is_some() {
                self.live[&id].sprite()?.main_image()?;
            }
        }
        for c in batch.orders.values() {
            if let Order::Attack(id) = c.order {
                self.live.get(&id)?;
            }
        }
        for end in batch.endings.values() {
            if let Ending::Kill(Some(id)) = end {
                self.live.get(id)?;
            }
        }
        for (id, edit) in edits {
            let u = self.live[id];
            // SAFETY: The units were revalidated above. No engine call,
            // renderer or script runs between validation and these writes.
            // HP, energy and shields use 1/256 points.
            unsafe {
                let raw = &mut **u;
                if let Some(v) = edit.energy {
                    raw.energy = v * 256
                }
                if let Some(v) = edit.facing {
                    raw.flingy.facing_direction = v
                }
                if let Some(hp) = edit.hp {
                    raw.flingy.hitpoints = (hp * 256) as i32
                }
                if let Some(shields) = edit.shields {
                    raw.shields = (shields * 256) as i32
                }
                raw.ground_cooldown = raw.ground_cooldown.max(edit.delay);
                raw.air_cooldown = raw.air_cooldown.max(edit.delay);
                raw.maelstrom_timer = raw.maelstrom_timer.max(edit.stun_ticks);
                if let Some(sprite) = u.sprite() {
                    if let Some(pose) = edit.pose
                        && let Some(image) = sprite.main_image()
                    {
                        let s = &mut (**image).iscript;
                        s.header = pose.header;
                        s.pos = pose.pos;
                        s.wait = 0;
                        s.return_pos = 0;
                        s.animation = pose.animation;
                        (**image).flags |= 1;
                    }
                    if let Some(v) = edit.layer {
                        (**sprite).elevation_level = v
                    }
                    if let Some(v) = edit.lift
                        && let Some(i) = sprite.main_image()
                    {
                        (**i).y_offset = -(v as i8);
                        (**i).flags |= 1;
                    }
                }
            }
        }
        if engine {
            // Call BW only with native units from the active snapshot.
            // No references to game fields cross any of these calls.
            unsafe {
                bw.script_simulation(|| {
                    for (id, end) in &batch.endings {
                        if *end == Ending::Remove {
                            bw.script_remove(self.live[id])
                        }
                    }
                    for (id, &(x, y)) in &batch.moves {
                        let u = self.live[id];
                        if eligible(u) {
                            bw.move_unit(u, &crate::bw::Point { x, y })
                        }
                    }
                    for (id, &cmd) in &batch.orders {
                        let u = self.live[id];
                        let target = if let Order::Attack(v) = cmd.order {
                            Some(self.live[&v])
                        } else {
                            None
                        };
                        if eligible(u) {
                            bw.script_order(u, cmd, target)
                        }
                    }
                    for (id, end) in &batch.endings {
                        if let Ending::Kill(by) = end {
                            let u = self.live[id];
                            if eligible(u) {
                                bw.script_kill(u, by.map(|v| self.live[&v]))
                            }
                        }
                    }
                    for request in &batch.spawns {
                        bw.script_create(request)
                    }
                })
            }
        }
        Some(())
    }
}

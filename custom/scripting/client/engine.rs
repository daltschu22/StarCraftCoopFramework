//! Compiled as a child of bw_scr in the optional x64 client only.
//! All operations use the pinned engine's existing game functions or
//! trigger actions. No addresses or action records come from a mod.
use super::{BwScr, Thiscall, game};
use crate::bw::{self, Bw};
use bw_dat::{Unit, order};
use scmod_script::{Command, Order, Spawn};
use scr_analysis::VirtualAddress;

// The pinned x64 button set and button layouts used by the analysis.
// Only game-owned command rows are used. The production experiment moves
// one stock training row. Scripts can never supply callbacks or offsets.
#[repr(C)]
struct Card {
    count: u32,
    buttons: *const Button,
    linked: u32,
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Button {
    position: u16,
    icon: u16,
    condition: *const (),
    action: *const (),
    arguments: [u16; 4],
}
const _: () = assert!(size_of::<Card>() == 24 && size_of::<Button>() == 32);

pub(super) struct Api {
    pub(super) damage: Option<VirtualAddress>,
    kill: Option<VirtualAddress>,
    actions: Option<VirtualAddress>,
    pub(super) cards: Option<VirtualAddress>,
    unit_requirements: Option<VirtualAddress>,
}
impl Api {
    pub(super) fn new(analysis: &mut scr_analysis::Analysis<'_>) -> Self {
        let [damage, kill, actions] = analysis.scenario_functions();
        let cards = analysis.scenario_cards();
        let unit_requirements = analysis.scenario_unit_requirements();
        info!(
            "SCMOD_ENGINE damage={} kill={} actions={} cards={}",
            damage.is_some(),
            kill.is_some(),
            actions.is_some(),
            cards.is_some()
        );
        Self {
            damage,
            kill,
            actions,
            cards,
            unit_requirements,
        }
    }
}

impl BwScr {
    /// An opt-in, single-mission change to existing gameplay data. The
    /// factory loses its Vulture button when the Barracks gains it. No
    /// orders, charges or queue operations are synthesized by the script.
    pub(crate) unsafe fn script_barracks_vulture(&self) -> Option<()> {
        let sets = self.script_api.cards?.0 as *mut Card;
        let requirements = self.script_api.unit_requirements?.0 as *mut u16;
        if sets.is_null()
            || !sets.is_aligned()
            || requirements.is_null()
            || !requirements.is_aligned()
        {
            return None;
        }
        // The pinned analysis identifies this complete prefix in the
        // unit-production data table. No variable-length walk is needed.
        let entry = unsafe { requirements.add(15) };
        if !scmod_script::stock_vulture(unsafe { std::slice::from_raw_parts(entry, 6) }) {
            warn!("SCMOD_PRODUCTION unexpected Vulture prerequisites");
            return None;
        }
        let copy = |kind: usize| -> Option<Vec<Button>> {
            let card = unsafe { &*sets.add(kind) };
            if !(1..=64).contains(&card.count)
                || card.buttons.is_null()
                || !card.buttons.is_aligned()
            {
                return None;
            }
            let rows = unsafe { std::slice::from_raw_parts(card.buttons, card.count as usize) };
            if rows
                .iter()
                .any(|b| b.condition.is_null() || b.action.is_null())
            {
                return None;
            }
            Some(rows.to_vec())
        };
        let mut barracks = copy(111)?;
        let mut factory = copy(113)?;
        let describe = |rows: &[Button]| {
            rows.iter()
                .map(|r| (r.position, r.icon))
                .collect::<Vec<_>>()
        };
        let (index, slot) = scmod_script::vulture_slot(&describe(&barracks), &describe(&factory))
            .or_else(|| {
            warn!(
                "SCMOD_PRODUCTION unavailable slot barracks={:?} factory={:?}",
                describe(&barracks),
                describe(&factory)
            );
            None
        })?;
        let mut train = factory.remove(index);
        let marine = barracks.iter().find(|row| row.icon == 0)?;
        if train.action != marine.action || train.arguments[1] != 2 || marine.arguments[1] != 0 {
            warn!(
                "SCMOD_PRODUCTION unexpected train row {:?} {:?}",
                train.arguments, marine.arguments
            );
            return None;
        }
        train.position = slot;
        let index = barracks
            .iter()
            .position(|row| row.position > slot)
            .unwrap_or(barracks.len());
        barracks.insert(index, train);
        // Validate and allocate both lists before changing any game data.
        // Like filtered cards these are process-lifetime, one per mission.
        let barracks = Box::leak(barracks.into_boxed_slice());
        let factory = Box::leak(factory.into_boxed_slice());
        unsafe {
            *entry.add(2) = 111;
            for (kind, rows) in [(111, barracks), (113, factory)] {
                let set = &mut *sets.add(kind);
                set.buttons = rows.as_ptr();
                set.count = rows.len() as u32;
            }
        }
        info!("SCMOD_PRODUCTION vulture barracks slot={slot}");
        Some(())
    }

    pub(crate) unsafe fn script_audio(&self) -> (u8, u8) {
        let slot = unsafe { self.local_player_id.resolve() } as u8;
        let settings = self.options.lock();
        (
            slot.saturating_add(1),
            if settings.sound_on {
                settings.sound_volume.min(100) as u8
            } else {
                0
            },
        )
    }
    /// The pinned build's original block contains one null entry followed
    /// by 1,143 sound effects. A different sound table needs revalidation.
    pub(crate) unsafe fn script_sfx_valid(&self) -> bool {
        use ring::digest::{SHA256, digest};
        const ORIGINAL: [u8; 32] = [
            0x57, 0x38, 0xa2, 0xdd, 0x3b, 0x16, 0x2a, 0xaa, 0xb1, 0xc4, 0xda, 0x1f, 0x4e, 0xee,
            0xfe, 0xd4, 0xb3, 0xb0, 0xe9, 0x66, 0xf6, 0xa8, 0x2c, 0xc9, 0x49, 0xc0, 0x13, 0x92,
            0x3a, 0x91, 0x53, 0xf9,
        ];
        unsafe { self.read_game_file(c"rez/sfx.json") }
            .is_some_and(|bytes| digest(&SHA256, &bytes).as_ref() == ORIGINAL)
    }
    /// One set of edits on the simulation thread before the first script
    /// tick. Validate every requested card before publishing any changes.
    pub(crate) unsafe fn script_cards(&self, request: &scmod_script::Cards) -> Option<()> {
        let sets = self.script_api.cards?.0 as *mut Card;
        if sets.is_null() || !sets.is_aligned() {
            return None;
        }
        let mut plans = Vec::new();
        for (&kind, card) in &request.0 {
            if kind >= 228 {
                return None;
            }
            // SAFETY: the locator resolved a single unit button table for
            // the current executable. Each entry is indexed by unit type.
            let set = unsafe { sets.add(usize::from(kind)) };
            let (n, ptr) = unsafe { ((*set).count, (*set).buttons) };
            if !(1..=64).contains(&n) || ptr.is_null() || !ptr.is_aligned() {
                return None;
            }
            let original = unsafe { std::slice::from_raw_parts(ptr, n as usize) };
            if original.iter().any(|b| {
                !(1..=9).contains(&b.position) || b.condition.is_null() || b.action.is_null()
            }) {
                return None;
            }
            if !card
                .keep
                .iter()
                .all(|&icon| original.iter().any(|b| b.icon == icon))
            {
                warn!(
                    "SCMOD_CARD type={kind} available={:?}",
                    original.iter().map(|b| b.icon).collect::<Vec<_>>()
                );
                return None;
            }
            let subset = original
                .iter()
                .copied()
                .filter(|b| card.keep.contains(&b.icon))
                .collect::<Vec<_>>()
                .into_boxed_slice();
            plans.push((kind, set, n, subset));
        }
        for (kind, set, n, subset) in plans {
            // Cards have process lifetime. Each mission uses a fresh game,
            // so the bounded allocations cannot accumulate across retries.
            let kept = subset.len();
            // One icon can have several alternative conditions or states.
            // Preserve every matching engine row in its original order.
            let icons = subset
                .iter()
                .map(|b| b.icon)
                .collect::<std::collections::BTreeSet<_>>()
                .len();
            let rows = if subset.is_empty() {
                std::ptr::null()
            } else {
                Box::leak(subset).as_ptr()
            };
            unsafe {
                (*set).buttons = rows;
                (*set).count = kept as u32;
            }
            info!("SCMOD_SCRIPT card type={kind} original={n} kept={kept} icons={icons}");
        }
        Some(())
    }
    /// Fallback only for unmodified animation tables. This is called once
    /// on the game thread, never inside the file callback or on the renderer.
    pub(crate) unsafe fn script_animations(&self) -> Option<scmod_script::Animations> {
        let bytes = unsafe { self.read_game_file(c"scripts/iscript.bin")? };
        scmod_script::Animations::parse(&bytes).ok()
    }
    pub(crate) fn script_damage(&self) -> bool {
        self.script_api.damage.is_some()
    }
    pub(crate) fn script_operations(&self) -> bool {
        self.script_api.damage.is_some()
            && self.script_api.kill.is_some()
            && self.script_api.actions.is_some()
    }
    /// Called with an in-map point on the game thread. The pathing region
    /// includes split 8-pixel minitiles. Unit collisions are a separate test.
    pub(crate) unsafe fn script_walkable(&self, x: i16, y: i16) -> bool {
        unsafe {
            let ptr = self.pathing();
            if ptr.is_null() {
                return false;
            }
            if self.large_map_active() {
                let (Ok(px), Ok(py)) = (u32::try_from(x), u32::try_from(y)) else {
                    return false;
                };
                let (tx, ty) = (px / 32, py / 32);
                if tx >= 512 || ty >= 512 {
                    return false;
                }
                let raw = ptr
                    .byte_add(std::mem::offset_of!(bw::Pathing, map_tile_regions))
                    .cast::<u16>()
                    .add((ty * 512 + tx) as usize)
                    .read();
                let extra = crate::game_thread::pathing::EXTRA_BYTES;
                let id = if raw < 0x2000 {
                    raw
                } else {
                    let index = usize::from(raw - 0x2000);
                    if index >= 25000 {
                        return false;
                    }
                    let split = ptr
                        .byte_add(std::mem::offset_of!(bw::Pathing, split_regions) + extra)
                        .cast::<bw::SplitRegion>()
                        .add(index)
                        .read();
                    let subtile = (px & 31) / 8 + ((py & 31) / 8) * 4;
                    if split.minitile_flags & (1 << subtile) != 0 {
                        split.region_true
                    } else {
                        split.region_false
                    }
                };
                if id >= 5000 {
                    return false;
                }
                let region = ptr
                    .byte_add(std::mem::offset_of!(bw::Pathing, regions) + extra)
                    .cast::<bw::Region>()
                    .add(usize::from(id));
                return (*region).walkability != 0x1ffd;
            }
            let path = bw_dat::Pathing::from_ptr(ptr);
            let Some(id) = path.region_id_for_point(&bw::Point { x, y }) else {
                return false;
            };
            (*ptr)
                .regions
                .get(id as usize)
                .is_some_and(|region| region.walkability != 0x1ffd)
        }
    }
    /// The engine moves the unit directly. Avoid going off the map even
    /// when the center is in bounds and the mod changed the unit's size.
    pub(crate) unsafe fn script_fits(&self, unit: Unit, x: i16, y: i16) -> bool {
        let size = unit.id().dimensions();
        let (Ok(x), Ok(y)) = (u32::try_from(x), u32::try_from(y)) else {
            return false;
        };
        unsafe {
            x >= size.left as u32
                && y >= size.top as u32
                && x + (size.right as u32) < self.map_width_pixels.resolve()
                && y + (size.bottom as u32) < self.map_height_pixels.resolve()
        }
    }
    /// This is the turn system's selection table, never the local UI's list.
    pub(crate) unsafe fn script_selection(&self, slot: u8) -> Option<[*mut bw::Unit; 12]> {
        if !(1..=8).contains(&slot) {
            return None;
        }
        unsafe {
            let rows = self.selection.simulated_selections.as_ref()?.resolve();
            if rows.is_null() {
                return None;
            }
            Some(std::array::from_fn(|i| {
                *rows.add(usize::from(slot - 1) * 12 + i)
            }))
        }
    }
    /// The script callback runs after BW steps. Requests that consume
    /// randomness must advance the synchronized stream on both clients.
    pub(crate) unsafe fn script_simulation(&self, commit: impl FnOnce()) {
        unsafe {
            let old = self.enable_rng.resolve();
            self.enable_rng.write(1);
            commit();
            self.enable_rng.write(old);
        }
    }
    pub(crate) unsafe fn script_order(&'static self, u: Unit, c: Command, target: Option<Unit>) {
        let which = match c.order {
            Order::Stop => order::STOP,
            Order::Hold => order::HOLD_POSITION,
            Order::Move => order::MOVE,
            Order::Attack(_) => {
                let id = u.id().attack_unit_order();
                if target.is_none() || !id.is_attack_order() {
                    return;
                }
                id
            }
            Order::AttackMove => order::ATTACK_MOVE,
            Order::Patrol => order::PATROL,
        };
        unsafe {
            // An uninterruptible native action or a full order pool may
            // postpone the request. Never advance an unrelated queue item.
            game::prepare_issue_order(self, u, which, c.x, c.y, target, 228, true);
            let first = (**u).order_queue_begin;
            if first.is_null()
                || (*first).order_id != which.0
                || (*first).target.unit != target.map_or(std::ptr::null_mut(), |v| *v)
                || (*first).target.pos != (bw::Point { x: c.x, y: c.y })
            {
                return;
            }
            let activate = Thiscall::<unsafe extern "C" fn(*mut bw::Unit)>::foreign(
                self.do_next_queued_order.0 as usize,
            );
            activate.call1(*u);
        }
    }
    pub(crate) unsafe fn script_kill(&self, victim: Unit, source: Option<Unit>) {
        unsafe {
            (**victim).maelstrom_timer = 0;
            if let (Some(attacker), Some(damage)) = (source, self.script_api.damage) {
                // The game's HP resolver credits the actual attacker, score
                // and deaths exactly once. This is not a weapon impact.
                type Damage = unsafe extern "C" fn(
                    *mut bw::Unit,
                    usize,
                    *mut bw::Unit,
                    usize,
                    usize,
                ) -> usize;
                let resolve: Damage = std::mem::transmute(damage.0 as usize);
                resolve(
                    *victim,
                    victim.hitpoints() as usize,
                    *attacker,
                    attacker.player() as usize,
                    0,
                );
            } else if let Some(kill) = self.script_api.kill {
                Thiscall::<unsafe extern "C" fn(*mut bw::Unit)>::foreign(kill.0 as usize)
                    .call1(*victim);
            }
        }
    }
    pub(crate) unsafe fn script_create(&self, spawn: &Spawn) {
        unsafe { self.script_location(44, spawn.slot, spawn.kind, spawn.x, spawn.y) }
    }
    pub(crate) unsafe fn script_remove(&self, unit: Unit) {
        let p = unit.position();
        unsafe { self.script_location(25, unit.player() + 1, unit.id().0, p.x, p.y) }
    }
    // Invoke one standard Create Unit or Remove Unit At Location action
    // synchronously. Preserve the map's location including its height mask.
    unsafe fn script_location(&self, op: u8, slot: u8, kind: u16, x: i16, y: i16) {
        unsafe {
            let Some(table) = self.script_api.actions else {
                return;
            };
            let game = self.game();
            let loc = &raw mut (*game).locations[254];
            let previous = loc.read();
            let x = i32::from(x);
            let y = i32::from(y);
            (*loc).area.left = x;
            (*loc).area.right = x + 1;
            (*loc).area.top = y;
            (*loc).area.bottom = y + 1;
            (*loc).flags = 0;
            // CHK action layout. One unit and one physical player. No
            // authored action index, string, script, or execution flags.
            let mut raw = [0u32; 8];
            raw[0] = 255;
            raw[4] = u32::from(slot - 1);
            raw[6] = u32::from(kind) | (u32::from(op) << 16) | (1 << 24);
            raw[7] = 0x14;
            type Action = unsafe extern "C" fn(*mut u32) -> u32;
            let execute = *(table.0 as *const Action).add(op as usize);
            execute(raw.as_mut_ptr());
            loc.write(previous);
        }
    }
}

//! Private solo Barracks trial. Submit training requests and initialize the
//! timer and health gain for new types. StarCraft advances its queue and
//! finishes each unit.
use super::{
    Bw, BwScr, Check, FIRST, Live, STAT_BYTES, UnitId, bw, columns::Production, in_pool, queue,
};
use bw_dat::{Game, Race, Unit, order};

pub(super) fn price(id: UnitId) -> Production {
    Production {
        minerals: id.mineral_cost(),
        gas: id.gas_cost(),
        frames: id.build_time(),
        supply_half: id.supply_cost(),
    }
}

fn resources(game: Game) -> (u32, u32, u32) {
    (
        game.minerals(0),
        game.gas(0),
        game.supply_used(0, Race::Terran),
    )
}

// Caller has matched the unique P1 Barracks and a validated roster row.
// Never reset a training order in progress when adding another unit.
unsafe fn submit(game: Game, producer: Unit, id: UnitId) -> bool {
    if !producer.is_completed()
        || !producer.is_landed_building()
        || producer.is_disabled()
        || matches!(
            producer.order(),
            order::DIE | order::LIFTOFF | order::LIFTING_OFF
        )
        || !matches!(producer.secondary_order(), order::NOTHING | order::TRAIN)
        || !game.unit_available(0, UnitId(0))
    {
        return false;
    }
    let cost = price(id);
    let (minerals, gas, used) = resources(game);
    let cap = game
        .supply_provided(0, Race::Terran)
        .min(game.supply_max(0, Race::Terran));
    let budget = queue::Budget {
        minerals,
        gas,
        free_half: cap.saturating_sub(used),
    };
    let (rows, head) = unsafe {
        (
            (**producer).build_queue,
            (**producer).current_build_slot as usize,
        )
    };
    let Some(slot) = queue::append_slot(rows, head, budget, cost) else {
        return false;
    };
    let idle = producer.secondary_order() == order::NOTHING;
    if idle && (slot != head || producer.currently_building().is_some()) {
        return false;
    }
    // Commit only after all checks. No native callback or Lua code runs
    // between charging the player and making this slot visible.
    game.reduce_minerals(0, cost.minerals);
    game.reduce_gas(0, cost.gas);
    unsafe {
        (**producer).build_queue[slot] = id.0;
        if idle {
            (**producer).secondary_order_state = 0;
            (**producer).secondary_order_target.pos = bw::Point { x: 0, y: 0 };
            (**producer).secondary_order = order::TRAIN.0;
        }
    }
    true
}

pub(super) struct Trial {
    auto: bool,
    child: Option<u32>,
    // Record an unfinished unit and a decreasing native timer for each type.
    first: [Option<(u32, u16)>; 3],
    progressed: [bool; 3],
    finished: bool,
}

impl Trial {
    pub(super) fn new() -> Self {
        Self {
            child: None,
            auto: std::env::var("SB_COOP_ROSTER_ORDERS").as_deref() == Ok("1"),
            first: [None; 3],
            progressed: [false; 3],
            finished: false,
        }
    }

    pub(super) unsafe fn tick(
        &mut self,
        bw: &'static BwScr,
        raw: *mut bw::Game,
        frame: u32,
        live: &Live,
    ) -> Check<()> {
        let game = unsafe { Game::from_ptr(raw) };
        let n = live.units.len();
        // Switches 1 and 2 are reserved on this exact map and set only by
        // the pinned Lua panel after synchronized delivery of a P1 click.
        let requests = unsafe { (*raw).unkeb50[0] & 3 };
        if requests != 0 {
            unsafe { (*raw).unkeb50[0] &= !3 };
        }
        if self.finished || frame < 24 {
            return Ok(());
        }
        let pool = unsafe { bw.unit_array() }.ok_or("no pool")?;
        let mut barracks = None;
        let mut seen = [0u32; 3];
        for (i, u) in unsafe { bw.active_units() }.enumerate() {
            if i >= pool.len() || !in_pool(&pool, *u) {
                return Err("invalid training list");
            }
            if u.player() != 0 {
                continue;
            }
            let kind = usize::from(u.id().0);
            match kind {
                111 => {
                    if barracks.replace(u).is_some() {
                        return Err("ambiguous Barracks");
                    }
                }
                5 | 6 => return Err("truncated production ID"),
                0 if u.is_completed() => seen[0] += 1,
                _ if (FIRST..FIRST + n).contains(&kind) && u.is_completed() => {
                    let index = kind - FIRST;
                    if self.auto && u.hitpoints() != live.units[index].hp as i32 * 256 {
                        error!(
                            "SCMOD_ROSTER trained id={kind} hp={} expected={}",
                            u.hitpoints(),
                            live.units[index].hp * 256
                        );
                        return Err("unexpected trained health");
                    }
                    seen[index + 1] += 1;
                }
                _ => {}
            }
        }
        let producer = barracks.ok_or("missing Barracks")?;
        let kinds = [UnitId(0), UnitId(261), UnitId(262)];
        let kinds = &kinds[..=n];
        if self.auto && frame == 24 {
            let before = resources(game);
            if seen != [1, 0, 0]
                || before != (2000, 2000, 2)
                || unsafe { (**producer).build_queue } != [queue::EMPTY; 5]
            {
                error!(
                    "SCMOD_ROSTER initial seen={seen:?} resources={before:?} queue={:?}",
                    unsafe { (**producer).build_queue }
                );
                return Err("unexpected training control");
            }
            for &kind in kinds[1..].iter().chain(&kinds[..1]) {
                if !unsafe { submit(game, producer, kind) } {
                    error!(
                        "SCMOD_ROSTER rejected id={} order={} secondary={} cap={} provided={} marine={}",
                        kind.0,
                        producer.order().0,
                        producer.secondary_order().0,
                        game.supply_max(0, Race::Terran),
                        game.supply_provided(0, Race::Terran),
                        game.unit_available(0, UnitId(0))
                    );
                    return Err("training request denied");
                }
            }
            let (m, g, s) = resources(game);
            info!(
                "SCMOD_TRAIN queued frame={frame} ids={} minerals={m} gas={g} used={s}",
                if n == 2 { "0,261,262" } else { "0,261" }
            );
        }
        if !self.auto {
            for (index, &kind) in kinds[1..].iter().enumerate() {
                if requests & (1 << index) != 0 {
                    let accepted = unsafe { submit(game, producer, kind) };
                    info!(
                        "SCMOD_TRAIN click frame={frame} id={} accepted={accepted}",
                        kind.0
                    );
                }
            }
            if frame.is_multiple_of(48) {
                info!(
                    "SCMOD_TRAIN manual frame={frame} active={},{},{}",
                    seen[0], seen[1], seen[2]
                );
            }
        }
        let mut child = None;
        if producer.secondary_order() == order::TRAIN
            && let Some(u) = producer.currently_building()
        {
            if !in_pool(&pool, *u) || u.player() != 0 {
                return Err("invalid Barracks child");
            }
            if !u.is_completed() {
                let handle = pool.to_unique_id(u);
                child = Some(handle);
                if self.child != child && (FIRST..FIRST + n).contains(&(u.id().0 as usize)) {
                    // Build 13515 can start an extended type with a wrapped
                    // timer (65535). Initialize once for this queue head,
                    // never on subsequent ticks or on a stock unit.
                    let index = unsafe { (**producer).current_build_slot as usize };
                    if index >= 5 || unsafe { (**producer).build_queue[index] } != u.id().0 {
                        return Err("training child does not match queue head");
                    }
                    let before = unsafe { (**u).remaining_build_time };
                    let duration = u.id().build_time() as u16;
                    if before != duration && before != duration - 1 {
                        let remaining = duration.checked_sub(1).ok_or("invalid train time")?;
                        let gain =
                            queue::construction_gain(u.hitpoints(), u.id().hitpoints(), remaining)
                                .ok_or("invalid construction health")?;
                        unsafe {
                            (**u).remaining_build_time = remaining;
                            (**u).build_hp_gain = gain;
                        }
                    }
                    info!(
                        "SCMOD_TRAIN started frame={frame} id={} before={before} duration={duration} hp={} gain={}",
                        u.id().0,
                        u.hitpoints(),
                        unsafe { (**u).build_hp_gain }
                    );
                }
                if !self.auto {
                    self.child = child;
                    return Ok(());
                }
                let slot = kinds
                    .iter()
                    .position(|&kind| kind == u.id())
                    .ok_or("unexpected child type")?;
                let remaining = unsafe { (**u).remaining_build_time };
                let first = self.first[slot].get_or_insert((frame, remaining));
                if remaining < first.1 && !self.progressed[slot] {
                    self.progressed[slot] = true;
                    info!(
                        "SCMOD_TRAIN progress id={} start={} first={} frame={frame} left={remaining}",
                        u.id().0,
                        first.0,
                        first.1
                    );
                }
            }
        }
        self.child = child;
        if !self.auto {
            return Ok(());
        }
        let rows = unsafe { (**producer).build_queue };
        if frame.is_multiple_of(240) {
            info!(
                "SCMOD_TRAIN sample frame={frame} active={seen:?} queue={rows:?} resources={:?}",
                resources(game)
            );
        }
        if rows != [queue::EMPTY; 5] || seen[..=n] != [2, 1, 1][..=n] {
            return Ok(());
        }
        if !self.progressed[..=n].iter().all(|&b| b) {
            return Err("missing training progress");
        }
        let mut expected = (2000u32, 2000u32, 2u32);
        for (i, &kind) in kinds.iter().enumerate() {
            let p = price(kind);
            expected.0 -= p.minerals;
            expected.1 -= p.gas;
            expected.2 += p.supply_half;
            for field in 0..2 {
                let counts = (live.stats + STAT_BYTES * field) as *const u32;
                let id = kind.0 as usize;
                if unsafe { *counts.add(id * 12) } != seen[i]
                    || (i > 0 && unsafe { *counts.add((id & 255) * 12) } != 0)
                {
                    return Err("trained counts or alias");
                }
            }
        }
        let (m, g, s) = resources(game);
        if (m, g, s) != expected {
            return Err("training resources or supply");
        }
        info!(
            "SCMOD_TRAIN verified frame={frame} active={},{},{} minerals={m} gas={g} used={s}",
            seen[0], seen[1], seen[2]
        );
        self.finished = true;
        Ok(())
    }
}

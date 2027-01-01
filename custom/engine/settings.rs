//! Only included in the separate experimental client. No pack paths or
//! launcher preferences can change either capability mid-match.
use crate::app_messages::{GameSetupInfo, GameType};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

static POOLS: AtomicBool = AtomicBool::new(false);
static ROUTE_PLAYERS: AtomicU8 = AtomicU8::new(0);

pub(crate) fn engine_pools() -> bool {
    POOLS.load(Ordering::Acquire)
}

pub(crate) fn routes_for(player: u8) -> bool {
    player < 8 && ROUTE_PLAYERS.load(Ordering::Acquire) & (1 << player) != 0
}

pub(super) fn prepare(setup: &GameSetupInfo, script: &scmod_script::Script) -> bool {
    let pools = script.needs("engine-pools");
    let routes = script.needs("engine-routes");
    if !pools && !routes {
        return true;
    }
    if !matches!(setup.game_type, GameType::Ums) || setup.is_replay() || setup.runs_eud_triggers() {
        error!("SCMOD_SCRIPT detail Native experiments require a non-EUD UMS mission");
        return false;
    }
    let mut players = 0u8;
    for slot in setup.slots.iter().filter(|s| s.is_human()) {
        let Some(id) = slot.player_id.filter(|p| *p < 8) else {
            return false;
        };
        players |= 1u8 << id;
    }
    if players == 0 {
        return false;
    }
    POOLS.store(pools, Ordering::Release);
    ROUTE_PLAYERS.store(if routes { players } else { 0 }, Ordering::Release);
    info!("SCMOD_ENGINE routes={routes} pools={pools} humans={players}");
    true
}

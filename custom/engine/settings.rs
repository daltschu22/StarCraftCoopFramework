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
    let dat = script.needs("engine-dat");
    if !pools && !routes && !dat {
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
    #[cfg(target_arch = "x86_64")]
    if dat && !routes && !pools && players == 1
        && setup.slots.iter().filter(|s| s.is_human()).count() == 1
        && let crate::app_messages::MapInfo::Game(map) = &setup.map
    {
        crate::bw_scr::roster_native::authorize(&map.hash);
    }
    POOLS.store(pools, Ordering::Release);
    ROUTE_PLAYERS.store(if routes { players } else { 0 }, Ordering::Release);
    info!("SCMOD_ENGINE routes={routes} pools={pools} humans={players} dat={dat}");
    true
}

/// Publish only the validated classic rows. Extended rules remain in the
/// mission's separate tables. Never narrow an extended ID to a byte.
pub(super) fn apply_dat(
    frame: &mut super::Frame,
    actions: &[scmod_script::dat_runtime::mission::Action],
) {
    use scmod_script::dat_runtime::mission::Action;
    if actions.is_empty() {
        return;
    }
    // The simulation thread owns this frame. Validation has completed
    // and the borrow ends before any native order or spawn handler runs.
    let game = unsafe { &mut *frame.0 };
    for &action in actions {
        match action {
            Action::Unit {
                player,
                unit,
                available,
            } if player < 12 && unit < 228 => {
                game.unit_availability[player as usize][unit as usize] = available.into();
            }
            Action::Upgrade {
                player,
                upgrade,
                level,
                max,
            } if player < 12 && upgrade < 61 => {
                let p = player as usize;
                let i = upgrade as usize;
                if i < 46 {
                    game.upgrade_level_sc[p][i] = level;
                    game.upgrade_limit_sc[p][i] = max;
                } else {
                    game.upgrade_level_bw[p][i - 46] = level;
                    game.upgrade_limit_bw[p][i - 46] = max;
                }
            }
            Action::Tech {
                player,
                tech,
                researched,
                available,
            } if player < 12 && tech < 44 => {
                let p = player as usize;
                let i = tech as usize;
                if i < 24 {
                    game.tech_level_sc[p][i] = researched.into();
                    game.tech_availability_sc[p][i] = available.into();
                } else {
                    game.tech_level_bw[p][i - 24] = researched.into();
                    game.tech_availability_bw[p][i - 24] = available.into();
                }
            }
            _ => unreachable!("only validated classic rules enter dat_setup"),
        }
    }
    info!(
        "SCMOD_ENGINE applied {} classic DAT rules at frame {}",
        actions.len(),
        frame.number()
    );
}

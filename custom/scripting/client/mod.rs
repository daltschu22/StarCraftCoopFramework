//! Only included by build-client.ps1 -Lua. One game per process.
use super::Frame;
use crate::bw::unit::UnitIterator;
use crate::game_thread::{GameThreadMessage, send_game_msg_to_async};
use egui::{Context, Rect};
use parking_lot::Mutex;
use scmod_script::{Counter, Draw, ENTRY, Handles, Inputs, Script};

mod audio;
pub(crate) mod buttons;
mod dispatch;
mod impacts;
mod output;
mod pictures;
mod roster;
pub(crate) use impacts::Impact;

struct Mission {
    install_vulture: bool,
    script: Script,
    player: Option<audio::Player>,
    sfx_ready: bool,
    sfx_reported: bool,
    credit: Option<Credit>,
    handles: Handles,
}
// A bounded observation for a playtest, never an input to mission logic.
// Other combat can affect these totals. Test one isolated kill at a time.
struct Credit {
    at: u32,
    slot: u8,
    kind: u16,
    kills: u32,
    score: u32,
}
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

static VM: Mutex<Option<Mission>> = Mutex::new(None);
#[derive(Clone)]
struct Display {
    frame: u32,
    commands: Arc<[Draw]>,
}
static OVERLAY: Mutex<Option<Display>> = Mutex::new(None);
static PAINTED: AtomicBool = AtomicBool::new(false);
static GRAPHICS: AtomicBool = AtomicBool::new(false);

pub(crate) fn prepare(setup: &crate::app_messages::GameSetupInfo) -> bool {
    let Some(bytes) = super::asset(ENTRY.as_bytes()) else {
        error!("Script client needs the versioned script asset");
        return false;
    };
    let crate::app_messages::MapInfo::Game(map) = &setup.map else {
        error!("SCMOD_SCRIPT detail Expected a custom mission");
        return false;
    };
    match Script::load_with_assets(bytes, |key| super::asset(key.as_bytes())).and_then(
        |(mut script, images)| {
            let info = scmod_script::Context {
                mission: map.id.clone(),
                difficulty: setup.scenario_difficulty.clone().unwrap_or_default(),
                humans: setup
                    .slots
                    .iter()
                    .filter(|s| s.is_human())
                    .map(|s| s.player_id.and_then(|p| p.checked_add(1)).unwrap_or(0))
                    .collect(),
                width: map.map_data.width.saturating_mul(32),
                height: map.map_data.height.saturating_mul(32),
            };
            script.context(info, Some(&map.hash))?;
            match (script.needs("save"), &setup.scenario_saved) {
                (true, Some(raw)) => script.start_snapshot(
                    scmod_script::values::Values::parse(raw).map_err(std::io::Error::other)?,
                    setup.scenario_resumed,
                )?,
                (false, None) => (),
                _ => {
                    return Err(std::io::Error::other(
                        "Campaign values need a compatible launcher and a pack built with save",
                    )
                    .into());
                }
            }
            Ok((script, images))
        },
    ) {
        Ok((script, images)) => {
            if let Some(warning) = script.animations.as_ref().and_then(|table| table.warning()) {
                warn!("SCMOD_SCRIPT {warning}");
            }
            if script.needs("damage") && !crate::bw::get_bw().script_damage() {
                error!("SCMOD_SCRIPT detail Weapon rules unavailable on this game build");
                return false;
            }
            pictures::prepare(images);
            *VM.lock() = Some(Mission {
                install_vulture: script.needs("barracks-vulture"),
                player: (!script.sounds.is_empty()).then(audio::Player::new),
                sfx_ready: false,
                sfx_reported: false,
                credit: None,
                script,
                handles: Handles::default(),
            });
            info!("SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1 actions=1 unwind=1");
            info!("{}", scmod_script::CAPABILITIES);
            true
        }
        Err(e) => {
            error!("SCMOD_SCRIPT detail {}", scmod_script::diagnostic(&e));
            error!("Invalid script. Check the source with scmod-script before playing.");
            false
        }
    }
}

// Called by the engine's one-shot result path. A failed, unstarted or
// interrupted callback must never leak an earlier proposal into a win.
pub(crate) fn report_values() {
    let proposal = VM.try_lock().and_then(|mut vm| {
        let mission = vm.as_mut()?;
        // Disconnect the worker. It resets its own device off the game thread.
        mission.player.take();
        mission.script.proposal()?.encode().ok()
    });
    if let Some(text) = proposal {
        send_game_msg_to_async(GameThreadMessage::Campaign("SCRIPT_SAVED", text));
        info!("SCMOD_SCRIPT proposal ready");
    }
}

fn counter(game: &mut Frame, key: Counter) -> Option<&mut u32> {
    match key {
        Counter::Minerals(p) => game.minerals(p),
        Counter::Gas(p) => game.gas(p),
        Counter::Deaths(p, unit) => game.deaths(p, unit),
    }
}

pub(super) fn step(game: &mut Frame, array: Option<bw_dat::UnitArray>, active: UnitIterator) {
    let mut vm = VM.lock();
    let Some(mission) = vm.as_mut() else { return };
    let frame = game.number();
    if let Some(row) = &mission.credit
        && frame == row.at.saturating_add(64)
        && let Some((kills, score)) = game.credit(row.slot, row.kind)
    {
        info!(
            "SCMOD_SCRIPT credit frame={frame} slot={} type={} kills={} points={}",
            row.slot,
            row.kind,
            kills.wrapping_sub(row.kills),
            score.wrapping_sub(row.score)
        );
    }
    let (events, dropped) = impacts::drain(&mission.handles);
    let incoming = buttons::drain();
    let mut failure = None;
    let mut reason = String::new();
    if std::mem::take(&mut mission.install_vulture)
        && unsafe { crate::bw::get_bw().script_barracks_vulture() }.is_none()
    {
        failure = Some("Native Vulture production could not verify the stock cards and producer".to_owned());
    }
    if !mission.script.commands.is_empty() {
        let requested = std::mem::take(&mut mission.script.commands);
        if unsafe { crate::bw::get_bw().script_cards(&requested) }.is_none() {
            failure =
                Some("Command card or requested icon unavailable on this game build".to_owned());
        }
    }
    if mission.script.needs("animations") && mission.script.animations.is_none() {
        mission.script.animations = unsafe { crate::bw::get_bw().script_animations() };
        if mission.script.animations.is_none() {
            failure = Some("Animation table unavailable on this game build".to_owned());
        }
    }
    let batch = roster::read(
        &mut mission.handles,
        array,
        active,
        mission.script.animations.as_ref(),
    )
    .and_then(|roster| {
        if failure.is_some() {
            return None;
        }
        let hits = impacts::resolved(events, &mission.handles);
        let removable = |id| roster.removable(id);
        let map = scmod_script::Battlefield {
            // The pinned Game layout stores 256 trigger bits immediately
            // before the 255 live locations. Copy only frame-local values.
            switches: unsafe { (*game.0).unkeb50 },
            locations: if mission.script.needs("locations") {
                unsafe { &(*game.0).locations }
                    .iter()
                    .map(|loc| scmod_script::Location {
                        left: loc.area.left,
                        top: loc.area.top,
                        right: loc.area.right,
                        bottom: loc.area.bottom,
                        flags: loc.flags,
                    })
                    .collect()
            } else {
                Vec::new()
            },
            walkable: &|x, y| unsafe { crate::bw::get_bw().script_walkable(x, y) },
            fits: &|id, x, y| roster.fits(id, x, y),
            removable: &removable,
            alliances: game.alliances(),
            selected: if mission.script.needs("selection") {
                roster.selections()?
            } else {
                Default::default()
            },
        };
        let batch = mission
            .script
            .step_on_map(
                frame,
                |key| counter(game, key).map_or(0, |v| *v),
                Inputs {
                    units: &roster.snapshot,
                    hits: &hits,
                    dropped,
                    actions: &incoming,
                },
                &map,
            )
            .map_err(|e| {
                if e.downcast_ref::<scmod_script::HitOverflow>().is_some() {
                    reason = "HIT_LIMIT".into();
                }
                failure = Some(scmod_script::diagnostic(&e));
            })
            .ok()?;
        if !mission.sfx_ready
            && batch
                .cues
                .iter()
                .any(|c| matches!(c, scmod_script::Cue::Game { .. }))
        {
            if !unsafe { crate::bw::get_bw().script_sfx_valid() } {
                failure =
                    Some("Game cues require the original sound table from build 13515".to_owned());
                return None;
            }
            mission.sfx_ready = true;
        }
        if mission.credit.is_none() {
            for (id, end) in &batch.endings {
                if let scmod_script::Ending::Kill(Some(by)) = end {
                    let slot = roster.snapshot.get(by)?.slot;
                    let kind = roster.snapshot.get(id)?.kind;
                    let (kills, score) = game.credit(slot, kind)?;
                    mission.credit = Some(Credit {
                        at: frame,
                        slot,
                        kind,
                        kills,
                        score,
                    });
                    break;
                }
            }
        }
        roster.commit(&batch)?;
        if mission.script.needs("damage") {
            impacts::publish(roster.rules(mission.script.damage()));
        }
        Some(batch)
    });
    let usage = mission.script.instructions();
    if usage.peak_frame == Some(frame) {
        info!(
            "SCMOD_SCRIPT instructions limit={} interval={} load={} peak={} frame={frame}",
            usage.limit, usage.interval, usage.load, usage.peak
        );
    }
    let Some(batch) = batch else {
        impacts::publish(Default::default());
        *vm = None;
        *OVERLAY.lock() = None;
        error!("SCMOD_SCRIPT stopped at frame {frame}. Rehearse the script with scmod-script.");
        error!(
            "SCMOD_SCRIPT detail {}",
            failure
                .as_deref()
                .unwrap_or("The unit snapshot changed during the callback")
        );
        send_game_msg_to_async(GameThreadMessage::Campaign("SCRIPT_ERROR", reason));
        return;
    };
    // Apply just the edited bits after the entire callback succeeds.
    if !batch.switches.is_empty() {
        batch.apply_switches(unsafe { &mut (*game.0).unkeb50 });
    }
    for (key, value) in batch.writes {
        if let Some(cell) = counter(game, key) {
            *cell = value;
        }
    }
    if batch.checkpoint
        && let Some(snapshot) = mission.script.proposal().and_then(|v| v.encode().ok())
    {
        send_game_msg_to_async(GameThreadMessage::Campaign(
            "SCRIPT_CHECKPOINT",
            format!("{frame} {snapshot}"),
        ));
    }
    for cue in &batch.cues {
        if let scmod_script::Cue::Game { id, point } = cue {
            // SAFETY: Numeric ID checked by the shared VM. The game
            // table was verified before any part of this tick committed.
            unsafe {
                crate::bw::get_bw().rollback_play_sound(
                    u32::from(*id),
                    1.0,
                    point.map(|[x, y]| (x, y)),
                    None,
                );
            }
            if !mission.sfx_reported {
                info!("SCMOD_SCRIPT cue game");
                mission.sfx_reported = true;
            }
        }
    }
    if let Some(player) = &mut mission.player {
        player.publish(&mission.script.sounds, &batch.cues);
    }
    for line in batch.notes {
        info!("SCMOD_NOTE frame={frame} {line}");
    }
    for action in batch.accepted {
        let point = action
            .point
            .map(|[x, y]| format!(" x={x} y={y}"))
            .unwrap_or_default();
        info!(
            "SCMOD_SCRIPT action slot={} id={} issued={} frame={frame}{point}",
            action.slot, action.id, action.issued
        );
    }
    *OVERLAY.lock() = (!batch.overlay.is_empty()).then(|| Display {
        frame,
        commands: batch.overlay.into(),
    });
}

// The camera and fog are sampled only while drawing, never in the VM.
pub(crate) fn draw(
    ctx: &Context,
    slot: u8,
    hd: bool,
    view: scmod_script::render::View,
    visible: impl Fn(i32, i32) -> bool,
    available: impl Fn(Rect) -> bool,
) -> (Vec<Rect>, Option<String>) {
    let Some(Display { frame, commands }) = OVERLAY.lock().clone() else {
        buttons::cancel_click();
        return (vec![], None);
    };
    let targets = scmod_script::render::paint(
        ctx,
        &commands,
        slot,
        view,
        visible,
        &available,
        pictures::texture,
    );
    if !PAINTED.swap(true, Ordering::Relaxed) {
        info!("SCMOD_SCRIPT painted {} commands", commands.len());
    }
    if frame >= 96 && !GRAPHICS.swap(true, Ordering::Relaxed) {
        info!(
            "SCMOD_SCRIPT graphics {}",
            if hd { "hd" } else { "classic" }
        );
    }
    buttons::click(ctx, slot, frame, &targets, view, available)
}

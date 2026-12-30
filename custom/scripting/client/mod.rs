//! Only included by build-client.ps1 -Lua. One game per process.
use super::Frame;
use crate::bw::unit::UnitIterator;
use crate::game_thread::{GameThreadMessage, send_game_msg_to_async};
use egui::{Context, Rect};
use parking_lot::Mutex;
use scmod_script::{Counter, Draw, ENTRY, Handles, Inputs, Script};

pub(crate) mod buttons;
mod impacts;
mod pictures;
mod roster;
pub(crate) use impacts::Impact;

struct Mission {
    script: Script,
    handles: Handles,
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
            Ok((script, images))
        },
    ) {
        Ok((script, images)) => {
            pictures::prepare(images);
            *VM.lock() = Some(Mission {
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

fn counter<'a>(game: &'a mut Frame<'_>, key: Counter) -> Option<&'a mut u32> {
    match key {
        Counter::Minerals(p) => game.minerals(p),
        Counter::Gas(p) => game.gas(p),
        Counter::Deaths(p, unit) => game.deaths(p, unit),
    }
}

pub(super) fn step(game: &mut Frame<'_>, array: Option<bw_dat::UnitArray>, active: UnitIterator) {
    let mut vm = VM.lock();
    let Some(mission) = vm.as_mut() else { return };
    let frame = game.number();
    let events = impacts::drain(&mission.handles);
    let incoming = buttons::drain();
    let mut failure = None;
    let batch = roster::read(&mut mission.handles, array, active).and_then(|roster| {
        let hits = impacts::resolved(events, &mission.handles);
        let batch = mission
            .script
            .step_with_inputs(
                frame,
                |key| counter(game, key).map_or(0, |v| *v),
                Inputs {
                    units: &roster.snapshot,
                    hits: &hits,
                    actions: &incoming,
                },
            )
            .map_err(|e| {
                failure = Some(scmod_script::diagnostic(&e));
            })
            .ok()?;
        roster.commit(&batch.unit_writes)?;
        Some(batch)
    });
    let Some(batch) = batch else {
        *vm = None;
        *OVERLAY.lock() = None;
        error!("SCMOD_SCRIPT stopped at frame {frame}. Rehearse the script with scmod-script.");
        error!(
            "SCMOD_SCRIPT detail {}",
            failure
                .as_deref()
                .unwrap_or("The unit snapshot changed during the callback")
        );
        send_game_msg_to_async(GameThreadMessage::Campaign("SCRIPT_ERROR", String::new()));
        return;
    };
    for (key, value) in batch.writes {
        if let Some(cell) = counter(game, key) {
            *cell = value;
        }
    }
    for line in batch.notes {
        info!("SCMOD_NOTE frame={frame} {line}");
    }
    for action in batch.accepted {
        info!(
            "SCMOD_SCRIPT action slot={} id={} issued={} frame={frame}",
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
        available,
        pictures::texture,
    );
    if !PAINTED.swap(true, Ordering::Relaxed) {
        info!("SCMOD_SCRIPT painted {} commands", commands.len());
    }
    let click = buttons::click(ctx, slot, frame, &targets);
    (targets.into_iter().map(|(_, r)| r).collect(), click)
}

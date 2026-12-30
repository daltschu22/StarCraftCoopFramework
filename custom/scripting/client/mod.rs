//! Only included by build-client.ps1 -Lua. One game per process.
use super::Frame;
use crate::bw::unit::UnitIterator;
use crate::game_thread::{GameThreadMessage, send_game_msg_to_async};
use egui::{Align2, Color32, Context, FontId, LayerId, Order, Rect, Stroke, pos2, vec2};
use parking_lot::Mutex;
use scmod_script::{Counter, Draw, ENTRY, Handles, Inputs, Script};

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
static OVERLAY: Mutex<Option<Arc<[Draw]>>> = Mutex::new(None);
static PAINTED: AtomicBool = AtomicBool::new(false);

pub(crate) fn prepare() -> bool {
    let Some(bytes) = super::asset(ENTRY.as_bytes()) else {
        error!("Script client needs the versioned script asset");
        return false;
    };
    match Script::load_with_assets(bytes, |key| super::asset(key.as_bytes())) {
        Ok((script, images)) => {
            pictures::prepare(images);
            *VM.lock() = Some(Mission {
                script,
                handles: Handles::default(),
            });
            info!("SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1");
            true
        }
        Err(_) => {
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
                },
            )
            .ok()?;
        roster.commit(&batch.unit_writes)?;
        Some(batch)
    });
    let Some(batch) = batch else {
        *vm = None;
        *OVERLAY.lock() = None;
        error!("SCMOD_SCRIPT stopped at frame {frame}. Rehearse the script with scmod-script.");
        send_game_msg_to_async(GameThreadMessage::Campaign("SCRIPT_ERROR", String::new()));
        return;
    };
    for (key, value) in batch.writes {
        if let Some(cell) = counter(game, key) {
            *cell = value;
        }
    }
    *OVERLAY.lock() = (!batch.overlay.is_empty()).then(|| batch.overlay.into());
}

// No Lua or game access on the render thread. Center a 1280 x 720 canvas
// and preserve its aspect ratio even in a narrow game window.
pub(super) fn draw(ctx: &Context) {
    let Some(commands) = OVERLAY.lock().clone() else {
        return;
    };
    let screen = ctx.viewport_rect();
    let scale = (screen.width() / 1280.0).min(screen.height() / 720.0);
    if !(scale.is_finite() && scale > 0.0) {
        return;
    }
    let origin = screen.center() - vec2(640., 360.) * scale;
    let point = |x: i32, y: i32| pos2(origin.x + x as f32 * scale, origin.y + y as f32 * scale);
    let color = |rgba: u32| {
        let [r, g, b, a] = rgba.to_be_bytes();
        Color32::from_rgba_unmultiplied(r, g, b, a)
    };
    let paint = ctx.layer_painter(LayerId::new(Order::Foreground, "scmod-script".into()));
    for command in commands.iter() {
        match *command {
            Draw::Image {
                ref name,
                x,
                y,
                w,
                h,
                columns,
                rows,
                frame,
            } => {
                if let Some((texture, uv)) = pictures::texture(ctx, name, columns, rows, frame) {
                    paint.image(
                        texture,
                        Rect::from_min_max(point(x, y), point(x + w, y + h)),
                        uv,
                        Color32::WHITE,
                    );
                }
            }
            Draw::Rect { x, y, w, h, rgba } => {
                paint.rect_filled(
                    Rect::from_min_max(point(x, y), point(x + w, y + h)),
                    0.,
                    color(rgba),
                );
            }
            Draw::Line {
                x,
                y,
                x2,
                y2,
                width,
                rgba,
            } => {
                paint.line_segment(
                    [point(x, y), point(x2, y2)],
                    Stroke::new(width as f32 * scale, color(rgba)),
                );
            }
            Draw::Text {
                x,
                y,
                size,
                rgba,
                ref text,
            } => {
                paint.text(
                    point(x, y),
                    Align2::LEFT_TOP,
                    text,
                    FontId::proportional(size as f32 * scale),
                    color(rgba),
                );
            }
        }
    }
    if !PAINTED.swap(true, Ordering::Relaxed) {
        info!("SCMOD_SCRIPT painted {} commands", commands.len());
    }
}

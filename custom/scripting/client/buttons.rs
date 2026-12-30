//! Keep local presentation state separate from synchronized input. The
//! overlay's existing game-command queue submits one versioned record. Only
//! the multiplayer turn receiver, never an overlay or a local chat message,
//! can put a request in PENDING.
use crate::bw::commands;
use egui::{Context, Rect};
use parking_lot::Mutex;
use scmod_script::{
    ACTION_PREFIX, Action, POINT_PREFIX,
    render::{Button, Pointer, View},
};
use std::{borrow::Cow, cell::Cell, mem::take};

static PENDING: Mutex<Vec<Action>> = Mutex::new(Vec::new());
static POINTER: Mutex<Pointer> = Mutex::new(Pointer::new());
thread_local! {
    static LOCAL_MESSAGE: Cell<bool> = const { Cell::new(false) };
}

// ShieldBattery also processes local notifications and chat outside of
// turns. Those messages must never enter the simulation input stream.
pub(crate) fn local_message(f: impl FnOnce()) {
    LOCAL_MESSAGE.with(|local| {
        let old = local.replace(true);
        f();
        local.set(old);
    });
}

pub(crate) fn receive<'a>(data: &'a [u8], lengths: &[u32], player: u32) -> Cow<'a, [u8]> {
    if player >= 8 || LOCAL_MESSAGE.get() || !data.contains(&commands::id::CHAT) {
        return Cow::Borrowed(data);
    }
    // Reuse the engine's fixed-size text record layout. Keep ordinary
    // messages and all other commands in place. Never interpret free text.
    let mut output = Vec::new();
    let mut start = 0;
    let mut end = 0;
    for record in commands::iter_commands(data, lengths) {
        let pos = end;
        end += record.len();
        if let [commands::id::CHAT, sender, field @ ..] = record
            && (field.starts_with(ACTION_PREFIX.as_bytes())
                || field.starts_with(POINT_PREFIX.as_bytes()))
        {
            output.extend_from_slice(&data[start..pos]);
            start = end;
            if u32::from(*sender) == player
                && let Some(action) = Action::parse(player as u8 + 1, field)
            {
                let mut queue = PENDING.lock();
                if queue.iter().filter(|a| a.slot == action.slot).count() < 8 {
                    queue.push(action);
                }
            }
        }
    }
    if start == 0 {
        Cow::Borrowed(data)
    } else {
        output.extend_from_slice(&data[start..end]);
        Cow::Owned(output)
    }
}

pub(super) fn drain() -> Vec<Action> {
    take(&mut *PENDING.lock())
}

// While choosing a point, capture the next click before it becomes a
// normal map command. Resolve its position using the current frame's view.
pub(super) fn click(
    ctx: &Context,
    slot: u8,
    frame: u32,
    buttons: &[Button],
    view: View,
    available: impl Fn(Rect) -> bool,
) -> (Vec<Rect>, Option<String>) {
    let mut pointer = POINTER.lock();
    let request =
        ctx.input(|input| pointer.update(slot, frame, buttons, view, &input.events, available));
    let mut rects: Vec<_> = buttons.iter().map(|b| b.rect).collect();
    if pointer.targeting() {
        rects.push(view.screen);
        if let Some(p) = ctx.input(|i| i.pointer.hover_pos()) {
            let paint = ctx.layer_painter(egui::LayerId::new(
                egui::Order::Foreground,
                "scmod-target".into(),
            ));
            let color = if view.ground(p).is_some() {
                egui::Color32::from_rgb(103, 235, 206)
            } else {
                egui::Color32::from_rgb(255, 127, 102)
            };
            paint.circle_stroke(p, 12., egui::Stroke::new(2., color));
            paint.circle_filled(p, 2., color);
        }
    }
    (rects, request.map(|a| a.message()))
}
pub(crate) fn escape() -> bool {
    let mut pointer = POINTER.lock();
    let active = pointer.targeting();
    pointer.cancel();
    active
}
pub(crate) fn cancel_click() {
    POINTER.lock().cancel()
}

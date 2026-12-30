//! Keep local presentation state separate from synchronized input. The
//! overlay's existing game-command queue submits one versioned record. Only
//! the multiplayer turn receiver, never an overlay or a local chat message,
//! can put a request in PENDING.
use crate::bw::commands;
use egui::{Context, Event, PointerButton, Rect};
use parking_lot::Mutex;
use scmod_script::{ACTION_PREFIX, Action};
use std::{borrow::Cow, cell::Cell, mem::take};

static PENDING: Mutex<Vec<Action>> = Mutex::new(Vec::new());
static PRESSED: Mutex<Option<Action>> = Mutex::new(None);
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
            && field.starts_with(ACTION_PREFIX.as_bytes())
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

/// Only registered button rectangles capture mouse presses. The most
/// recently drawn button wins where two buttons overlap.
pub(super) fn click(
    ctx: &Context,
    slot: u8,
    frame: u32,
    buttons: &[(u16, Rect)],
) -> Option<String> {
    let mut down = PRESSED.lock();
    if down.is_some_and(|a| a.slot != slot || !buttons.iter().any(|b| b.0 == a.id)) {
        *down = None;
    }
    ctx.input(|input| {
        let mut request = None;
        for event in &input.events {
            match *event {
                Event::PointerButton {
                    pos,
                    button: PointerButton::Primary,
                    pressed,
                    ..
                } => {
                    let button = buttons
                        .iter()
                        .rev()
                        .find(|(_, rect)| rect.contains(pos))
                        .map(|b| b.0);
                    if pressed {
                        *down = button.map(|id| Action {
                            id,
                            slot,
                            issued: frame,
                        });
                    } else if let Some(action) = down.take()
                        && button == Some(action.id)
                        && request.is_none()
                    {
                        request = Some(action.message());
                    }
                }
                Event::WindowFocused(false) | Event::PointerGone => *down = None,
                _ => {}
            }
        }
        request
    })
}

pub(crate) fn cancel_click() {
    *PRESSED.lock() = None;
}

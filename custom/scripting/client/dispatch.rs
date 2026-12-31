//! Resolve each engine call independently. Removing a parent can retire
//! another unit, even if Lua never requested that second removal.
use scmod_script::{Command, Effects, Ending, Order};
use std::collections::BTreeMap;

#[derive(Debug, PartialEq)]
pub(super) enum Call<U> {
    Remove(U),
    Move(U, i16, i16),
    Order(U, Command, Option<U>),
    Kill(U, Option<U>),
}

pub(super) fn dispatch<U>(
    batch: &Effects,
    tags: &BTreeMap<u32, u32>,
    mut lookup: impl FnMut(u32) -> Option<U>,
    mut apply: impl FnMut(Call<U>),
) {
    // The tag includes the generation at snapshot time. Never derive a
    // fresh tag from a pointer after calling into the engine.
    let mut live = |id: &u32| lookup(*tags.get(id)?);
    for (id, end) in &batch.endings {
        if *end == Ending::Remove
            && let Some(u) = live(id)
        {
            apply(Call::Remove(u));
        }
    }
    for (id, &(x, y)) in &batch.moves {
        if let Some(u) = live(id) {
            apply(Call::Move(u, x, y));
        }
    }
    for (id, &cmd) in &batch.orders {
        let Some(u) = live(id) else { continue };
        let target = if let Order::Attack(v) = cmd.order {
            let Some(t) = live(&v) else { continue };
            Some(t)
        } else {
            None
        };
        apply(Call::Order(u, cmd, target));
    }
    for (id, end) in &batch.endings {
        let Ending::Kill(by) = end else { continue };
        let Some(u) = live(id) else { continue };
        // A lost attacker must not turn a credited kill into an
        // unconditional kill, or grant credit to a replacement unit.
        let source = if let Some(v) = by {
            let Some(t) = live(v) else { continue };
            Some(t)
        } else {
            None
        };
        apply(Call::Kill(u, source));
    }
}

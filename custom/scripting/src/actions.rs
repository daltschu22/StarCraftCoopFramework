//! Accept player intentions only at the simulation boundary. The renderer
//! never calls Lua or changes game state. Rehearsal uses the same checks.
use super::{Draw, Effects, coord, number, slot};
use mlua::{Error, Result, Scope, Table, Value};
use serde::{Deserialize, Serialize};
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
};

const MAX_BUTTONS: usize = 32;
const MAX_AGE: u32 = 240;
pub const ACTION_PREFIX: &str = "SCMOD-ACTION/1 ";
pub const POINT_PREFIX: &str = "SCMOD-ACTION/2 ";

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Action {
    pub id: u16,
    pub slot: u8,
    pub issued: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point: Option<[u16; 2]>,
}

impl Action {
    pub fn message(self) -> String {
        match self.point {
            Some([x, y]) => format!("{POINT_PREFIX}{} {} {x} {y}", self.id, self.issued),
            None => format!("{ACTION_PREFIX}{} {}", self.id, self.issued),
        }
    }

    /// The command owner comes from the synchronized turn, never from
    /// text supplied by a player. Only the canonical spelling is accepted.
    pub fn parse(slot: u8, field: &[u8]) -> Option<Self> {
        if !(1..=8).contains(&slot) || field.len() != 80 {
            return None;
        }
        let end = field.iter().position(|b| *b == 0)?;
        if field[end..].iter().any(|b| *b != 0) {
            return None;
        }
        let text = std::str::from_utf8(&field[..end]).ok()?;
        let (id, issued, point) = if let Some(s) = text.strip_prefix(POINT_PREFIX) {
            let mut parts = s.split(' ');
            let (id, issued) = (parts.next()?, parts.next()?);
            let x: u16 = parts.next()?.parse().ok()?;
            let y: u16 = parts.next()?.parse().ok()?;
            if x >= 16384 || y >= 16384 || parts.next().is_some() {
                return None;
            }
            (id, issued, Some([x, y]))
        } else {
            let (id, issued) = text.strip_prefix(ACTION_PREFIX)?.split_once(' ')?;
            (id, issued, None)
        };
        let action = Self {
            slot,
            id: id.parse().ok()?,
            issued: issued.parse().ok()?,
            point,
        };
        (action.id != 0 && action.message() == text).then_some(action)
    }
}

#[derive(Default)]
pub(super) struct Controls {
    // Only buttons in the last committed frame may receive an action.
    open: BTreeMap<u16, (Option<u8>, u32, bool)>,
    last: [Option<u32>; 8],
}

impl Controls {
    pub fn publish(&mut self, frame: u32, overlay: &[Draw]) {
        let mut next = BTreeMap::new();
        for draw in overlay {
            if let Draw::Button {
                id, owner, target, ..
            } = draw
            {
                let since = self
                    .open
                    .get(id)
                    .filter(|(old, _, mode)| old == owner && mode == target)
                    .map_or(frame, |(_, start, _)| *start);
                next.insert(*id, (*owner, since, *target));
            }
        }
        self.open = next;
    }

    pub fn accept(
        &mut self,
        frame: u32,
        incoming: &[Action],
        info: &super::Context,
    ) -> Vec<Action> {
        let mut by_slot = [None; 8];
        for a in incoming {
            if !(1..=8).contains(&a.slot) || a.issued >= frame || frame - a.issued > MAX_AGE {
                continue;
            }
            let Some((owner, since, target)) = self.open.get(&a.id) else {
                continue;
            };
            let index = usize::from(a.slot - 1);
            if a.issued < *since
                || *target != a.point.is_some()
                || a.point.is_some_and(|[x, y]| {
                    x >= info.width || y >= info.height || !info.humans.contains(&a.slot)
                })
                || owner.is_some_and(|p| p != a.slot)
                || by_slot[index].is_some()
                || self.last[index].is_some_and(|last| a.issued <= last)
            {
                continue;
            }
            by_slot[index] = Some(*a);
            self.last[index] = Some(a.issued);
        }
        by_slot.into_iter().flatten().collect()
    }
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    ui: &Table,
    actions: &'s [Action],
    effects: &'s RefCell<Effects>,
    targeting: bool,
) -> Result<()> {
    let scans = Cell::new(0);
    game.set(
        "actions",
        scope.create_function(move |lua, ()| {
            if scans.get() >= 32 {
                return Err(Error::runtime("Action scan limit reached"));
            }
            scans.set(scans.get() + 1);
            let list = lua.create_table_with_capacity(actions.len(), 0)?;
            for a in actions {
                let row = lua.create_table_with_capacity(0, 3)?;
                row.raw_set("id", a.id)?;
                row.raw_set("slot", a.slot)?;
                row.raw_set("issued", a.issued)?;
                if let Some([x, y]) = a.point {
                    row.raw_set("x", x)?;
                    row.raw_set("y", y)?;
                }
                list.raw_push(row)?;
            }
            Ok(list)
        })?,
    )?;
    let buttons = std::rc::Rc::new(RefCell::new(std::collections::BTreeSet::new()));
    for (key, target) in [("button", false), ("target_button", true)] {
        if target && !targeting {
            continue;
        }
        let buttons = buttons.clone();
        ui.set(
            key,
            scope.create_function(
                move |_,
                      (id, label, x, y, w, h, owner): (
                    Value,
                    Value,
                    Value,
                    Value,
                    Value,
                    Value,
                    Value,
                )| {
                    let id = number(id, 1, 65535, "button ID")? as u16;
                    let mut ids = buttons.borrow_mut();
                    if ids.len() >= MAX_BUTTONS || !ids.insert(id) {
                        return Err(Error::runtime("Use at most 32 unique button IDs per frame"));
                    }
                    let Value::String(label) = label else {
                        return Err(Error::runtime("Expected button label"));
                    };
                    if label.as_bytes().len() > 128 || label.to_str()?.chars().any(char::is_control)
                    {
                        return Err(Error::runtime(
                            "Use one line up to 128 UTF-8 bytes for a button",
                        ));
                    }
                    let only = effects.borrow().owner;
                    let owner = if owner.is_nil() {
                        only
                    } else {
                        Some(slot(owner)?)
                    };
                    if only.is_some() && only != owner {
                        return Err(Error::runtime("Button owner conflicts with ui.only"));
                    }
                    let x = coord(x)?;
                    let y = coord(y)?;
                    let w = number(w, 1, 1280, "button width")? as i32;
                    let h = number(h, 1, 720, "button height")? as i32;
                    if x < 0 || y < 0 || x + w > 1280 || y + h > 720 {
                        return Err(Error::runtime("Keep buttons inside the 1280 by 720 canvas"));
                    }
                    effects.borrow_mut().draw(Draw::Button {
                        id,
                        target,
                        label: label.to_str()?.to_owned(),
                        x,
                        y,
                        w,
                        h,
                        owner,
                    })
                },
            )?,
        )?;
    }
    Ok(())
}

//! Read a fixed mission snapshot. Only a successful tick can change the
//! proposed next snapshot. The host launcher decides whether to store it.
use crate::Script;
use crate::values::{Scalar, Values, key};
use mlua::{Error, Result, Scope, Table, Value};
use std::cell::RefCell;
use std::collections::BTreeMap;

#[derive(Default)]
pub(super) struct Edits {
    count: usize,
    checkpoint: bool,
    staged: BTreeMap<String, Scalar>,
}

pub(super) struct Campaign {
    initial: Values,
    pub(super) resumed: bool,
    last_checkpoint: Option<u32>,
    proposal: Values,
}

impl Script {
    pub fn start_values(&mut self, values: Values) -> Result<()> {
        self.start_snapshot(values, false)
    }

    pub fn start_snapshot(&mut self, values: Values, resumed: bool) -> Result<()> {
        if !self.needs("save")
            || !(1..=2).contains(&self.info.humans.len())
            || self.last.is_some()
            || self.campaign.is_some()
            || self.failed
        {
            return Err(Error::runtime(
                "Saved values need a campaign with the save capability",
            ));
        }
        self.campaign = Some(Campaign {
            initial: values.clone(),
            proposal: values,
            resumed,
            last_checkpoint: None,
        });
        Ok(())
    }

    pub fn proposal(&self) -> Option<&Values> {
        if self.failed || self.last.is_none() {
            return None;
        }
        Some(&self.campaign.as_ref()?.proposal)
    }
}

fn name(v: Value) -> Result<String> {
    if let Value::String(s) = v
        && s.as_bytes().len() <= 32
        && key(&s.to_str()?)
    {
        return Ok(s.to_str()?.to_owned());
    }
    Err(Error::runtime(
        "Expected a saved key of 1 to 32 ASCII letters, digits or underscores starting with a letter",
    ))
}

impl Campaign {
    pub(super) fn commit(&mut self, edits: Edits, frame: u32) -> Result<bool> {
        self.proposal.merge(edits.staged).map_err(Error::runtime)?;
        if edits.checkpoint {
            self.last_checkpoint = Some(frame);
        }
        Ok(edits.checkpoint)
    }

    pub(super) fn bind<'s, 'e: 's>(
        &'s self,
        scope: &'s Scope<'s, 'e>,
        game: &Table,
        changes: &'s RefCell<Edits>,
        frame: u32,
    ) -> Result<()> {
        // Only schedule a snapshot. No I/O or peer-dependent feedback in Lua.
        game.set(
            "checkpoint",
            scope.create_function(move |_, ()| {
                let mut edits = changes.borrow_mut();
                if edits.checkpoint
                    || self
                        .last_checkpoint
                        .is_some_and(|last| frame.saturating_sub(last) < 720)
                {
                    return Ok(false);
                }
                edits.checkpoint = true;
                Ok(true)
            })?,
        )?;
        game.set(
            "saved",
            scope.create_function(move |lua, k: Value| {
                Ok(match self.initial.get(&name(k)?) {
                    None => Value::Nil,
                    Some(Scalar::Flag(v)) => Value::Boolean(*v),
                    Some(Scalar::Integer(v)) => Value::Integer(*v),
                    Some(Scalar::Text(v)) => Value::String(lua.create_string(v)?),
                })
            })?,
        )?;
        game.set(
            "save",
            scope.create_function(move |_, (k, v): (Value, Value)| {
                let mut changes = changes.borrow_mut();
                changes.count += 1;
                if changes.count > 64 {
                    return Err(Error::runtime("Use at most 64 save calls per frame"));
                }
                let key = name(k)?;
                let value = match v {
                    Value::Integer(n) => Scalar::Integer(n),
                    Value::Boolean(flag) => Scalar::Flag(flag),
                    Value::String(s) if s.as_bytes().len() <= 512 => {
                        Scalar::Text(s.to_str()?.to_owned())
                    }
                    _ => {
                        return Err(Error::runtime(
                            "Save a boolean, integer or up to 512 bytes of text",
                        ));
                    }
                };
                if !value.valid() {
                    return Err(Error::runtime(
                        "Use a safe integer or single-line UTF-8 text",
                    ));
                }
                changes.staged.insert(key, value);
                Ok(())
            })?,
        )
    }
}

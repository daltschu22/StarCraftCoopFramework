//! The optional script client and offline author tool share this runtime.
//! A script receives only frame-scoped functions and returns no engine pointers.
// A protected Lua callback error unwinds through Rust frames on MSVC.
// With panic=abort even a rejected argument can terminate the game.
#[cfg(all(target_os = "windows", target_env = "msvc", panic = "abort"))]
compile_error!("The Windows Lua runtime requires panic=unwind. Use the script build profile.");

use mlua::{
    Error, Function, HookTriggers, Lua, LuaOptions, Result, StdLib, Value, VmState,
    chunk::ChunkMode,
};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::{
    Arc,
    atomic::{AtomicU32, Ordering},
};

mod cards;
pub use cards::{Card, Cards, stock_vulture, vulture_slot};
mod actions;
mod animations;
pub use animations::{Animations, ISCRIPT, ISCRIPT_SD, Pose};
mod context;
mod damage;
pub use damage::DamageRules;
mod drawing;
pub mod render;
pub use context::{Context, Location, Variant};
pub use drawing::{Align, Anchor, Mark, Point};
mod helpers;
mod program;
mod saving;
pub mod values;
pub use actions::{ACTION_PREFIX, Action, POINT_PREFIX};
pub use program::{
    CAPABILITIES, DATA_PREFIX, MAX_FILE, MAX_PROGRAM, asset_name, clean_line, diagnostic,
};
mod events;
mod images;
pub use images::{IMAGE_PREFIX, Images, MAX_IMAGE_BYTES, MAX_IMAGES, Pixels, image_name};
mod mixer;
mod orders;
mod routing;
pub use mixer::{MIX_RATE, Mixer};
mod sound;
pub use sound::{Clip, Cue, MAX_SOUND_BYTES, SOUND_PREFIX, Sounds};
#[cfg(feature = "engine")]
#[path = "../../engine/units/runtime/mod.rs"]
pub mod dat_runtime;
mod units;
pub use events::{Hit, HitOverflow, Inputs, MAX_HITS};
pub use orders::{Battlefield, Command, Ending, Order, Spawn, creatable};
pub use units::{Handles, UnitEdit, UnitState, Units};

pub const ENTRY: &str = "scmod/script.json";
pub const MAX_SOURCE: usize = 64 * 1024;
const MAX_DOCUMENT: usize = 2 * 1024 * 1024;
const MEMORY: usize = 2 * 1024 * 1024;
const HOOK_INTERVAL: u32 = 500;
const BUDGET: u32 = 100;
const MAX_WRITES: usize = 64;
const MAX_DRAWS: usize = 128;

/// Counts hook intervals, not wall time. These measurements stay outside
/// Lua so that profiling cannot affect decisions in a synchronized game.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Instructions {
    pub limit: u32,
    pub interval: u32,
    pub load: u32,
    pub peak: u32,
    pub peak_frame: Option<u32>,
}

fn measured(budget: &AtomicU32) -> u32 {
    BUDGET.saturating_sub(budget.load(Ordering::Relaxed)) * HOOK_INTERVAL
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Document {
    pub api: u32,
    pub source: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requires: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sources: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub data: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sounds: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variants: Vec<Variant>,
    #[serde(default, skip_serializing_if = "Cards::is_empty")]
    pub commands: Cards,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum Counter {
    Minerals(u8),
    Gas(u8),
    Deaths(u8, u16),
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub enum Draw {
    Only(Option<u8>),
    Anchor(Anchor),
    TextBox {
        x: i32,
        y: i32,
        w: i32,
        size: i32,
        rgba: u32,
        text: String,
        align: Align,
    },
    World {
        p: Point,
        mark: Mark,
        fog: bool,
    },
    Button {
        id: u16,
        target: bool,
        label: String,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        owner: Option<u8>,
    },
    Image {
        name: String,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        columns: u32,
        rows: u32,
        frame: u32,
        rgba: u32,
    },
    Rect {
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        rgba: u32,
    },
    Line {
        x: i32,
        y: i32,
        x2: i32,
        y2: i32,
        width: i32,
        rgba: u32,
    },
    Text {
        x: i32,
        y: i32,
        size: i32,
        rgba: u32,
        text: String,
    },
}

#[derive(Default, Debug, PartialEq)]
pub struct Effects {
    #[cfg(feature = "engine")]
    pub dat_setup: Vec<dat_runtime::mission::Action>,
    pub switches: BTreeMap<u8, bool>,
    pub cues: Vec<Cue>,
    damage: DamageRules,
    pub orders: BTreeMap<u32, Command>,
    pub moves: BTreeMap<u32, (i16, i16)>,
    pub spawns: Vec<Spawn>,
    pub endings: BTreeMap<u32, Ending>,
    expanded: bool,
    text_bytes: usize,
    owner: Option<u8>,
    pub notes: Vec<String>,
    pub accepted: Vec<Action>,
    pub checkpoint: bool,
    pub writes: BTreeMap<Counter, u32>,
    pub unit_writes: BTreeMap<u32, UnitEdit>,
    pub overlay: Vec<Draw>,
}

fn number(value: Value, lo: i64, hi: i64, field: &str) -> Result<i64> {
    match value {
        Value::Integer(n) if (lo..=hi).contains(&n) => Ok(n),
        _ => Err(Error::runtime(format!(
            "Expected integer {field} in {lo}..{hi}"
        ))),
    }
}

fn slot(v: Value) -> Result<u8> {
    Ok(number(v, 1, 8, "slot")? as u8)
}

fn coord(v: Value) -> Result<i32> {
    Ok(number(v, -4096, 4096, "position")? as i32)
}

fn color(v: Value) -> Result<u32> {
    Ok(number(v, 0, u32::MAX.into(), "RGBA")? as u32)
}

impl Effects {
    fn write(&mut self, key: Counter, value: Value) -> Result<()> {
        let value = number(value, 0, u32::MAX.into(), "counter")? as u32;
        self.writes.insert(key, value);
        if self.writes.len() > MAX_WRITES {
            return Err(Error::runtime("Too many counter changes in one frame"));
        }
        Ok(())
    }

    fn draw(&mut self, cmd: Draw) -> Result<()> {
        if self.overlay.len() >= if self.expanded { 512 } else { MAX_DRAWS } {
            return Err(Error::runtime("Too many draw commands in one frame"));
        }
        self.text_bytes += match &cmd {
            Draw::Text { text, .. }
            | Draw::TextBox { text, .. }
            | Draw::World {
                mark: Mark::Text { text, .. },
                ..
            } => text.len(),
            Draw::Button { label, .. } => label.len(),
            _ => 0,
        };
        if self.text_bytes > 65536 {
            return Err(Error::runtime("Too much overlay text in one frame"));
        }
        self.overlay.push(cmd);
        Ok(())
    }
}

pub struct Script {
    #[cfg(feature = "engine")]
    extended: Option<dat_runtime::Runtime>,
    campaign: Option<saving::Campaign>,
    pub sounds: Sounds,
    pub commands: Cards,
    pub animations: Option<Animations>,
    damage: DamageRules,
    info: Context,
    variants: Vec<Variant>,
    requires: Vec<String>,
    data: mlua::Table,
    work: helpers::Work,
    logs: std::cell::Cell<usize>,
    lua: Lua,
    tick: Function,
    budget: Arc<AtomicU32>,
    instructions: Instructions,
    last: Option<u32>,
    failed: bool,
    sizes: images::Sizes,
    controls: actions::Controls,
}

impl Script {
    pub fn instructions(&self) -> Instructions {
        self.instructions
    }

    pub fn load(bytes: &[u8]) -> Result<Self> {
        Ok(Self::load_with_assets(bytes, |_| None::<&[u8]>)?.0)
    }

    pub fn load_with_assets<B: AsRef<[u8]>>(
        bytes: &[u8],
        mut lookup: impl FnMut(&str) -> Option<B>,
    ) -> Result<(Self, Images)> {
        if bytes.len() > MAX_DOCUMENT {
            return Err(Error::runtime("Script document exceeds 2 MiB"));
        }
        let doc: Document = serde_json::from_slice(bytes).map_err(Error::external)?;
        doc.validate(bytes.len())?;
        #[cfg(feature = "engine")]
        let extended = if doc.needs("engine-dat") {
            Some(dat_runtime::Runtime::load(&mut lookup)?)
        } else {
            None
        };
        let animations = if doc.needs("animations") {
            let hd = lookup(ISCRIPT);
            let sd = lookup(ISCRIPT_SD);
            if let Some(sd) = sd
                && hd.as_ref().map(|b| b.as_ref()) != Some(sd.as_ref())
            {
                return Err(Error::runtime(
                    "Use matching scripts/iscript.bin and sd/scripts/iscript.bin",
                ));
            }
            hd.as_ref()
                .map(|b| Animations::parse_pack(b.as_ref()))
                .transpose()?
        } else {
            None
        };
        if !doc.needs("sound") && !doc.sounds.is_empty() {
            return Err(Error::runtime("Enable sound to declare audio files"));
        }
        let modules = doc.needs("modules");
        let basic = doc.needs("helpers");
        let sounds = sound::load(doc.sounds, &mut lookup)?;
        let data = program::data(doc.data, &mut lookup)?;
        let images = images::load(doc.images, lookup)?;
        let sizes = images.iter().map(|(k, v)| (k.clone(), v.size)).collect();
        let lua = Lua::new_with(StdLib::NONE, LuaOptions::default())?;
        lua.set_memory_limit(if modules { 8 * 1024 * 1024 } else { MEMORY })?;
        let data = program::tables(&lua, data)?;
        let env = lua.create_table()?;
        let work = helpers::Work::new();
        if basic {
            helpers::install(&lua, &env, &work)?
        }
        if modules {
            program::modules(&lua, &env, doc.sources)?
        }
        let budget = Arc::new(AtomicU32::new(BUDGET));
        let remaining = budget.clone();
        lua.set_hook(
            HookTriggers::new().every_nth_instruction(HOOK_INTERVAL),
            move |_, _| {
                if remaining.fetch_sub(1, Ordering::Relaxed) <= 1 {
                    return Err(Error::runtime(format!(
                        "Script instruction limit reached ({} instructions)",
                        BUDGET * HOOK_INTERVAL
                    )));
                }
                Ok(VmState::Continue)
            },
        )?;
        // No fallback to globals. In particular no loader, pcall, filesystem,
        // debug library, unordered iteration, random source or clock.
        let tick: Function = lua
            .load(doc.source)
            .set_name("scenario.lua")
            .set_mode(ChunkMode::Text)
            .set_environment(env)
            .eval()?;
        Ok((
            Self {
                #[cfg(feature = "engine")]
                extended,
                campaign: None,
                damage: DamageRules::default(),
                animations,
                info: Context::default(),
                commands: doc.commands,
                variants: doc.variants,
                requires: doc.requires,
                logs: std::cell::Cell::new(0),
                data,
                sounds,
                work,
                sizes,
                controls: actions::Controls::default(),
                lua,
                tick,
                instructions: Instructions {
                    limit: BUDGET * HOOK_INTERVAL,
                    interval: HOOK_INTERVAL,
                    load: measured(&budget),
                    peak: 0,
                    peak_frame: None,
                },
                budget,
                last: None,
                failed: false,
            },
            images,
        ))
    }

    /// Stage a whole frame. The caller commits only a successful batch.
    /// A failed callback may have changed Lua locals, so never resume it.
    pub fn step(&mut self, frame: u32, read: impl FnMut(Counter) -> u32) -> Result<Effects> {
        self.step_with_units(frame, read, &Units::new())
    }

    pub fn step_with_units(
        &mut self,
        frame: u32,
        read: impl FnMut(Counter) -> u32,
        units: &Units,
    ) -> Result<Effects> {
        self.step_with_inputs(frame, read, Inputs::new(units))
    }

    pub fn step_with_inputs(
        &mut self,
        frame: u32,
        read: impl FnMut(Counter) -> u32,
        inputs: Inputs<'_>,
    ) -> Result<Effects> {
        self.step_on_map(frame, read, inputs, &Battlefield::default())
    }
    pub fn step_on_map(
        &mut self,
        frame: u32,
        read: impl FnMut(Counter) -> u32,
        inputs: Inputs<'_>,
        map: &Battlefield<'_>,
    ) -> Result<Effects> {
        if self.failed || self.last.is_some_and(|last| frame <= last) {
            return Err(Error::runtime(
                "Expected a healthy script and increasing frames",
            ));
        }
        self.failed = true;
        if self.needs("save") && self.campaign.is_none() {
            return Err(Error::runtime(
                "Missing campaign values. Use a compatible campaign launcher",
            ));
        }
        let changes = RefCell::new(saving::Edits::default());
        self.work.reset();
        self.budget.store(BUDGET, Ordering::Relaxed);
        let accepted = self.controls.accept(frame, inputs.actions, &self.info);
        let effects = RefCell::new(Effects {
            expanded: self.needs("hud") || self.needs("world"),
            ..Default::default()
        });
        let read = RefCell::new(read);
        #[cfg(feature = "engine")]
        if let Some(tables) = &self.extended {
            tables.start(&mut effects.borrow_mut(), self.last.is_none())?;
        }
        let get = |k| {
            effects.borrow().writes.get(&k).copied().unwrap_or_else(|| {
                #[cfg(feature = "engine")]
                if let Some(count) = self.extended.as_ref().and_then(|d| d.counter(k)) {
                    return count;
                }
                read.borrow_mut()(k)
            })
        };
        let deaths = |p: Value, u: Value| -> Result<Counter> {
            #[cfg(feature = "engine")]
            if let Some(tables) = &self.extended {
                return tables.deaths(p, u);
            }
            Ok(Counter::Deaths(slot(p)?, number(u, 0, 227, "unit")? as u16))
        };
        let callback = self.lua.scope(|scope| {
            let game = self.lua.create_table()?;
            let needs = |key: &str| self.needs(key);
            if let Some(values) = &self.campaign {
                values.bind(scope, &game, &changes, frame)?;
            }
            if needs("info") {
                game.set(
                    "info",
                    scope.create_function(|lua, ()| {
                        let info = self.info.info(lua)?;
                        info.raw_set("resumed", self.campaign.as_ref().is_some_and(|c| c.resumed))?;
                        Ok(info)
                    })?,
                )?;
            }
            program::bind(scope, &game, &self.data, &self.logs, &effects)?;
            context::bind(
                scope,
                &game,
                map,
                &effects,
                needs("switches"),
                needs("locations"),
            )?;
            units::bind(
                scope,
                &game,
                inputs.units,
                &effects,
                needs("soft-edits"),
                needs("stun-control"),
                needs("nearby"),
            )?;
            if needs("routing") {
                routing::bind(scope, &game, &self.info, map)?;
            }
            if needs("orders") || needs("selection") {
                orders::reads(scope, &game, &self.info, map, needs("selection"))?;
            }
            if needs("orders") {
                orders::bind(scope, &game, &self.info, map, inputs.units, &effects)?
            }
            if needs("appearance") {
                orders::looks(scope, &game, inputs.units, &effects)?
            }
            if needs("animations") {
                animations::bind(
                    scope,
                    &game,
                    inputs.units,
                    self.animations.as_ref(),
                    &effects,
                )?
            }
            if needs("damage") {
                damage::bind(scope, &game, inputs.units, &effects)?
            }
            events::bind(scope, &game, inputs.hits, inputs.dropped)?;
            for (name, field) in [
                ("minerals", Counter::Minerals as fn(u8) -> Counter),
                ("gas", Counter::Gas as fn(u8) -> Counter),
            ] {
                let get = &get;
                let effects = &effects;
                game.set(
                    name,
                    scope.create_function(move |_, p: Value| Ok(get(field(slot(p)?))))?,
                )?;
                game.set(
                    format!("set_{name}"),
                    scope.create_function(move |_, (p, v): (Value, Value)| {
                        effects.borrow_mut().write(field(slot(p)?), v)
                    })?,
                )?;
            }
            #[cfg(feature = "engine")]
            if let Some(tables) = &self.extended {
                tables.bind(scope, &game)?;
            }
            game.set(
                "deaths",
                scope.create_function(|_, (p, u)| Ok(get(deaths(p, u)?)))?,
            )?;
            game.set(
                "set_deaths",
                scope
                    .create_function(|_, (p, u, v)| effects.borrow_mut().write(deaths(p, u)?, v))?,
            )?;

            let ui = self.lua.create_table()?;
            if needs("sound") {
                sound::bind(scope, &game, &ui, &self.info, &self.sounds, &effects)?
            }
            if needs("hud") {
                drawing::hud(scope, &ui, &effects)?
            }
            if needs("world") {
                drawing::world(&self.lua, scope, &ui, &self.sizes, &effects)?
            }
            images::bind(scope, &ui, &self.sizes, &effects, needs("hud"))?;
            actions::bind(scope, &game, &ui, &accepted, &effects, needs("targeting"))?;
            ui.set(
                "rect",
                scope.create_function(|_, (x, y, w, h, c)| {
                    effects.borrow_mut().draw(Draw::Rect {
                        x: coord(x)?,
                        y: coord(y)?,
                        w: number(w, 1, 4096, "width")? as i32,
                        h: number(h, 1, 4096, "height")? as i32,
                        rgba: color(c)?,
                    })
                })?,
            )?;
            ui.set(
                "line",
                scope.create_function(|_, (x, y, x2, y2, width, c)| {
                    effects.borrow_mut().draw(Draw::Line {
                        x: coord(x)?,
                        y: coord(y)?,
                        x2: coord(x2)?,
                        y2: coord(y2)?,
                        width: number(width, 1, 32, "line width")? as i32,
                        rgba: color(c)?,
                    })
                })?,
            )?;
            ui.set(
                "text",
                scope.create_function(
                    |_, (x, y, size, c, s): (Value, Value, Value, Value, Value)| {
                        let Value::String(s) = s else {
                            return Err(Error::runtime("Expected text"));
                        };
                        if s.as_bytes().len() > 512 || s.to_str()?.chars().any(char::is_control) {
                            return Err(Error::runtime(
                                "Expected a single line up to 512 UTF-8 bytes",
                            ));
                        }
                        effects.borrow_mut().draw(Draw::Text {
                            x: coord(x)?,
                            y: coord(y)?,
                            size: number(size, 6, 96, "text size")? as i32,
                            rgba: color(c)?,
                            text: s.to_str()?.to_owned(),
                        })
                    },
                )?,
            )?;
            self.tick.call::<()>((frame, game, ui))
        });
        // Include the failing tick in the author's profile, even when
        // the hook itself interrupted a runaway loop.
        let used = measured(&self.budget);
        if self.last.is_none() || used > self.instructions.peak {
            self.instructions.peak = used;
            self.instructions.peak_frame = Some(frame);
        }
        callback?;
        let mut result = effects.into_inner();
        self.damage.commit(&result.damage, inputs.units)?;
        if let Some(values) = &mut self.campaign {
            result.checkpoint = values.commit(changes.into_inner(), frame)?;
        }
        #[cfg(feature = "engine")]
        if let Some(tables) = &mut self.extended {
            tables.commit(&mut result)?;
        }
        self.last = Some(frame);
        self.failed = false;
        result.accepted = accepted;
        self.controls.publish(frame, &result.overlay);
        Ok(result)
    }
}

//! An x64 Samase client for just the solo Roster experiment. The mod loader
//! owns all arrays. No writes to unit fields or counters, no saved game pointers.
#![deny(unsafe_op_in_unsafe_fn)]

use bw_dat::{DatTable, order, structs as bw};
use samase_plugin::{ExtendedArray, PluginApi};
use std::ffi::c_void;
use std::fs::File;
use std::io::Write;
use std::ptr::null_mut;
use std::sync::{Mutex, OnceLock};

#[cfg(test)]
mod harness;
mod verify;
use verify::{Counts, Soldier, TYPES};

type Object = *mut c_void;
type Get = unsafe extern "C" fn() -> Object;
type Flag = unsafe extern "C" fn() -> u32;
type Finish = unsafe extern "C" fn(Object);
type Create = unsafe extern "C" fn(u32, i32, i32, u32, *const u8) -> Object;
type Issue = unsafe extern "C" fn(Object, u32, u32, u32, Object, u32);
type Result<T> = std::result::Result<T, &'static str>;

struct Api {
    game: Get,
    replay: Flag,
    multi: Flag,
    dat: unsafe extern "C" fn(*mut usize) -> Object,
    arrays: unsafe extern "C" fn(*mut *mut ExtendedArray) -> usize,
    first: Get,
    units: unsafe extern "C" fn(*mut Object, *mut usize),
    create: Create,
    pre: Finish,
    post: Finish,
    issue: Issue,
    auto: bool,
}
static API: OnceLock<Api> = OnceLock::new();
static LOG: OnceLock<Mutex<File>> = OnceLock::new();
static TRIAL: Mutex<Trial> = Mutex::new(Trial::Waiting);

fn record(line: std::fmt::Arguments<'_>) {
    if let Some(f) = LOG.get()
        && let Ok(mut f) = f.lock()
    {
        let _ = writeln!(f, "{line}");
    }
}

// These are plugin API *accessors*. They must be queried during registration.
// Only keep functions that the host documents for later use.
unsafe fn register(p: *const PluginApi) -> Result<()> {
    if p.is_null() || !p.is_aligned() || !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("unsupported host");
    }
    // SAFETY: The host supplies its versioned PluginApi at this entry point.
    // Use only the original API prefix, as in the pinned AISE client.
    unsafe {
        let version = (*p).version;
        record(format_args!("api {version}"));
        if version < 42 {
            return Err("old api");
        }
        let api = Api {
            game: ((*p).game)().ok_or("game")?,
            replay: ((*p).is_replay)().ok_or("replay flag")?,
            multi: ((*p).is_multiplayer)().ok_or("multiplayer flag")?,
            dat: ((*p).extended_dat)(0).ok_or("unit tables")?,
            arrays: (*p).extended_arrays,
            first: ((*p).first_active_unit)().ok_or("active units")?,
            units: ((*p).unit_array_len)().ok_or("unit array")?,
            create: ((*p).create_unit)().ok_or("create")?,
            pre: ((*p).finish_unit_pre)().ok_or("finish pre")?,
            post: ((*p).finish_unit_post)().ok_or("finish post")?,
            issue: ((*p).issue_order)().ok_or("issue order")?,
            auto: std::env::var_os("SCMOD_ROSTER_AUTOPLAY").as_deref() == Some("1".as_ref()),
        };
        API.set(api).map_err(|_| "already initialized")?;
        if ((*p).hook_step_objects)(step, 1) == 0 {
            return Err("step");
        }
    }
    record(format_args!("registered"));
    Ok(())
}

/// # Safety
/// Only a matching x64 Samase host may call this with a live PluginApi.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn samase_plugin_init(p: *const PluginApi) {
    let Some(path) = std::env::var_os("SCMOD_ROSTER_REPORT") else {
        return;
    };
    let Ok(file) = File::create_new(path) else {
        return;
    };
    if LOG.set(Mutex::new(file)).is_err() {
        return;
    }
    if let Err(reason) = unsafe { register(p) } {
        record(format_args!("error {reason}"));
    }
}

enum Trial {
    Waiting,
    Playing { last: u32 },
    Finished,
}

impl Api {
    // SAFETY: This handler runs only inside the documented simulation
    // callback. Creation and commands use host functions, never field writes.
    unsafe fn run(&self, phase: &mut Trial) -> Result<()> {
        if unsafe { (self.multi)() != 0 || (self.replay)() != 0 } {
            return Err("solo only");
        }
        let game = unsafe { (self.game)() }.cast::<bw::Game>();
        if game.is_null() || !game.is_aligned() {
            return Err("no game");
        }
        let frame = unsafe { (*game).frame_count };
        if let Trial::Waiting = phase {
            if frame > 4 || !right_map(unsafe { &*game }) {
                return Err("expected fresh Roster mission");
            }
            if frame < 2 {
                return Ok(());
            }
            unsafe {
                self.check_rows()?;
            }
            let pool = unsafe { Population::read(self)? };
            let initial = unsafe { self.counts()? };
            record(format_args!("initial {initial:?}"));
            if !verify::counts_ok(initial, 0)
                || !verify::soldier_ok(unsafe { pool.soldier(self, 0)? }, 0)
                || unsafe { pool.find(self, 5, 109)? }.is_none()
            {
                return Err("unexpected initial units");
            }
            for (i, &(kind, _, _)) in TYPES.iter().enumerate().skip(1) {
                let id = kind as u16;
                let (x, y) = verify::START[i];
                record(format_args!("create frame={frame} id={id}"));
                // A null skin selects the standard appearance.
                let p = unsafe {
                    (self.create)(u32::from(id), x.into(), y.into(), 0, std::ptr::null())
                };
                if !pool.contains(p.cast()) {
                    return Err("create failed");
                }
                if unsafe { (*p.cast::<bw::Unit>()).unit_id } != id {
                    return Err("wrong native type");
                }
                unsafe {
                    (self.pre)(p);
                    (self.post)(p);
                }
                let counts = unsafe { self.counts()? };
                record(format_args!(
                    "finished frame={frame} id={id} counts={counts:?}"
                ));
                if !verify::counts_ok(counts, i) {
                    return Err("native count mismatch");
                }
                for (index, &(kind, _, _)) in TYPES[..=i].iter().enumerate() {
                    let actual = unsafe { pool.soldier(self, kind as u16)? };
                    record(format_args!(
                        "active id={} hp256={} x={} y={}",
                        actual.id, actual.hp256, actual.x, actual.y
                    ));
                    if !verify::soldier_ok(actual, index) {
                        return Err("active unit mismatch");
                    }
                }
            }
            record(format_args!("coexist frame={frame} ids=0,261,262"));
            *phase = Trial::Playing { last: frame };
            return Ok(());
        }
        let Trial::Playing { last } = phase else {
            return Ok(());
        };
        if frame <= *last {
            return Err("nonmonotone frames");
        }
        *last = frame;
        if frame > 1200 {
            *phase = Trial::Finished;
            return Ok(());
        }
        if !frame.is_multiple_of(24) {
            return Ok(());
        }
        let pool = unsafe { Population::read(self)? };
        let depot = unsafe { pool.find(self, 5, 109)? };
        let health = depot.map_or(0, |p| unsafe { (*p).flingy.hitpoints });
        let counts = unsafe { self.counts()? };
        record(format_args!(
            "sample frame={frame} targetHp256={health} counts={counts:?}"
        ));
        for (i, &(kind, _, _)) in TYPES.iter().enumerate().skip(1) {
            let id = kind as u16;
            let Some(unit) = (unsafe { pool.find(self, 0, id)? }) else {
                continue;
            };
            let pos = unsafe { (*unit).flingy.position };
            let current = unsafe { (*unit).order };
            record(format_args!(
                "unit frame={frame} id={id} x={} y={} order={current}",
                pos.x, pos.y
            ));
            if self.auto {
                if frame == 24 {
                    let y = if i == 1 { 992 } else { 1088 };
                    unsafe {
                        (self.issue)(unit.cast(), order::MOVE.0.into(), 1392, y, null_mut(), 228)
                    };
                } else if frame == 168
                    && let Some(target) = depot
                {
                    unsafe {
                        (self.issue)(
                            unit.cast(),
                            order::ATTACK_UNIT.0.into(),
                            1616,
                            1024,
                            target.cast(),
                            228,
                        )
                    };
                }
            }
        }
        Ok(())
    }
}

unsafe extern "C" fn step() {
    let Some(api) = API.get() else { return };
    let Ok(mut trial) = TRIAL.try_lock() else {
        return;
    };
    if matches!(*trial, Trial::Finished) {
        return;
    }
    // SAFETY: Samase's after-step callback runs on the simulation thread.
    if let Err(reason) = unsafe { api.run(&mut trial) } {
        record(format_args!("error {reason}"));
        *trial = Trial::Finished;
    }
}

fn right_map(g: &bw::Game) -> bool {
    if (g.map_width_tiles, g.map_height_tiles) != (64, 64) {
        return false;
    }
    let markers = [
        (1024, 1024),
        (1088, 1040),
        (1184, 1040),
        (1088, 960),
        (1184, 960),
        (1616, 1024),
    ];
    markers.iter().enumerate().all(|(i, &(x, y))| {
        let r = g.locations[i].area;
        (r.left, r.top, r.right, r.bottom) == (x - 16, y - 16, x + 16, y + 16)
    })
}

impl Api {
    /// SAFETY: The host's DatTable array and populated fields remain readable
    /// on the game thread. Never use a short or unrecognized unit table.
    unsafe fn check_rows(&self) -> Result<()> {
        let mut len = 0;
        let ptr = unsafe { (self.dat)(&mut len) }.cast::<DatTable>();
        if !(54..=512).contains(&len) || ptr.is_null() || !ptr.is_aligned() {
            return Err("unit table header");
        }
        let fields = unsafe { std::slice::from_raw_parts(ptr, len) };
        record(format_args!(
            "table fields={len} rows={}",
            fields[0].entries
        ));
        let value = |field: usize, id: usize| -> Result<u32> {
            let t = &fields[field];
            if t.entries != 263 || t.data.is_null() || id >= t.entries as usize {
                return Err("expected 263 native rows");
            }
            let size = t.entry_size as usize;
            if !matches!(size, 1 | 2 | 4) {
                return Err("unsupported column width");
            }
            let mut bytes = [0; 4];
            // SAFETY: bounded row of a scalar field of the documented width.
            unsafe {
                std::ptr::copy_nonoverlapping(
                    t.data.cast::<u8>().add(id * size),
                    bytes.as_mut_ptr(),
                    size,
                );
            }
            Ok(u32::from_le_bytes(bytes))
        };
        for &(id, hp, armor) in &TYPES {
            if value(8, id)? != hp * 256 || value(27, id)? != armor {
                return Err("hp or armor mismatch");
            }
            for field in [
                0, 1, 2, 6, 7, 12, 13, 14, 15, 16, 17, 19, 22, 26, 40, 41, 42,
            ] {
                if value(field, id)? != value(field, 0)? {
                    return Err("template mismatch");
                }
            }
            record(format_args!("type id={id} hp={hp} armor={armor}"));
        }
        Ok(())
    }

    // Index 7 is total units and index 8 completed, with 12 u32 values
    // per unit. Check all 5 shared stat array lengths before creating.
    unsafe fn counts(&self) -> Result<Counts> {
        let mut data = null_mut();
        let len = unsafe { (self.arrays)(&mut data) };
        if !(11..=256).contains(&len) || data.is_null() || !data.is_aligned() {
            return Err("extended counters unavailable");
        }
        let arrays = unsafe { std::slice::from_raw_parts(data, len) };
        for (i, a) in arrays[6..11].iter().enumerate() {
            let bytes = (a.end as usize)
                .checked_sub(a.pointer as usize)
                .ok_or("counter bounds")?;
            if a.pointer.is_null() || bytes < 263 * 12 * if i == 0 { 1 } else { 4 } {
                return Err("short counter array");
            }
        }
        let get = |array: usize, id: usize| {
            // SAFETY: constant IDs through 262, player 0. Sizes checked above.
            unsafe {
                arrays[array]
                    .pointer
                    .cast::<u32>()
                    .add(id * 12)
                    .read_unaligned()
            }
        };
        Ok([0, 5, 6, 261, 262].map(|id| [get(7, id), get(8, id)]))
    }
}

struct Population {
    base: *mut bw::Unit,
    count: usize,
}

impl Population {
    unsafe fn read(api: &Api) -> Result<Self> {
        let (mut base, mut count) = (null_mut(), 0);
        unsafe { (api.units)(&mut base, &mut count) };
        let base = base.cast::<bw::Unit>();
        if base.is_null() || !base.is_aligned() || !(8..=65536).contains(&count) {
            return Err("unit pool");
        }
        Ok(Self { base, count })
    }

    fn contains(&self, p: *mut bw::Unit) -> bool {
        (p as usize)
            .checked_sub(self.base as usize)
            .is_some_and(|d| {
                d.is_multiple_of(size_of::<bw::Unit>()) && d / size_of::<bw::Unit>() < self.count
            })
    }

    // SAFETY: Read live list entries only during this simulation callback.
    // Callers discard the list before the next simulation step.
    unsafe fn find(&self, api: &Api, owner: u8, id: u16) -> Result<Option<*mut bw::Unit>> {
        let mut p = unsafe { (api.first)() }.cast::<bw::Unit>();
        for _ in 0..self.count {
            if p.is_null() {
                return Ok(None);
            }
            if !self.contains(p) {
                return Err("unit list range");
            }
            let u = unsafe { &*p };
            if u.unit_id == id && u.player == owner && u.flingy.hitpoints > 0 && u.flags & 1 != 0 {
                return Ok(Some(p));
            }
            p = u.flingy.next.cast();
        }
        if p.is_null() {
            Ok(None)
        } else {
            Err("unit list cycle")
        }
    }

    unsafe fn soldier(&self, api: &Api, id: u16) -> Result<Soldier> {
        let p = unsafe { self.find(api, 0, id)? }.ok_or("missing completed soldier")?;
        let u = unsafe { &*p };
        let pos = u.flingy.position;
        Ok(Soldier {
            id: u.unit_id,
            hp256: u.flingy.hitpoints,
            x: pos.x,
            y: pos.y,
        })
    }
}

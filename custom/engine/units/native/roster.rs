//! Explicit, single-mission trial in the separate experimental x64 client.
//! Keep game references and their backing data alive for this process only.
use super::{BwScr, unit_preview::tables};
use crate::bw::{self, Bw};
use bw_dat::{DatTable, UnitId};
use scr_analysis::unit_plan::{COUNTS, Plan, UI};
use std::sync::{
    OnceLock,
    atomic::{AtomicBool, AtomicU32, Ordering},
};
use winapi::um::memoryapi::VirtualAlloc;
use winapi::um::winnt::{MEM_COMMIT, MEM_RESERVE, PAGE_READWRITE};

mod columns;
pub(super) mod display;
mod queue;
mod training;
use columns::{Definition, FIRST, MAX_ROWS, STOCK, id, start};
use tables::{WIDTHS, stock_range};

static PLAN: OnceLock<Plan> = OnceLock::new();
static IMAGE: OnceLock<usize> = OnceLock::new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
static TRAIN: AtomicBool = AtomicBool::new(false);
static BOUND: OnceLock<Live> = OnceLock::new();
static LAST_FRAME: AtomicU32 = AtomicU32::new(0);

pub(super) fn prepare(
    analysis: &mut scr_analysis::Analysis<'_>,
    ctx: scr_analysis::scarf::OperandCtx<'static>,
) {
    if std::env::var_os("SB_COOP_ROSTER").as_deref() != Some(std::ffi::OsStr::new("1")) {
        return;
    }
    if let Some(plan) = analysis.scenario_roster(&WIDTHS)
        && let Some(group) = analysis.scenario_group_wire()
    {
        let _ = display::GROUP.set(super::Value::new(ctx, group));
        info!(
            "SCMOD_ROSTER layout columns={} stats={}",
            plan.refs.len(),
            plan.stats.len()
        );
        let _ = PLAN.set(plan);
    } else {
        error!("SCMOD_ROSTER rejected layout");
    }
}
pub(super) fn remember_image(base: usize, image: *mut u8) {
    if PLAN.get().is_some_and(|p| p.base == base) && !image.is_null() {
        let _ = IMAGE.set(image as usize);
    }
}

pub(crate) fn authorize(map: &str) {
    use ring::digest::{SHA256, digest};
    if PLAN.get().is_none() {
        return;
    }
    let matches = |path: &[u8], expected: &str| {
        crate::extension::asset(path).is_some_and(|data| {
            let actual: String = digest(&SHA256, data)
                .as_ref()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            actual == expected
        })
    };
    // Only a local operator can select the digest for this process. Legacy
    // callers without the extra flag still require the original two-row file.
    const DEFAULT: &str = "d0b3528febfbcc8c09d577c8c5bdd75ec5e7f15f86cc4352020893d21883ab22";
    let pin = std::env::var("SB_COOP_ROSTER_DAT_SHA256").unwrap_or_else(|_| DEFAULT.into());
    let train = std::env::var("SB_COOP_ROSTER_TRAIN").as_deref() == Ok("1");
    let script = if train {
        "4384408818eea5c6cee9069a273bf7c51714e2304b8c10f44114519cc9892e89"
    } else {
        "3b324f7740d7f2f1444f03f65086329d9b8f8f0b4773972b542681965b92f164"
    };
    let ok = map
        .eq_ignore_ascii_case("08d80628c3972c51c08e0f802251104b5c7153ef19c2ac2a1067b8f6b40b7bbb")
        && matches(b"scmod/data/units.dat", &pin)
        && matches(
            b"scmod/data/engine.json",
            "d387a147994d06f5b83c25242977aaed1dda377444890313b399addd4086cc29",
        )
        && matches(b"scmod/script.json", script);
    info!(
        "SCMOD_ROSTER authorized={ok} image={}",
        IMAGE.get().is_some()
    );
    TRAIN.store(ok && train, Ordering::Release);
    ACTIVE.store(ok, Ordering::Release);
}

const BLOCK: usize = 65536;
const STAT_BYTES: usize = MAX_ROWS * 12 * 4;
const _: () = {
    use std::mem::offset_of;
    assert!(STAT_BYTES * 4 <= BLOCK);
    assert!(offset_of!(bw::Game, all_units_count) == COUNTS[0]);
    assert!(offset_of!(bw::Game, completed_units_count) == COUNTS[1]);
    assert!(offset_of!(bw::Game, unit_kills) == COUNTS[2]);
    assert!(offset_of!(bw::Game, deaths) == COUNTS[3]);
};
type Check<T> = Result<T, &'static str>;

fn storage(origin: usize) -> Check<usize> {
    // The same near-image, non-executable data allocation as large_maps.
    (0x4000000usize..0x70000000)
        .step_by(BLOCK)
        .find_map(|off| {
            let addr = (origin + off) & !(BLOCK - 1);
            let ptr = unsafe {
                VirtualAlloc(
                    addr as *mut _,
                    BLOCK,
                    MEM_COMMIT | MEM_RESERVE,
                    PAGE_READWRITE,
                )
            };
            (ptr as usize == addr).then_some(addr)
        })
        .ok_or("no nearby data storage")
}

struct Live {
    game: usize,
    stats: usize,
    units: Vec<Definition>,
    trial: Option<std::sync::Mutex<training::Trial>>,
}
impl Live {
    fn expected(&self) -> impl Iterator<Item = Definition> + '_ {
        std::iter::once(STOCK).chain(self.units.iter().copied())
    }
    // Check total and completed counts for every unit and its low-byte
    // alias after each individual creation. All pointers stay in the block.
    unsafe fn check_counts(&self, created: usize) -> Check<Vec<(u32, u32)>> {
        let mut observed = Vec::with_capacity(self.units.len() + 1);
        for slot in 0..=self.units.len() {
            let unit = id(slot);
            for field in 0..2 {
                let counts = (self.stats + STAT_BYTES * field) as *const u32;
                let count = unsafe { *counts.add(unit * 12) };
                let alias = if slot == 0 {
                    0
                } else {
                    unsafe { *counts.add((unit & 255) * 12) }
                };
                if count != u32::from(slot <= created) {
                    return Err("unit count mismatch");
                }
                if alias != 0 {
                    return Err("aliased stock count");
                }
                if field == 1 {
                    observed.push((count, alias));
                }
            }
        }
        Ok(observed)
    }
}

struct Binding {
    at: usize,
    old: Vec<u8>,
    new: Vec<u8>,
}
fn word(at: usize, old: u32, new: u32) -> Binding {
    Binding {
        at,
        old: old.to_le_bytes().into(),
        new: new.to_le_bytes().into(),
    }
}

// SAFETY: Called once from the simulation thread after initial placement.
// The reviewed build owns the descriptors and all the analyzer's sources.
// Stage both blocks and validate every reference before changing the image.
unsafe fn bind(plan: &Plan, game: *mut bw::Game) -> Check<Live> {
    let image = *IMAGE.get().ok_or("missing image")?;
    let source = crate::extension::asset(b"scmod/data/units.dat").ok_or("missing Dat+")?;
    let data =
        scmod_script::dat_runtime::dat::decode("units", source).map_err(|_| "invalid Dat+")?;
    let rows = data.entries;
    if !(FIRST + 1..=MAX_ROWS).contains(&rows) || data.minor != 4 || data.fields.len() != 57 {
        return Err("wrong Dat+ length");
    }
    let mut units = Vec::new();
    let train = TRAIN.load(Ordering::Acquire);
    for index in FIRST..rows {
        let read = |field| data.value(field, index).ok_or("missing roster field");
        let template = read(0x42)?;
        if read(0x43)? != template || read(0x41)? != 0 {
            return Err("unsupported UI donor");
        }
        let mut unit = Definition::new(template, read(8)?, read(27)?, read(24)?)?;
        if train {
            if template != 0 || rows > FIRST + 2 {
                return Err("expected one or two Marine variants");
            }
            unit.production = Some(columns::Production::new(
                read(40)?,
                read(41)?,
                read(42)?,
                read(46)?,
            )?);
        }
        units.push(unit);
    }
    let mut edits = Vec::new();
    let mut bases = Vec::new();
    let mut descriptors = Vec::new();
    let block = storage(plan.base)?;
    let mut used = 32usize;
    for (field, &start) in plan.starts.iter().enumerate() {
        let addr = block + used;
        let bytes = if field < 54 {
            let width = WIDTHS[field];
            let size = stock_range(field).len() * width;
            let t = unsafe { &*((plan.dat + 24 * field) as *const DatTable) };
            if t.data as usize != start
                || t.entries as usize * t.entry_size as usize != size
                || (t.entry_size as usize != width
                    && !(matches!(field, 36..=38) && t.entry_size == 2))
            {
                return Err("stock metadata");
            }
            let entries = (rows * width / t.entry_size as usize) as u32;
            // The two partial native descriptors still point at building 106.
            // bw_dat receives zero-based copies with a full logical row count.
            let first = stock_range(field).start;
            let physical = ((rows - first) * width / t.entry_size as usize) as u32;
            edits.push(word(plan.dat + 24 * field + 12, t.entries, physical));
            descriptors.push(DatTable {
                data: addr as *mut _,
                entry_size: t.entry_size,
                entries,
            });
            let col = data.fields.get(&(field as u16)).ok_or("missing field")?;
            columns::from_dat(
                field,
                unsafe { std::slice::from_raw_parts(start as *const u8, size) },
                col.width,
                &col.bytes,
                &units,
            )
            .inspect_err(|_| error!("SCMOD_ROSTER mismatch column={field}"))?
        } else {
            let (original, width) = UI[field - 54];
            let mut b = vec![0; rows * width];
            unsafe {
                std::ptr::copy_nonoverlapping(start as *const u8, b.as_mut_ptr(), original * width);
            }
            for (i, def) in units.iter().enumerate() {
                let from = def.template * width;
                b.copy_within(from..from + width, (FIRST + i) * width);
            }
            b
        };
        used = (used + bytes.len() + 32).next_multiple_of(16);
        if used > BLOCK {
            return Err("column size");
        }
        unsafe {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), addr as *mut u8, bytes.len());
        }
        bases.push(addr);
    }
    for r in &plan.refs {
        let offset = r.offset.unwrap_or((rows * WIDTHS[38]) as isize);
        let target = bases[r.field].checked_add_signed(offset).ok_or("row")?;
        edits.push(if r.absolute {
            Binding {
                at: r.at,
                old: r.original.to_le_bytes().into(),
                new: target.to_le_bytes().into(),
            }
        } else {
            let new = (r.encoded as i32 as i64) + (target as i64 - r.original as i64);
            word(
                r.at,
                r.encoded,
                i32::try_from(new).map_err(|_| "column distance")? as u32,
            )
        });
    }
    let game = game as usize;
    let stats = storage(game)?;
    for (i, offset) in COUNTS.into_iter().enumerate() {
        unsafe {
            std::ptr::copy_nonoverlapping(
                (game + offset) as *const u8,
                (stats + i * STAT_BYTES) as *mut u8,
                228 * 48,
            );
        }
    }
    for r in &plan.stats {
        let new = stats - game + r.table * STAT_BYTES + (r.old as usize - COUNTS[r.table]);
        edits.push(word(
            r.at,
            r.old,
            i32::try_from(new).map_err(|_| "stat distance")? as u32,
        ));
    }
    let trial = train.then(|| std::sync::Mutex::new(training::Trial::new()));
    let live = Live {
        game,
        stats,
        units,
        trial,
    };
    unsafe {
        live.check_counts(0)?;
    }
    edits.sort_by_key(|v| v.at);
    let mut prev = plan.base;
    for (i, e) in edits.iter().enumerate() {
        if e.at < prev {
            error!("SCMOD_ROSTER overlap index={i}");
            return Err("overlapping references");
        }
        prev = e.at + e.old.len();
        for addr in [e.at, image + (e.at - plan.base)] {
            if unsafe { std::slice::from_raw_parts(addr as *const u8, e.old.len()) } != e.old {
                error!(
                    "SCMOD_ROSTER stale index={i} alias={} field={:?}",
                    addr != e.at,
                    plan.refs.iter().find(|r| r.at == e.at).map(|r| r.field)
                );
                return Err("live data reference mismatch");
            }
        }
    }
    info!("SCMOD_ROSTER preflight edits={} bytes={used}", edits.len());
    // No opcodes or routines are supplied by the pack. The prepared entries
    // bind the existing, stock-width columns and the four unit-major arrays.
    unsafe {
        let mut patcher = crate::PATCHER.lock();
        let mut exe = patcher.patch_memory(image as *mut _, plan.base as *mut _, 0);
        for e in &edits {
            exe.replace(e.at - plan.base, &e.new);
        }
        if edits
            .iter()
            .any(|e| std::slice::from_raw_parts(e.at as *const u8, e.new.len()) != e.new)
        {
            for e in edits.iter().rev() {
                exe.replace(e.at - plan.base, &e.old);
            }
            return Err("data binding readback");
        }
        bw_dat::init_units(descriptors.leak().as_ptr(), 54);
    }
    if UnitId::entry_amount() != rows as u32
        || live.expected().enumerate().any(|(slot, def)| {
            let unit = UnitId(id(slot) as u16);
            unit.hitpoints() != def.hp as i32 * 256
                || unit.armor() != def.armor as u32
                || unit.sight_range() != def.sight
                || def.production.is_some_and(|p| p != training::price(unit))
        })
    {
        return Err("typed row readback");
    }
    info!("SCMOD_ROSTER published rows={rows}");
    Ok(live)
}

fn in_pool(pool: &bw_dat::UnitArray, p: *mut bw::Unit) -> bool {
    (p as usize)
        .checked_sub(pool.ptr() as usize)
        .is_some_and(|n| {
            let size = size_of::<bw::Unit>();
            n.is_multiple_of(size) && n / size < pool.len()
        })
}

unsafe fn observe(bw: &'static BwScr, frame: u32, live: &Live, created: usize) -> Check<()> {
    let pool = unsafe { bw.unit_array() }.ok_or("missing unit pool")?;
    let mut soldiers = vec![None; live.units.len() + 1];
    let mut depot = None;
    let mut squad = Vec::new();
    for (i, u) in unsafe { bw.active_units() }.enumerate() {
        if i >= pool.len() || !in_pool(&pool, *u) {
            return Err("invalid live list");
        }
        if u.player() == 5 && u.id().0 == 109 {
            depot = Some(u);
        }
        if u.player() != 0 {
            continue;
        }
        let kind = usize::from(u.id().0);
        if (FIRST - 256..FIRST - 256 + live.units.len()).contains(&kind) {
            return Err("truncated type");
        }
        let slot = if kind == 0 {
            0
        } else if (FIRST..FIRST + live.units.len()).contains(&kind) {
            kind - FIRST + 1
        } else {
            continue;
        };
        let pos = u.position();
        let def = if slot == 0 {
            STOCK
        } else {
            live.units[slot - 1]
        };
        if !u.is_completed()
            || slot > created
            || soldiers[slot].is_some()
            || u.hitpoints() != def.hp as i32 * 256
            || (frame <= 24 && (pos.x, pos.y) != start(slot))
        {
            return Err("unit identity, health, position or completion");
        }
        soldiers[slot] = Some(u);
        if slot != 0 {
            squad.push(u);
        }
    }
    let counts = unsafe { live.check_counts(created)? };
    if (frame <= 24 && depot.is_none()) || soldiers[..=created].iter().any(Option::is_none) {
        return Err("missing live unit");
    }
    if created == live.units.len() {
        let hp = depot.map_or(0, |d| d.hitpoints());
        let mut moved = true;
        let mut members = Vec::new();
        for (slot, def) in live.expected().enumerate() {
            let unit = soldiers[slot].ok_or("unit missing")?;
            let kind = unit.id();
            let pos = unit.position();
            let (x, y) = start(slot);
            moved &= if slot == 0 {
                (pos.x, pos.y) == (x, y)
            } else {
                pos.x > x + 128
            };
            members.push(format!(
                "{},{},{},{},{},{},{}",
                kind.0,
                def.template,
                unit.hitpoints() / 256,
                kind.armor(),
                kind.sight_range(),
                counts[slot].0,
                counts[slot].1
            ));
        }
        info!(
            "SCMOD_ROSTER squad frame={frame} members={} moved={} depotHp256={hp}",
            members.join("|"),
            u8::from(moved)
        );
        if matches!(frame, 24 | 168)
            && std::env::var_os("SB_COOP_ROSTER_ORDERS").as_deref()
                == Some(std::ffi::OsStr::new("1"))
        {
            use scmod_script::{Command, Order};
            let depot = depot.ok_or("no target")?;
            unsafe {
                bw.script_simulation(|| {
                    for u in squad {
                        if frame == 24 {
                            let y = 1024 + (u.id().0 as i16 - FIRST as i16) * 40
                                - (created as i16 - 1) * 20;
                            bw.script_order(
                                u,
                                Command {
                                    order: Order::Move,
                                    x: 1392,
                                    y,
                                },
                                None,
                            );
                        } else {
                            let pos = depot.position();
                            bw.script_order(
                                u,
                                Command {
                                    order: Order::Attack(0),
                                    x: pos.x,
                                    y: pos.y,
                                },
                                Some(depot),
                            );
                        }
                    }
                });
            }
        }
    }
    Ok(())
}

// SAFETY: This client is x64 only. All three functions are supplied by the
// pinned analyzer. Never run a finish phase on an unrecognized pool entry.
unsafe fn spawn(bw: &'static BwScr, plan: &Plan, live: &Live) -> Check<()> {
    type Create = unsafe extern "C" fn(u32, i32, i32, u32, *const u8) -> *mut bw::Unit;
    type Finish = unsafe extern "C" fn(*mut bw::Unit);
    let create: Create = unsafe { std::mem::transmute(plan.create) };
    let pre: Finish = unsafe { std::mem::transmute(plan.pre) };
    let post: Finish = unsafe { std::mem::transmute(plan.post) };
    unsafe {
        observe(bw, 2, live, 0)?;
    }
    for i in 1..=live.units.len() {
        let id = id(i);
        let pool = unsafe { bw.unit_array() }.ok_or("no pool")?;
        let (x, y) = start(i);
        info!("SCMOD_ROSTER create id={id} x={x} y={y}");
        let mut result = Err("creation failed");
        unsafe {
            bw.script_simulation(|| {
                // Supply both default skin owners for P1. The game entry
                // point expects a skin record even with classic graphics.
                let skin = [0u8; 2];
                let p = create(id as u32, x.into(), y.into(), 0, skin.as_ptr());
                if !in_pool(&pool, p) {
                    return;
                }
                info!("SCMOD_ROSTER allocated id={}", (*p).unit_id);
                if (*p).unit_id as usize != id {
                    result = Err("wrong native ID");
                    return;
                }
                pre(p);
                info!("SCMOD_ROSTER finish_pre id={id}");
                post(p);
                info!("SCMOD_ROSTER finish_post id={id}");
                result = Ok(());
            });
            result?;
            observe(bw, 2, live, i)?;
        }
    }
    Ok(())
}

unsafe fn run(bw: &'static BwScr, game: *mut bw::Game, frame: u32) -> Check<()> {
    let plan = PLAN.get().ok_or("no layout")?;
    if frame == 1 {
        let live = unsafe { bind(plan, game)? };
        BOUND.set(live).map_err(|_| "already bound")?;
        return Ok(());
    }
    let live = BOUND.get().ok_or("no binding")?;
    if game as usize != live.game {
        return Err("changed game");
    }
    if let Some(trial) = &live.trial {
        let mut trial = trial.lock().map_err(|_| "training state")?;
        return unsafe { trial.tick(bw, game, frame, live) };
    }
    if frame == 2 {
        unsafe {
            spawn(bw, plan, live)?;
        }
    } else if matches!(frame, 3 | 24 | 120 | 168 | 240 | 480 | 960) {
        unsafe {
            observe(bw, frame, live, live.units.len())?;
        }
    }
    Ok(())
}

pub(super) unsafe fn step(bw: &'static BwScr, game: *mut bw::Game, frame: u32) {
    if frame == 0 || !ACTIVE.load(Ordering::Acquire) {
        return;
    }
    if frame <= LAST_FRAME.fetch_max(frame, Ordering::AcqRel) {
        return;
    }
    if let Err(e) = unsafe { run(bw, game, frame) } {
        error!("SCMOD_ROSTER stopped frame={frame} {e}");
        ACTIVE.store(false, Ordering::Release);
    }
}

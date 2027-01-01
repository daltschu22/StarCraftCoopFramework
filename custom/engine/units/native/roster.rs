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
mod verify;
use columns::ROWS;
use tables::{WIDTHS, stock_range};
use verify::{START, Soldier, TYPES};

static PLAN: OnceLock<Plan> = OnceLock::new();
static IMAGE: OnceLock<usize> = OnceLock::new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
static BOUND: OnceLock<Live> = OnceLock::new();
static LAST_FRAME: AtomicU32 = AtomicU32::new(0);

pub(super) fn prepare(analysis: &mut scr_analysis::Analysis<'_>) {
    if std::env::var_os("SB_COOP_ROSTER").as_deref() != Some(std::ffi::OsStr::new("1")) {
        return;
    }
    if let Some(plan) = analysis.scenario_roster(&WIDTHS) {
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
    let ok =
        map.eq_ignore_ascii_case(
            "08d80628c3972c51c08e0f802251104b5c7153ef19c2ac2a1067b8f6b40b7bbb",
        ) && matches(
            b"scmod/data/units.dat",
            "d0b3528febfbcc8c09d577c8c5bdd75ec5e7f15f86cc4352020893d21883ab22",
        ) && matches(
            b"scmod/data/engine.json",
            "d387a147994d06f5b83c25242977aaed1dda377444890313b399addd4086cc29",
        ) && matches(
            b"scmod/script.json",
            "3b324f7740d7f2f1444f03f65086329d9b8f8f0b4773972b542681965b92f164",
        );
    info!(
        "SCMOD_ROSTER authorized={ok} image={}",
        IMAGE.get().is_some()
    );
    ACTIVE.store(ok, Ordering::Release);
}

const BLOCK: usize = 65536;
const STAT_BYTES: usize = ROWS * 12 * 4;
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
}
impl Live {
    unsafe fn counts(&self) -> verify::Counts {
        [0, 5, 6, 261, 262].map(|id: usize| {
            std::array::from_fn(|i| unsafe {
                *((self.stats + STAT_BYTES * i + id * 48) as *const u32)
            })
        })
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
    if data.entries != ROWS {
        return Err("wrong Dat+ length");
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
            let entries = (ROWS * width / t.entry_size as usize) as u32;
            // The two partial native descriptors still point at building 106.
            // bw_dat receives zero-based copies with a full logical row count.
            let first = stock_range(field).start;
            let physical = ((ROWS - first) * width / t.entry_size as usize) as u32;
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
            )
            .inspect_err(|_| error!("SCMOD_ROSTER mismatch column={field}"))?
        } else {
            let (rows, width) = UI[field - 54];
            let mut b = vec![0; ROWS * width];
            unsafe {
                std::ptr::copy_nonoverlapping(start as *const u8, b.as_mut_ptr(), rows * width);
            }
            for id in 261..ROWS {
                b.copy_within(..width, id * width);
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
        let target = bases[r.field].checked_add_signed(r.offset).ok_or("row")?;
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
    let live = Live { game, stats };
    let counts = unsafe { live.counts() };
    info!("SCMOD_ROSTER preflight counts={counts:?}");
    if !verify::counts_ok(counts, 0) {
        return Err("stock counts");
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
    if UnitId::entry_amount() != ROWS as u32
        || TYPES.iter().any(|&(id, hp, armor)| {
            let unit = UnitId(id as u16);
            unit.hitpoints() != hp as i32 * 256 || unit.armor() != armor
        })
    {
        return Err("typed row readback");
    }
    info!("SCMOD_ROSTER published rows={ROWS}");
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
    let mut soldiers = [None; 3];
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
        let id = u.id().0;
        if matches!(id, 5 | 6) {
            return Err("truncated type");
        }
        let Some(slot) = TYPES.iter().position(|v| v.0 == id as usize) else {
            continue;
        };
        let pos = u.position();
        if !u.is_completed() || soldiers[slot].is_some() {
            return Err("duplicate or unfinished unit");
        }
        soldiers[slot] = Some(Soldier {
            id,
            hp256: u.hitpoints(),
            x: pos.x,
            y: pos.y,
        });
        if slot != 0 {
            squad.push(u);
        }
    }
    let counts = unsafe { live.counts() };
    let ok = (frame > 24 || depot.is_some())
        && verify::counts_ok(counts, created)
        && soldiers.iter().enumerate().all(|(i, s)| {
            if i > created {
                s.is_none()
            } else {
                s.is_some_and(|v| {
                    if frame <= 24 {
                        verify::soldier_ok(v, i)
                    } else {
                        v.id as usize == TYPES[i].0 && v.hp256 == TYPES[i].1 as i32 * 256
                    }
                })
            }
        });
    info!(
        "SCMOD_ROSTER live frame={frame} created={created} ok={ok} counts={counts:?} active={soldiers:?}"
    );
    if !ok {
        return Err("live roster");
    }
    if created == 2 {
        let [a, b, c] = soldiers.map(Option::unwrap);
        let hp = depot.map_or(0, |d| d.hitpoints());
        let moved = b.x > START[1].0 + 128 && c.x > START[2].0 + 128 && (a.x, a.y) == START[0];
        info!(
            "SCMOD_ROSTER verified frame={frame} ids={},{},{} hp256={},{},{} completed={},{},{} aliases={},{} moved={} depotHp256={hp}",
            a.id,
            b.id,
            c.id,
            a.hp256,
            b.hp256,
            c.hp256,
            counts[0][1],
            counts[3][1],
            counts[4][1],
            counts[1][0],
            counts[2][0],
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
                            let y = if u.id().0 == 261 { 992 } else { 1088 };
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
    for (i, &(id, _, _)) in TYPES.iter().enumerate().skip(1) {
        let pool = unsafe { bw.unit_array() }.ok_or("no pool")?;
        let (x, y) = START[i];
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
    if frame == 2 {
        unsafe {
            spawn(bw, plan, live)?;
        }
    } else if matches!(frame, 3 | 24 | 120 | 168 | 240 | 480 | 960) {
        unsafe {
            observe(bw, frame, live, 2)?;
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

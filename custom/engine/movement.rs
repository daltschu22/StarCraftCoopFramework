//! Terrain routing at the client’s native order submission boundary.
//! Player coordinates enter through the synchronized command handler. No
//! camera, pointer, wall time, local visibility or Lua callbacks are read.
use super::{BwScr, bw, is_low_order_supply};
use bw_dat::{Unit, order};
use std::cell::Cell;
use std::sync::atomic::{AtomicU32, Ordering};

mod paths;

thread_local! {
    static LEFT: Cell<usize> = const { Cell::new(0) };
}

// A full selection is 12 units. Nested engine commands share the original
// budget. Reprocessing an identical synchronized turn resets it identically.
pub(in crate::bw_scr) struct Batch(usize);

pub(in crate::bw_scr) fn begin_batch(nested: bool) -> Option<Batch> {
    (!nested).then(|| Batch(LEFT.with(|b| b.replace(paths::BATCH_BUDGET))))
}

impl Drop for Batch {
    fn drop(&mut self) {
        LEFT.with(|b| b.set(self.0));
    }
}

// Logging has a separate budget and can never affect the simulation.
static LOGGED: AtomicU32 = AtomicU32::new(0);

/// Caller just appended the engine's original MOVE order on the simulation
/// thread. Only insert before a solitary order with no unit target. Keep
/// the exact original record as the final destination, including FOW data.
/// If even one extra allocation fails, the original queue survives intact.
pub(super) unsafe fn plan(
    bw: &'static BwScr,
    unit: Unit,
    queue: bw::list::LinkedList<bw::Order>,
    original: *mut bw::Order,
) {
    if !bw.is_processing_game_commands.load(Ordering::Relaxed)
        || !crate::extension::author::routes_for(unit.player())
        || unit.id().0 >= 228
        || unit.is_air()
        || unit.is_burrowed()
        || unit.in_transport()
        || !unit.is_completed()
        || unit.is_disabled()
        || unit.is_hidden()
        || unit.id().is_building()
        || unit.id().is_subunit()
        || unit.order() == order::DIE
        || unit.hitpoints() <= 0
    {
        return;
    }
    // SAFETY: the allocator already installed this record and the engine
    // cannot concurrently recycle the unit or execute the queued order.
    unsafe {
        if *queue.start != original
            || *queue.end != original
            || !(*original).target.unit.is_null()
            || (*original).order_id != order::MOVE.0
            || LEFT.with(Cell::get) == 0
        {
            return;
        }
        let start = unit.position();
        let goal = (*original).target.pos;
        let size = unit.id().dimensions();
        let footprint = paths::Footprint {
            left: size.left,
            top: size.top,
            right: size.right,
            bottom: size.bottom,
        };
        let width = bw.map_width_pixels.resolve();
        let height = bw.map_height_pixels.resolve();
        let destination = (goal.x, goal.y);
        let mut remaining = LEFT.with(Cell::get);
        let path = paths::route_limited(
            width,
            height,
            footprint,
            (start.x, start.y),
            destination,
            &mut remaining,
            |x, y| bw.script_walkable(x, y),
        );
        LEFT.with(|b| b.set(remaining));
        let log =
            LOGGED.load(Ordering::Relaxed) < 48 && LOGGED.fetch_add(1, Ordering::Relaxed) < 48;
        if log {
            info!(
                "SCMOD_ROUTE player={} unit={} from={},{} to={},{} points={}",
                unit.player() + 1,
                unit.id().0,
                start.x,
                start.y,
                goal.x,
                goal.y,
                path.as_ref().map_or(0, Vec::len)
            );
        }
        let Some(points) = path else { return };
        if !(2..=6).contains(&points.len()) || points.last() != Some(&destination) {
            return;
        }
        let extra = points.len() - 1;
        let old_count = bw.allocated_order_count.resolve();
        let Some(total) = old_count.checked_add(extra as u32) else {
            return;
        };
        if is_low_order_supply(total, bw.order_limit.resolve()) {
            return;
        }
        let highlight = order::MOVE.icon() != 0xffff;
        let old_highlight = (**unit).highlight_order_count;
        if highlight && usize::from(old_highlight) + extra >= 8 {
            return;
        }
        let free = bw.free_orders.resolve();
        let mut reserved = Vec::with_capacity(extra);
        for _ in 0..extra {
            let Some(entry) = free.alloc() else {
                // Allocation::drop prepends. Restore the original free order.
                while let Some(last) = reserved.pop() {
                    drop(last);
                }
                return;
            };
            reserved.push(entry);
        }
        for ((x, y), entry) in points[..extra].iter().copied().zip(reserved).rev() {
            let row = entry.value();
            (*row).order_id = order::MOVE.0;
            (*row).unit_id = (*original).unit_id;
            (*row).target = bw::PointAndUnit {
                pos: bw::Point { x, y },
                unit: std::ptr::null_mut(),
            };
            entry.move_to(&queue);
        }
        if highlight {
            (**unit).highlight_order_count = old_highlight + extra as u8;
        }
        bw.allocated_order_count.write(total);
        if log {
            info!(
                "SCMOD_ROUTE inserted={extra} first={},{} retained={},{}",
                points[0].0, points[0].1, goal.x, goal.y
            );
        }
    }
}

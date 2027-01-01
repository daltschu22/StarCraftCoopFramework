//! Optional diagnostic. Metadata comes from the same descriptors that init_bw_dat
//! passes to the typed library. Never retain data pointers or publish extra rows.
#![forbid(unsafe_code)]

use bw_dat::{DatTable, UnitId};
use std::sync::{Once, OnceLock};

pub(super) mod tables;
use tables::{STOCK, WIDTHS, stock_range};

struct Layout {
    addon_words: bool,
}

static READY: OnceLock<Option<Layout>> = OnceLock::new();

fn valid_shape(field: usize, width: u32, entries: u32) -> bool {
    // Placement, addon placement and dimensions can be described as arrays
    // of u16 components. The typed library uses the 192-word addon count to
    // distinguish the classic building-only array from a zero-based array.
    let size = WIDTHS[field];
    let count = stock_range(field).len();
    let item = width as usize;
    match field {
        36 | 38 if item == 2 => entries as usize == count * (size / 2),
        37 if item == 2 => entries == 192,
        _ => item == size && entries as usize == count,
    }
}

// No field payload reads during setup.
pub(super) fn remember(fields: &[DatTable]) {
    let valid = fields.len() == WIDTHS.len()
        && fields.iter().enumerate().all(|(field, t)| {
            let align = if (36..=38).contains(&field) {
                2
            } else {
                WIDTHS[field]
            };
            let ok = !t.data.is_null()
                && t.data.addr().is_multiple_of(align)
                && valid_shape(field, t.entry_size, t.entries);
            if !ok {
                log::info!(
                    "SCMOD_UNITS metadata field={field} width={} entries={} usable=0",
                    t.entry_size,
                    t.entries
                );
            }
            ok
        });
    let _ = READY.set(valid.then(|| Layout {
        addon_words: fields[37].entry_size == 2,
    }));
}

fn collect() -> Option<Vec<u8>> {
    let layout = READY.get()?.as_ref()?;
    if UnitId::entry_amount() != STOCK as u32 {
        return None;
    }
    let mut out = Vec::with_capacity(19_876);
    for (field, &width) in WIDTHS.iter().enumerate() {
        for (local, id) in stock_range(field).enumerate() {
            let unit = UnitId(id as u16);
            match field {
                36 => {
                    let p = unit.placement();
                    out.extend(p.width.to_le_bytes());
                    out.extend(p.height.to_le_bytes());
                }
                37 => {
                    // A width-4, 96-row descriptor uses local indices too.
                    // addon_position assumes zero-based storage in that case.
                    if layout.addon_words {
                        let p = unit.addon_position();
                        out.extend(p.width.to_le_bytes());
                        out.extend(p.height.to_le_bytes());
                    } else {
                        out.extend(UnitId(local as u16).get_opt(37)?.to_le_bytes());
                    }
                }
                38 => {
                    let r = unit.dimensions();
                    for edge in [r.left, r.top, r.right, r.bottom] {
                        out.extend(edge.to_le_bytes());
                    }
                }
                _ => {
                    // get_opt indexes the physical column, including field 3
                    // whose physical row zero is logical building ID 106.
                    let value = UnitId(local as u16).get_opt(field as u32)?;
                    out.extend_from_slice(&value.to_le_bytes()[..width]);
                }
            }
        }
    }
    Some(out)
}

pub(super) fn on_frame_one(game: bw_dat::Game) {
    static ONCE: Once = Once::new();
    if READY.get().is_none() {
        return;
    }
    ONCE.call_once(|| {
        let Some(bytes) = collect() else {
            log::info!("SCMOD_UNITS preview frame=1 ok=0 reason=metadata-or-read");
            return;
        };
        let check = tables::verify_copy(&bytes, |player, id| {
            let unit = UnitId(id);
            (
                game.unit_available(player, unit),
                game.unit_count(player, unit),
                game.completed_count(player, unit),
                game.unit_kills(player, unit),
                game.unit_deaths(player, unit),
            )
        });
        match check {
            Ok(()) if collect().as_ref() == Some(&bytes) => log::info!(
                "SCMOD_UNITS preview frame=1 ok=1 source=live columns=54 bytes=19876 rows=263 independent=261,262 stock_unchanged=1 side=live5+synthetic4 published=0"
            ),
            Ok(()) => log::info!("SCMOD_UNITS preview frame=1 ok=0 reason=stock-changed"),
            Err(reason) => log::info!("SCMOD_UNITS preview frame=1 ok=0 reason={reason}"),
        }
    });
}

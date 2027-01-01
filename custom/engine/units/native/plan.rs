//! Read-only, typed layout for the build 13515 solo Roster experiment.
//! Never accept an address, field width, or patch from a mod.
#![forbid(unsafe_code)]

use samase_scarf::{Analysis, DatPatch, DatType, scarf};
use scarf::VirtualAddress64 as Va;

pub const COUNTS: [usize; 4] = [0x3234, 0x5cf4, 0x87b4, 0xb274];
pub const UI: [(usize, usize); 3] = [(228, 1), (250, 24), (228, 24)];

pub struct ColumnRef {
    pub at: usize,
    pub field: usize,
    /// None is the dimension box end marker, resolved after loading the recipe.
    pub offset: Option<isize>,
    pub original: usize,
    pub absolute: bool,
    pub encoded: u32,
}
pub struct StatRef {
    pub at: usize,
    pub table: usize,
    pub old: u32,
}
pub struct Plan {
    pub base: usize,
    pub dat: usize,
    pub starts: Vec<usize>,
    pub refs: Vec<ColumnRef>,
    pub stats: Vec<StatRef>,
    pub create: usize,
    pub pre: usize,
    pub post: usize,
}

pub(super) fn analyze<'e>(
    a: &mut Analysis<'e, scarf::ExecutionStateX86_64<'e>>,
    widths: &[usize; 54],
) -> Option<Plan> {
    let binary = a.binary();
    let base = binary.base().0 as usize;
    let table = a.dat(DatType::Units)?;
    if table.entry_size != 24 {
        return None;
    }
    let dat = table.address.if_constant()? as usize;
    let mut starts = Vec::new();
    for i in 0..54 {
        starts.push(binary.read_u64(Va((dat + i * 24) as u64)).ok()? as usize);
    }
    let ui = a.firegraft_addresses();
    let [buttons] = ui.buttonsets.as_slice() else {
        return None;
    };
    let [status] = ui.unit_status_funcs.as_slice() else {
        return None;
    };
    let patches = a.dat_patches()?;
    starts.extend([
        patches.unit_wireframe_type?.if_constant()? as usize,
        buttons.0 as usize,
        status.0 as usize,
    ]);
    let mut refs = Vec::new();
    let mut stats = Vec::new();
    let mut counts = [0; 4];
    let mut kinds = [0; 4];
    let mut extra = [0; 3];
    for p in &patches.patches {
        match p {
            DatPatch::Array(item) if item.dat == DatType::Units => {
                let field = match item.field_id {
                    0..=53 => item.field_id as usize,
                    0x41 => 54,
                    0xfe => 55,
                    0xff => 56,
                    _ => return None,
                };
                let width = if field < 54 {
                    widths[field]
                } else {
                    extra[field - 54] += 1;
                    UI[field - 54].1
                };
                let entry = match item.entry {
                    i32::MIN if field == 38 && item.orig_entry == 228 && item.byte_offset == 0 => {
                        None
                    }
                    -1..=227 => Some(item.entry),
                    _ => return None,
                };
                if item.byte_offset as usize >= width {
                    return None;
                }
                let first = if matches!(field, 3 | 37) { 106 } else { 0 };
                let offset = |n: i32| n as isize * width as isize + item.byte_offset as isize;
                let original = starts[field].checked_add_signed(offset(item.orig_entry - first))?;
                let va = item.address;
                let encoded = binary.read_u32(va).ok()?;
                let disp = encoded as i32 as isize;
                // Accept only an absolute pointer, a module offset, or one of the two observed relative forms.
                let kind = if binary.read_u64(va).ok() == Some(original as u64) {
                    0
                } else if base.checked_add_signed(disp) == Some(original) {
                    1
                } else {
                    match (original as isize) - (va.0 as isize + 4 + disp) {
                        0 => 2,
                        1 => 3,
                        _ => return None,
                    }
                };
                if field < 54 {
                    kinds[kind] += 1;
                }
                refs.push(ColumnRef {
                    at: va.0 as usize,
                    field,
                    offset: entry.map(offset),
                    original,
                    absolute: kind == 0,
                    encoded,
                });
            }
            DatPatch::ExtendedArray(item) if (7..=10).contains(&item.ext_array_id) => {
                let table = item.ext_array_id as usize - 7;
                // A game-relative field may precede an immediate. Require a unique stock row displacement.
                let mut found = None;
                for i in 0..item.instruction_len.saturating_sub(3) {
                    let va = item.address + i as u32;
                    let old = binary.read_u32(va).ok()?;
                    let d = (old as usize).wrapping_sub(COUNTS[table]);
                    if d < 228 * 48 && d % 48 == 0 {
                        if found.is_some() {
                            return None;
                        }
                        found = Some(StatRef {
                            at: va.0 as usize,
                            table,
                            old,
                        });
                    }
                }
                stats.push(found?);
                counts[table] += 1;
            }
            _ => {}
        }
    }
    if counts != [7, 14, 2, 7] || kinds != [108, 377, 271, 1] || extra != [2, 3, 2] {
        return None;
    }
    for field in 0..54 {
        if !refs.iter().any(|r| {
            r.at == dat + field * 24
                && r.field == field
                && r.absolute
                && r.original == starts[field]
        }) {
            return None;
        }
    }
    Some(Plan {
        base,
        dat,
        starts,
        refs,
        stats,
        create: a.create_unit()?.0 as usize,
        pre: a.finish_unit_pre()?.0 as usize,
        post: a.finish_unit_post()?.0 as usize,
    })
}

//! Expand a single classic units.dat column into owned, unit-indexed rows.
//! Match author/units.mjs classic defaults while preserving native strides.
#![forbid(unsafe_code)]

use super::tables::{WIDTHS, stock_range};

const NONE: usize = 228;
const FIRST: usize = 261;
const MARINES: [(u32, u8); 2] = [(120, 3), (90, 5)];
pub const ROWS: usize = FIRST + MARINES.len();

/// Convert the two authored rows to the game's classic column width. For
/// this trial only, accept the reviewed Marine variants. Never replace
/// existing units or make reserved rows playable.
pub fn from_dat(
    field: usize,
    stock: &[u8],
    stride: usize,
    data: &[u8],
) -> Result<Vec<u8>, &'static str> {
    let mut out = expand(field, stock)?;
    let width = WIDTHS[field];
    if !(width..=8).contains(&stride) || data.len() != stride * ROWS {
        return Err("Dat+ column size");
    }
    for (id, row) in data.chunks_exact(stride).enumerate().skip(FIRST) {
        let dst = &mut out[id * width..(id + 1) * width];
        if row[width..].iter().any(|&b| b != 0) {
            return Err("Dat+ reference does not fit");
        }
        // The loader computes acquisition range after reading units.dat.
        // Keep the live Marine's computed value for inherited rows.
        if field == 23 && row == &data[..stride] {
            continue;
        }
        if dst != &row[..width] {
            return Err("unexpected Roster row");
        }
        dst.copy_from_slice(&row[..width]);
    }
    Ok(out)
}

/// Input is exactly one physical column, including only its stored rows.
/// Output has a row for every logical ID, including the reserved range.
pub fn expand(field: usize, stock: &[u8]) -> Result<Vec<u8>, &'static str> {
    let &width = WIDTHS.get(field).ok_or("Unknown units.dat field")?;
    let physical = stock_range(field);
    if stock.len() != physical.len() * width {
        return Err("Wrong classic units.dat column length");
    }

    let mut out = vec![0; ROWS * width];
    // Defaults cover reserved IDs and omitted rows of short columns.
    // Missing infestation targets use None (228), since zero identifies
    // a Marine. Addon placement stays (0, 0).
    let default: u64 = match field {
        1..=3 => NONE as u64,
        12..=16 => 23,
        17 | 19 => 130,
        24 => 1,
        25 => 60,
        _ => 0,
    };
    if default != 0 {
        for row in out.chunks_exact_mut(width) {
            row.copy_from_slice(&default.to_le_bytes()[..width]);
        }
    }
    out[physical.start * width..physical.end * width].copy_from_slice(stock);

    for (i, (hp, armor)) in MARINES.into_iter().enumerate() {
        let start = (FIRST + i) * width;
        match field {
            8 => out[start..start + width].copy_from_slice(&(hp * 256).to_le_bytes()),
            27 => out[start] = armor,
            // No creation program buffer accompanies a classic column.
            43 => {}
            _ => out.copy_within(0..width, start),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn widened_references_must_fit_and_match_the_native_template() {
        let stock = vec![1; 228];
        let mut data = vec![0; 4 * ROWS];
        data[261 * 4] = 1;
        data[262 * 4] = 1;
        assert_eq!(&from_dat(0, &stock, 4, &data).unwrap()[261..], &[1, 1]);
        data[261 * 4 + 1] = 1;
        assert!(from_dat(0, &stock, 4, &data).is_err());
        data[261 * 4 + 1] = 0;
        data[262 * 4] = 2;
        assert!(from_dat(0, &stock, 4, &data).is_err());
        assert!(from_dat(0, &stock, 0, &[]).is_err());
        assert!(from_dat(0, &stock, 4, &data[1..]).is_err());
    }

    #[test]
    fn inherited_acquisition_range_uses_the_live_value() {
        let mut data = vec![0; ROWS];
        let stock = vec![5; 228];
        assert_eq!(&from_dat(23, &stock, 1, &data).unwrap()[261..], &[5, 5]);
        data[262] = 6;
        assert!(from_dat(23, &stock, 1, &data).is_err());
    }

    #[test]
    fn every_stored_row_survives_and_new_ids_use_marine_defaults() {
        let mut size = 0;
        for (field, width) in WIDTHS.into_iter().enumerate() {
            let range = stock_range(field);
            let src: Vec<_> = (0..range.len() * width)
                .map(|i| (i * 17 + 9) as u8)
                .collect();
            size += src.len();
            let out = expand(field, &src).unwrap();
            assert_eq!(out.len(), 263 * width);
            assert_eq!(&out[range.start * width..range.end * width], src);
            let row = |id: usize| &out[id * width..(id + 1) * width];
            for (id, hp, armor) in [(261, 120u32, 3u8), (262, 90u32, 5u8)] {
                match field {
                    3 => assert_eq!(row(id), 228u16.to_le_bytes()),
                    8 => assert_eq!(row(id), (hp * 256).to_le_bytes()),
                    27 => assert_eq!(row(id), [armor]),
                    37 => assert_eq!(row(id), [0; 4]),
                    43 => assert_eq!(row(id), [0; 2]),
                    _ => assert_eq!(row(id), row(0), "field {field}"),
                }
            }
        }
        assert_eq!(size, 19_876);
    }

    #[test]
    fn short_columns_keep_their_logical_origins() {
        for (field, width, missing) in [(3, 2, 228u32), (37, 4, 0)] {
            let out = expand(field, &vec![99; 96 * width]).unwrap();
            for (id, row) in out.chunks_exact(width).enumerate() {
                if (106..202).contains(&id) {
                    assert_eq!(row, vec![99; width]);
                } else {
                    assert_eq!(row, &missing.to_le_bytes()[..width]);
                }
            }
        }
        for field in [29, 32, 33, 34, 35] {
            let out = expand(field, &[77; 106 * 2]).unwrap();
            assert_eq!(&out[..212], &[77; 212]);
            assert!(out[212..261 * 2].iter().all(|&v| v == 0));
            assert_eq!(&out[261 * 2..], &[77; 4]);
        }
    }

    #[test]
    fn reserved_ids_do_not_inherit_valid_units_orders_or_weapons() {
        for (field, expected) in [
            (1, 228u16),
            (2, 228),
            (12, 23),
            (13, 23),
            (14, 23),
            (15, 23),
            (16, 23),
            (17, 130),
            (19, 130),
            (24, 1),
            (25, 60),
            (27, 0),
        ] {
            let w = WIDTHS[field];
            let out = expand(field, &vec![42; 228 * w]).unwrap();
            for row in out[228 * w..261 * w].chunks_exact(w) {
                assert_eq!(row, &expected.to_le_bytes()[..w]);
            }
        }
    }

    #[test]
    fn rejects_invalid_fields_and_any_wrong_physical_size() {
        for id in [54, usize::MAX] {
            assert!(expand(id, &[]).is_err());
        }
        for (field, width) in WIDTHS.into_iter().enumerate() {
            let len = stock_range(field).len() * width;
            assert!(expand(field, &vec![0; len - 1]).is_err());
            assert!(expand(field, &vec![0; len + 1]).is_err());
            assert!(expand(field, &vec![0; 263 * width]).is_err());
        }
    }
}

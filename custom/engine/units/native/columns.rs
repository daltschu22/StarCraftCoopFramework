//! Expand a single classic units.dat column into owned, unit-indexed rows.
//! Match author/units.mjs classic defaults while preserving native strides.
#![forbid(unsafe_code)]

use super::tables::{WIDTHS, stock_range};

const NONE: usize = 228;
pub const FIRST: usize = super::tables::FIRST_NEW as usize;
pub const MAX_UNITS: usize = 8;
pub const MAX_ROWS: usize = FIRST + MAX_UNITS;
pub const STOCK: Definition = Definition {
    template: 0,
    hp: 40,
    armor: 0,
    sight: 7,
    production: None,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Production {
    pub minerals: u32,
    pub gas: u32,
    pub frames: u32,
    pub supply_half: u32,
}

impl Production {
    pub fn new(
        minerals: u32,
        gas: u32,
        frames: u32,
        supply_half: u32,
    ) -> Result<Self, &'static str> {
        if !(1..=2000).contains(&minerals)
            || gas > 2000
            || !(48..=1200).contains(&frames)
            || !(2..=16).contains(&supply_half)
            || !supply_half.is_multiple_of(2)
        {
            return Err("invalid Barracks costs or duration");
        }
        Ok(Self {
            minerals,
            gas,
            frames,
            supply_half,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Definition {
    pub template: usize,
    pub hp: u32,
    pub armor: u8,
    pub sight: u8,
    pub production: Option<Production>,
}

impl Definition {
    pub fn new(template: u32, hp256: u32, armor: u32, sight: u32) -> Result<Self, &'static str> {
        if !matches!(template, 0 | 1 | 32 | 65)
            || !(256..=9999 * 256).contains(&hp256)
            || hp256 % 256 != 0
            || armor > 255
            || !(1..=11).contains(&sight)
        {
            return Err("unsupported native unit definition");
        }
        Ok(Self {
            template: template as usize,
            hp: hp256 / 256,
            armor: armor as u8,
            sight: sight as u8,
            production: None,
        })
    }
}

// Slot zero is the map's stock Marine. Split the others into two columns.
pub fn start(slot: usize) -> (i16, i16) {
    if slot == 0 {
        return (992, 1040);
    }
    let i = slot - 1;
    (1088 + (i % 2) as i16 * 96, [1040, 960, 1120, 880][i / 2])
}

pub fn id(slot: usize) -> usize {
    if slot == 0 { 0 } else { FIRST + slot - 1 }
}

/// All fields outside the validated definition must match the live template,
/// even if a pack bypassed the writer.
pub fn from_dat(
    field: usize,
    stock: &[u8],
    stride: usize,
    data: &[u8],
    units: &[Definition],
) -> Result<Vec<u8>, &'static str> {
    let out = expand(field, stock, units)?;
    let width = WIDTHS[field];
    if !(width..=8).contains(&stride) || data.len() != stride * (FIRST + units.len()) {
        return Err("Dat+ column size");
    }
    for (i, unit) in units.iter().enumerate() {
        let id = FIRST + i;
        let row = &data[id * stride..(id + 1) * stride];
        if row[width..].iter().any(|&b| b != 0) {
            return Err("Dat+ reference does not fit");
        }
        // The game computes acquisition range after loading. An inherited
        // value must stay inherited, even when the on-disk value is zero.
        if field == 23 {
            let donor = unit.template * stride;
            if row != &data[donor..donor + stride] {
                return Err("custom acquisition range");
            }
        } else if out[id * width..(id + 1) * width] != row[..width] {
            return Err("unexpected Roster row");
        }
    }
    Ok(out)
}

/// Input is exactly one physical column, including only its stored rows.
/// Output has a row for every logical ID, including the reserved range.
fn expand(field: usize, stock: &[u8], units: &[Definition]) -> Result<Vec<u8>, &'static str> {
    let &width = WIDTHS.get(field).ok_or("Unknown units.dat field")?;
    let physical = stock_range(field);
    if stock.len() != physical.len() * width {
        return Err("Wrong classic units.dat column length");
    }

    if !(1..=MAX_UNITS).contains(&units.len()) {
        return Err("Roster needs 1 to 8 units");
    }
    let mut out = vec![0; (FIRST + units.len()) * width];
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

    for (i, unit) in units.iter().enumerate() {
        let start = (FIRST + i) * width;
        match field {
            8 => out[start..start + width].copy_from_slice(&(unit.hp * 256).to_le_bytes()),
            24 => out[start] = unit.sight,
            27 => out[start] = unit.armor,
            40..=42 | 46 if unit.production.is_some() => {
                let p = unit.production.unwrap();
                let value = match field {
                    40 => p.minerals,
                    41 => p.gas,
                    42 => p.frames,
                    _ => p.supply_half,
                };
                out[start..start + width].copy_from_slice(&value.to_le_bytes()[..width]);
            }
            // No creation program buffer accompanies a classic column.
            43 => {}
            _ => out.copy_within(unit.template * width..(unit.template + 1) * width, start),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROWS: usize = FIRST + 2;
    const DEMO: [Definition; 2] = [
        Definition {
            hp: 120,
            armor: 3,
            ..STOCK
        },
        Definition {
            hp: 90,
            armor: 5,
            ..STOCK
        },
    ];

    #[test]
    fn prices_are_bounded_and_apply_only_to_trainable_rows() {
        let mut defs = DEMO;
        defs[0].production = Some(Production::new(300, 25, 600, 4).unwrap());
        for (m, g, f, s) in [
            (0, 0, 48, 2),
            (1, 2001, 48, 2),
            (1, 0, 47, 2),
            (1, 0, 1201, 2),
            (1, 0, 80, 3),
            (1, 0, 80, 18),
        ] {
            assert!(Production::new(m, g, f, s).is_err());
        }
        for (field, value) in [(40, 300u16), (41, 25), (42, 600), (46, 4)] {
            let width = WIDTHS[field];
            let src = vec![0; 228 * width];
            let mut data = expand(field, &src, &defs).unwrap();
            assert_eq!(
                &data[261 * width..262 * width],
                &value.to_le_bytes()[..width]
            );
            assert_eq!(&data[262 * width..], &vec![0; width]);
            assert!(from_dat(field, &src, width, &data, &defs).is_ok());
            assert!(from_dat(field, &src, width, &data, &DEMO).is_err());
            data[261 * width] ^= 1;
            assert!(from_dat(field, &src, width, &data, &defs).is_err());
        }
    }

    #[test]
    fn recipe_limits_and_ids() {
        for field in [0, 1, 32, 65] {
            assert!(Definition::new(field, 9999 * 256, 255, 11).is_ok());
        }
        for (donor, hp, armor, sight) in [
            (2, 256, 0, 1),
            (228, 256, 0, 1),
            (261, 256, 0, 1),
            (0, 0, 1, 1),
            (0, 257, 0, 1),
            (0, 10000 * 256, 0, 1),
            (0, 256, 256, 1),
            (0, 256, 0, 0),
            (0, 256, 0, 12),
        ] {
            assert!(Definition::new(donor, hp, armor, sight).is_err());
        }
        assert_eq!((id(0), id(1), id(MAX_UNITS)), (0, 261, 268));
        let slots: std::collections::HashSet<_> = (0..=MAX_UNITS).map(start).collect();
        assert_eq!(slots.len(), MAX_UNITS + 1);
        assert!(expand(0, &[1; 228], &[]).is_err());
        assert!(expand(0, &[1; 228], &[STOCK; MAX_UNITS + 1]).is_err());
        assert_eq!(
            expand(0, &[1; 228], &[STOCK; MAX_UNITS]).unwrap().len(),
            MAX_ROWS
        );
    }

    #[test]
    fn mixed_templates_preserve_native_values_and_distinct_stats() {
        let mut stock = [0; 228];
        stock[32] = 87;
        let firebat = Definition::new(32, 155 * 256, 8, 10).unwrap();
        for (field, expected) in [(0, 87), (27, 8), (24, 10)] {
            let out = expand(field, &stock, &[firebat]).unwrap();
            assert_eq!(out.len(), 262);
            assert_eq!(out[261], expected);
        }
    }

    #[test]
    fn widened_references_must_fit_and_match_the_native_template() {
        let stock = vec![1; 228];
        let mut data = vec![0; 4 * ROWS];
        data[261 * 4] = 1;
        data[262 * 4] = 1;
        assert_eq!(
            &from_dat(0, &stock, 4, &data, &DEMO).unwrap()[261..],
            &[1, 1]
        );
        data[261 * 4 + 1] = 1;
        assert!(from_dat(0, &stock, 4, &data, &DEMO).is_err());
        data[261 * 4 + 1] = 0;
        data[262 * 4] = 2;
        assert!(from_dat(0, &stock, 4, &data, &DEMO).is_err());
        assert!(from_dat(0, &stock, 0, &[], &DEMO).is_err());
        assert!(from_dat(0, &stock, 4, &data[1..], &DEMO).is_err());
    }

    #[test]
    fn inherited_acquisition_range_uses_the_live_value() {
        let mut data = vec![0; ROWS];
        let stock = vec![5; 228];
        assert_eq!(
            &from_dat(23, &stock, 1, &data, &DEMO).unwrap()[261..],
            &[5, 5]
        );
        data[262] = 6;
        assert!(from_dat(23, &stock, 1, &data, &DEMO).is_err());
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
            let out = expand(field, &src, &DEMO).unwrap();
            assert_eq!(out.len(), 263 * width);
            assert_eq!(&out[range.start * width..range.end * width], src);
            let row = |id: usize| &out[id * width..(id + 1) * width];
            for (id, hp, armor) in [(261, 120u32, 3u8), (262, 90u32, 5u8)] {
                match field {
                    3 => assert_eq!(row(id), 228u16.to_le_bytes()),
                    8 => assert_eq!(row(id), (hp * 256).to_le_bytes()),
                    24 => assert_eq!(row(id), [7]),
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
            let out = expand(field, &vec![99; 96 * width], &DEMO).unwrap();
            for (id, row) in out.chunks_exact(width).enumerate() {
                if (106..202).contains(&id) {
                    assert_eq!(row, vec![99; width]);
                } else {
                    assert_eq!(row, &missing.to_le_bytes()[..width]);
                }
            }
        }
        for field in [29, 32, 33, 34, 35] {
            let out = expand(field, &[77; 106 * 2], &DEMO).unwrap();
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
            let out = expand(field, &vec![42; 228 * w], &DEMO).unwrap();
            for row in out[228 * w..261 * w].chunks_exact(w) {
                assert_eq!(row, &expected.to_le_bytes()[..w]);
            }
        }
    }

    #[test]
    fn rejects_invalid_fields_and_any_wrong_physical_size() {
        for id in [54, usize::MAX] {
            assert!(expand(id, &[], &DEMO).is_err());
        }
        for (field, width) in WIDTHS.into_iter().enumerate() {
            let len = stock_range(field).len() * width;
            assert!(expand(field, &vec![0; len - 1], &DEMO).is_err());
            assert!(expand(field, &vec![0; len + 1], &DEMO).is_err());
            assert!(expand(field, &vec![0; 263 * width], &DEMO).is_err());
        }
    }
}

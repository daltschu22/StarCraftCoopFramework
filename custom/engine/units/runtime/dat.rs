//! Owned Dat+ columns for the eleven Tatti3 tables. Reading a table never
//! publishes it. In particular, image and portrait resource IDs are integers,
//! not resolved engine pointers. See ../author/README.md for the source format.
#![forbid(unsafe_code)]

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Field {
    /// Physical byte stride. Rectangles use 4, 4 and 8. Requirement buffers
    /// contain u16 words even when the on-disk variable-data flag is zero.
    pub width: usize,
    pub bytes: Vec<u8>,
}

impl Field {
    fn row(&self, row: usize) -> Option<&[u8]> {
        let pos = row.checked_mul(self.width)?;
        self.bytes.get(pos..pos.checked_add(self.width)?)
    }

    pub fn value(&self, row: usize) -> Option<u32> {
        integer(self.row(row)?)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Table {
    pub entries: usize,
    pub minor: u16,
    pub fields: BTreeMap<u16, Field>,
}

impl Table {
    /// Index the physical field. Variable buffers have their own lengths.
    pub fn value(&self, field: u16, row: usize) -> Option<u32> {
        self.fields.get(&field)?.value(row)
    }

    /// Little-endian u16 components of a packed row, including dimension boxes.
    pub fn component(&self, field: u16, row: usize, index: usize) -> Option<u16> {
        let bytes = self.fields.get(&field)?.row(row)?;
        let start = index.checked_mul(2)?;
        Some(u16::from_le_bytes(
            bytes.get(start..start.checked_add(2)?)?.try_into().ok()?,
        ))
    }
}

fn integer(bytes: &[u8]) -> Option<u32> {
    match bytes {
        [n] => Some(u32::from(*n)),
        [a, b] => Some(u32::from(u16::from_le_bytes([*a, *b]))),
        [a, b, c, d] => Some(u32::from_le_bytes([*a, *b, *c, *d])),
        _ => None,
    }
}

// Canonical widths for authoring values. Wider ID columns are intentional.
// Offsets in typed lists use u32, counts u8, and requirement offsets u16.
fn base_widths(kind: &str) -> Option<&'static [u8]> {
    Some(match kind {
        "units" => &[
            4, 2, 2, 2, 4, 1, 1, 2, 4, 1, 1, 1, 1, 1, 1, 1, 1, 4, 1, 4, 1, 1, 4, 1, 1, 4, 1, 1, 1,
            2, 2, 2, 2, 2, 2, 2, 4, 4, 8, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 2, 2, 2, 1, 2,
        ],
        "weapons" => &[
            2, 4, 1, 2, 4, 4, 4, 1, 1, 1, 1, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 2, 2,
        ],
        "flingy" => &[2, 4, 2, 4, 1, 1, 1],
        "sprites" => &[2, 1, 1, 1, 1, 1],
        "images" => &[4, 1, 1, 1, 1, 1, 1, 4, 4, 4, 4, 4, 4, 4],
        "upgrades" => &[2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1],
        "techdata" => &[2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1],
        "orders" => &[2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 4, 4, 1, 2, 2, 1],
        "buttons" => &[4, 1, 1, 2, 2, 2, 2, 2, 2, 2],
        "portdata" => &[4, 4, 1, 1, 1, 1],
        "mapdata" => &[4],
        _ => return None,
    })
}

fn extended_width(kind: &str, id: u16) -> Option<u8> {
    let (start, fields): (u16, &[u8]) = match kind {
        "units" => (
            0x40,
            &[
                2, 1, 2, 2, 2, 2, 2, 4, 1, 2, 2, 2, 4, 1, 4, 1, 2, 4, 2, 2, 2, 4,
            ],
        ),
        "upgrades" => (0x10, &[2, 4, 1, 2, 4, 1, 1, 1, 1, 2, 4, 4]),
        "techdata" => (0x10, &[2, 2, 4, 1, 2]),
        "orders" => (0x20, &[2]),
        _ => return None,
    };
    fields.get(usize::from(id.checked_sub(start)?)).copied()
}

// Offset, length, first and last parallel buffer IDs.
fn lists(kind: &str) -> &'static [(u16, u16, u16, u16)] {
    match kind {
        "units" => &[(0x4e, 0x4f, 0x50, 0x52)],
        "techdata" => &[(0x12, 0x13, 0x14, 0x14)],
        "upgrades" => &[(0x11, 0x12, 0x13, 0x13), (0x14, 0x15, 0x16, 0x1b)],
        "buttons" => &[(0, 1, 2, 9)],
        _ => &[],
    }
}

fn requirements(kind: &str) -> &'static [(u16, u16)] {
    match kind {
        "units" => &[(0x2b, 0x40)],
        "techdata" => &[(4, 0x10), (5, 0x11)],
        "upgrades" => &[(6, 0x10)],
        "orders" => &[(0x11, 0x20)],
        _ => &[],
    }
}

fn validate_lists(kind: &str, table: &Table) -> Result<(), String> {
    for &(offset, length, first, last) in lists(kind) {
        let fields = &table.fields;
        if !(offset..=last).any(|id| fields.contains_key(&id)) {
            continue;
        }
        let Some(base) = fields.get(&first) else {
            return Err(format!("Missing list data {first:#x}"));
        };
        let items = base.bytes.len() / base.width;
        for id in first..=last {
            if fields
                .get(&id)
                .is_none_or(|f| f.bytes.len() / f.width != items)
            {
                return Err(format!("Mismatched list buffer {id:#x}"));
            }
        }
        for row in 0..table.entries {
            let end = table
                .value(offset, row)
                .and_then(|i| i.checked_add(table.value(length, row)?));
            if end.is_none_or(|n| n as usize > items) {
                return Err(format!("Invalid list {offset:#x} at row {row}"));
            }
        }
    }
    Ok(())
}

fn validate_requirements(kind: &str, table: &Table) -> Result<(), String> {
    for &(offset, buffer) in requirements(kind) {
        let Some(data) = table.fields.get(&buffer) else {
            // A classic import can leave Firegraft placeholders instead of
            // embedded programs. They must never be followed as offsets.
            if (0..table.entries).any(|row| !matches!(table.value(offset, row), Some(0 | 0xffff))) {
                return Err(format!("Missing requirement data {buffer:#x}"));
            }
            continue;
        };
        let words = data.bytes.len() / 2;
        if words < 2 || data.value(0) != Some(0) || data.value(words - 1) != Some(0xffff) {
            return Err(format!("Bad requirement bounds {buffer:#x}"));
        }
        let mut pos = 1;
        let mut programs = 0;
        while pos < words - 1 {
            let owner = data.value(pos).ok_or("Truncated requirement owner")? as usize;
            pos += 1;
            if owner >= table.entries || table.value(offset, owner) != Some(pos as u32) {
                return Err(format!(
                    "Invalid requirement offset {offset:#x} for {owner}"
                ));
            }
            programs += 1;
            let mut levels = false;
            loop {
                if pos >= words - 1 {
                    return Err("Unterminated requirement list".into());
                }
                let op = data.value(pos).ok_or("Truncated opcode")?;
                pos += 1;
                match op {
                    0xff1f => levels = true,
                    0xff21 => levels = false,
                    0xffff if !levels || !matches!(data.value(pos), Some(0xff20 | 0xff21)) => break,
                    _ => {}
                }
                let args = match op {
                    0xff02 | 0xff03 | 0xff04 | 0xff25 | 0xff41 => 1,
                    0xff40 => 2,
                    _ => 0,
                };
                for _ in 0..args {
                    if pos >= words - 1 || matches!(data.value(pos), None | Some(0xffff)) {
                        return Err("Truncated requirement parameter".into());
                    }
                    pos += 1;
                }
            }
        }
        let active = (0..table.entries)
            .filter(|&i| table.value(offset, i) != Some(0))
            .count();
        if active != programs {
            return Err(format!("Dangling requirement offset {offset:#x}"));
        }
    }
    Ok(())
}

const MAX_BYTES: usize = 32 * 1024 * 1024;

pub fn decode(kind: &str, bytes: &[u8]) -> Result<Table, String> {
    let base = base_widths(kind).ok_or("Unknown DAT family")?;
    if !(16..=MAX_BYTES).contains(&bytes.len()) || !bytes.starts_with(b"Dat+") {
        return Err("Expected a bounded Dat+ file".into());
    }
    // Only read from the checked 16-byte header and 12-byte descriptors.
    let word = |pos| u16::from_le_bytes([bytes[pos], bytes[pos + 1]]);
    let dword = |pos| {
        u32::from_le_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as usize
    };
    let minor = word(6);
    let entries = dword(8);
    let count = dword(12);
    if word(4) != 1
        || !(1..=10).contains(&minor)
        || !(1..=65535).contains(&entries)
        || !(base.len()..=1024).contains(&count)
        || 16 + 12 * count > bytes.len()
    {
        return Err("Invalid Dat+ version, entry count or directory".into());
    }
    let mut table = Table {
        entries,
        minor,
        fields: BTreeMap::new(),
    };
    let mut intervals = Vec::with_capacity(count);
    let mut total = 0;
    for n in 0..count {
        let desc = 16 + n * 12;
        let id = word(desc);
        let flags = word(desc + 2);
        let start = dword(desc + 4);
        let length = dword(desc + 8);
        let end = start.checked_add(length).ok_or("Field length overflow")?;
        let width = base
            .get(usize::from(id))
            .copied()
            .or_else(|| extended_width(kind, id))
            .ok_or_else(|| format!("Unknown {kind} column {id:#x}"))? as usize;
        if flags > 2
            || table.fields.contains_key(&id)
            || start < 16 + 12 * count
            || end > bytes.len()
        {
            return Err(format!("Invalid or duplicate field {id:#x}"));
        }
        if length != 0 {
            if intervals.iter().any(|&(lo, hi)| start < hi && lo < end) {
                return Err(format!("Overlapping field {id:#x}"));
            }
            intervals.push((start, end));
        }
        let req = requirements(kind).iter().any(|&(_, buf)| id == buf);
        let array = lists(kind)
            .iter()
            .any(|&(_, _, first, last)| (first..=last).contains(&id));
        let stride = if kind == "units" && (36..=38).contains(&id) {
            if flags != 1 {
                return Err("Expected packed u16 rectangles".into());
            }
            width
        } else if req {
            if flags > 1 {
                return Err("Expected u16 requirement data".into());
            }
            2
        } else {
            1usize << flags
        };
        let rows = length / stride;
        if !length.is_multiple_of(stride) || (!array && !req && rows != entries) {
            return Err(format!("Wrong length for {kind} field {id:#x}"));
        }
        let size = rows.checked_mul(width).ok_or("Column size overflow")?;
        if size > MAX_BYTES - total {
            return Err("Normalized DAT exceeds size limit".into());
        }
        total += size;
        let source = &bytes[start..end];
        let values = if stride == width {
            source.to_vec()
        } else {
            let mut values = Vec::with_capacity(size);
            for item in source.chunks_exact(stride) {
                let v = integer(item).ok_or("Invalid integer width")?;
                if u64::from(v) >= (1u64 << (width * 8)) {
                    return Err(format!("Lossy conversion of {kind} field {id:#x}"));
                }
                values.extend_from_slice(&v.to_le_bytes()[..width]);
            }
            values
        };
        table.fields.insert(
            id,
            Field {
                width,
                bytes: values,
            },
        );
    }
    if !(0..base.len()).all(|n| table.fields.contains_key(&(n as u16))) {
        return Err("Missing required DAT column".into());
    }
    validate_lists(kind, &table)?;
    validate_requirements(kind, &table)?;
    Ok(table)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn sample(kind: &str, count: u16) -> Vec<u8> {
        let mut columns = zeroes(kind, usize::from(count));
        if kind == "units" && count > 261 {
            columns[8].2[261 * 4..262 * 4].copy_from_slice(&(120u32 * 256).to_le_bytes());
            columns[38].2[261 * 8..262 * 8].copy_from_slice(&words(&[15, 16, 17, 18]));
        }
        file(count.into(), &columns)
    }

    type Columns = Vec<(u16, u16, Vec<u8>)>;

    fn zeroes(kind: &str, count: usize) -> Columns {
        base_widths(kind)
            .unwrap()
            .iter()
            .enumerate()
            .map(|(id, &width)| {
                let flags = if kind == "units" && (36..=38).contains(&id) {
                    1
                } else {
                    width.ilog2() as u16
                };
                (id as u16, flags, vec![0; usize::from(width) * count])
            })
            .collect()
    }

    fn file(count: u32, fields: &Columns) -> Vec<u8> {
        let mut bytes = b"Dat+\x01\0\x0a\0".to_vec();
        bytes.extend(count.to_le_bytes());
        bytes.extend((fields.len() as u32).to_le_bytes());
        let mut cursor = 16 + 12 * fields.len();
        for (id, flags, data) in fields {
            bytes.extend(id.to_le_bytes());
            bytes.extend(flags.to_le_bytes());
            bytes.extend((cursor as u32).to_le_bytes());
            bytes.extend((data.len() as u32).to_le_bytes());
            cursor += data.len();
        }
        for (_, _, data) in fields {
            bytes.extend(data);
        }
        bytes
    }

    fn words(values: &[u16]) -> Vec<u8> {
        values.iter().flat_map(|v| v.to_le_bytes()).collect()
    }

    #[test]
    fn normalized_columns_are_owned_and_rectangles_keep_all_components() {
        let mut cols = zeroes("units", 263);
        cols[0] = (0, 0, vec![202; 263]);
        cols[17] = (17, 1, words(&[296; 263]));
        cols[27] = (27, 2, 17u32.to_le_bytes().repeat(263));
        cols[38].2[261 * 8..262 * 8].copy_from_slice(&words(&[1, 2, 3, 400]));
        let mut data = file(263, &cols);
        let table = decode("units", &data).unwrap();
        data.fill(0);
        assert_eq!(table.fields[&0].width, 4);
        assert_eq!(table.value(0, 262), Some(202));
        assert_eq!(table.value(17, 262), Some(296));
        assert_eq!(table.fields[&27].width, 1);
        assert_eq!(table.value(27, 261), Some(17));
        assert_eq!(table.value(38, 261), None);
        assert_eq!(table.component(38, 261, 3), Some(400));
        assert_eq!(table.component(38, 261, 4), None);
        assert_eq!(table.component(38, 261, usize::MAX), None);
        assert_eq!(table.value(17, usize::MAX), None);
        assert_eq!(table.value(0xffff, 0), None);
        cols[27].2[1] = 1;
        assert!(decode("units", &file(263, &cols)).is_err());
        cols[27].2[1] = 0;
        cols[38].1 = 2;
        assert!(decode("units", &file(263, &cols)).is_err());
    }

    #[test]
    fn reject_truncation_overlapping_fields_and_ambiguous_headers() {
        let data = file(2, &zeroes("flingy", 2));
        assert!(decode("flingy", &data).is_ok());
        assert!(decode("bogus", &data).is_err());
        for end in 0..data.len() {
            assert!(decode("flingy", &data[..end]).is_err());
        }
        for (pos, value) in [(0, 0), (4, 2), (6, 11), (8, 0), (12, 255), (18, 3), (28, 0)] {
            let mut damaged = data.clone();
            damaged[pos] = value;
            assert!(decode("flingy", &damaged).is_err());
        }
        let mut bad = data.clone();
        bad[32..36].copy_from_slice(&data[20..24]);
        assert!(decode("flingy", &bad).is_err());
        for i in [8, 12, 20, 24] {
            let mut bad = data.clone();
            bad[i..i + 4].fill(255);
            assert!(decode("flingy", &bad).is_err());
        }
    }

    #[test]
    fn validate_parallel_button_and_guard_buffers() {
        let mut buttons = zeroes("buttons", 1);
        buttons[1].2[0] = 2;
        for (_, flags, data) in &mut buttons[2..] {
            *data = vec![0; 2 << *flags];
        }
        let table = decode("buttons", &file(1, &buttons)).unwrap();
        assert_eq!(table.value(8, 1), Some(0));
        assert_eq!(table.value(8, 2), None);
        buttons[0].2.fill(255);
        assert!(decode("buttons", &file(1, &buttons)).is_err());
        buttons[0].2.fill(0);
        buttons[7].2.clear();
        assert!(decode("buttons", &file(1, &buttons)).is_err());
        let mut guards = zeroes("units", 263);
        guards.push((0x4e, 2, vec![0; 263 * 4]));
        assert!(decode("units", &file(263, &guards)).is_err());
    }

    #[test]
    fn owner_offsets_are_words_and_upgrade_branches_preserve_internal_ends() {
        let mut cols = zeroes("upgrades", 2);
        cols[6].2 = words(&[2, 11]);
        cols.push((
            0x10,
            0,
            words(&[
                0, 0, 0xff1f, 7, 0xffff, 0xff20, 0xffff, 0xff21, 4, 0xffff, 1, 9, 0xffff, 0xffff,
            ]),
        ));
        let parsed = decode("upgrades", &file(2, &cols)).unwrap();
        assert_eq!(parsed.fields[&0x10].width, 2);
        assert_eq!(parsed.value(0x10, 11), Some(9));
        cols[6].2 = words(&[2, 22]);
        assert!(decode("upgrades", &file(2, &cols)).is_err());
        cols[6].2 = words(&[2, 0]);
        for malformed in [
            vec![0, 0, 9, 0xffff],
            vec![0, 1, 3, 0xffff, 0xffff],
            vec![0, 0, 0xff40, 1, 0xffff, 0xffff],
            vec![0, 0, 3, 0xffff, 7],
        ] {
            cols[12].2 = words(&malformed);
            assert!(decode("upgrades", &file(2, &cols)).is_err());
        }
        cols.pop();
        assert!(decode("upgrades", &file(2, &cols)).is_err());
    }

    #[test]
    #[ignore = "requires SCMOD_TEST_UEDAIP_ARR"]
    fn private_uedaip() {
        let dir = std::env::var_os("SCMOD_TEST_UEDAIP_ARR").unwrap();
        for (kind, entries, count) in [
            ("units", 276, 76),
            ("weapons", 147, 24),
            ("upgrades", 77, 24),
            ("techdata", 45, 16),
            ("buttons", 119, 10),
            ("images", 1001, 14),
            ("mapdata", 65, 1),
            ("flingy", 216, 7),
            ("orders", 189, 20),
            ("portdata", 110, 6),
            ("sprites", 517, 6),
        ] {
            let bytes =
                std::fs::read(std::path::Path::new(&dir).join(format!("{kind}.dat"))).unwrap();
            let table = decode(kind, &bytes).unwrap_or_else(|s| panic!("{kind}: {s}"));
            assert_eq!(
                (table.minor, table.entries, table.fields.len()),
                (10, entries, count)
            );
            println!("{kind} entries={entries} fields={count}");
        }
    }

    #[test]
    #[ignore = "requires SCMOD_TEST_ROSTER_DAT"]
    fn private_roster() {
        let path = std::env::var_os("SCMOD_TEST_ROSTER_DAT").unwrap();
        let table = decode("units", &std::fs::read(path).unwrap()).unwrap();
        assert_eq!(
            (table.minor, table.entries, table.fields.len()),
            (4, 263, 57)
        );
        assert_eq!(table.value(8, 261), Some(120 * 256));
        assert_eq!(table.value(8, 262), Some(90 * 256));
        assert_eq!(table.value(27, 261), Some(3));
        assert_eq!(table.value(27, 262), Some(5));
        assert_eq!(table.value(38, 261), None);
        assert_eq!(table.component(38, 261, 3), table.component(38, 0, 3));
        println!("roster 1.4 rows 261 and 262");
    }
}

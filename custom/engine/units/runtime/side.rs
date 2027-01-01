//! Owned extended arrays for the x64 runtime. No game memory or publication.
//! Layout follows bw_dat::game and samase_scarf::dat::game. The two special
//! DAT globals (field 0xff) occupy local slots 15 and 16. GRP and overlay
//! words are opaque little-endian data and are never resolved here.
#![forbid(unsafe_code)]

const UNITS: usize = 228;
const UPGRADES: usize = 61;
const TECH: usize = 44;
const SPRITES: usize = 517;
const IMAGES: usize = 999;
const PLAYERS: usize = 12;
const AI_PLAYERS: usize = 8;

pub struct Storage {
    tables: [Table; 18],
}

struct Table {
    // Fixed after allocation. Only the aligned payload is exposed.
    backing: Box<[u8]>,
    start: usize,
    rows: usize,
    lanes: usize,
    width: usize,
    packed: bool,
}

impl Table {
    // Dimensions have already been bounded to u16 rows, 12 lanes, 8 bytes.
    fn new(rows: usize, lanes: usize, width: usize, packed: bool) -> Self {
        let groups = if packed { rows.div_ceil(8) } else { rows };
        let len = groups * lanes * width;
        let backing = vec![0; len + 7].into_boxed_slice();
        // Only query the finished allocation's alignment. All access,
        // including skipping leading padding, uses safe slice indexing.
        let start = backing.as_ptr().align_offset(8);
        Self {
            backing,
            start,
            rows,
            lanes,
            width,
            packed,
        }
    }

    fn range(&self) -> std::ops::Range<usize> {
        self.start..self.start + (self.backing.len() - 7)
    }

    fn offset(&self, row: usize, lane: usize) -> Option<usize> {
        if row >= self.rows || lane >= self.lanes {
            return None;
        }
        let group = if self.packed { row / 8 } else { row };
        Some(self.start + (group * self.lanes + lane) * self.width)
    }
}

impl Storage {
    /// Counts include any reserved rows, including unit IDs 228 through 260.
    pub fn new(
        units: usize,
        upgrades: usize,
        tech: usize,
        sprites: usize,
        images: usize,
    ) -> Result<Self, String> {
        for (name, count, min) in [
            ("units", units, UNITS),
            ("upgrades", upgrades, UPGRADES),
            ("tech", tech, TECH),
            ("sprites", sprites, SPRITES),
            ("images", images, IMAGES),
        ] {
            if !(min..=u16::MAX as usize).contains(&count) {
                return Err(format!(
                    "invalid {name} count {count}, expected {min}..=65535"
                ));
            }
        }
        let players = |rows, width| Table::new(rows, PLAYERS, width, false);
        let tables = [
            players(upgrades, 1),                   // 0 level
            players(upgrades, 1),                   // 1 limit
            players(tech, 1),                       // 2 researched
            players(tech, 1),                       // 3 available
            Table::new(upgrades, PLAYERS, 1, true), // 4 in progress
            Table::new(tech, PLAYERS, 1, true),     // 5 in progress
            players(units, 1),                      // 6 available
            players(units, 4),                      // 7 count
            players(units, 4),                      // 8 completed
            players(units, 4),                      // 9 kills
            players(units, 4),                      // 10 deaths
            Table::new(units, 2, 4, false),         // 11 strength (air, ground)
            players(units, 1),                      // 12 AI build limits
            players(units, 4),                      // 13 trigger count
            players(units, 4),                      // 14 trigger completed
            Table::new(sprites, 1, 1, false),       // 15 vision sync
            Table::new(images, 1, 8, false),        // 16 GRPs
            Table::new(images, 6, 8, false),        // 17 overlays, shield last
        ];
        Ok(Self { tables })
    }

    pub fn bytes(&self, id: usize) -> Option<&[u8]> {
        let t = self.tables.get(id)?;
        Some(&t.backing[t.range()])
    }

    pub fn bytes_mut(&mut self, id: usize) -> Option<&mut [u8]> {
        let t = self.tables.get_mut(id)?;
        let range = t.range();
        Some(&mut t.backing[range])
    }

    fn offset(&self, id: usize, row: usize, lane: usize) -> Option<usize> {
        if (6..=14).contains(&id) && (UNITS..261).contains(&row) {
            return None;
        }
        self.tables.get(id)?.offset(row, lane)
    }

    /// Row is always a logical ID, even for bit-packed progress.
    /// Lane is a zero-based player, strength plane, overlay or zero.
    pub fn read(&self, id: usize, row: usize, lane: usize) -> Option<u64> {
        let pos = self.offset(id, row, lane)?;
        let t = &self.tables[id];
        if t.packed {
            return Some(u64::from((t.backing[pos] >> (row % 8)) & 1));
        }
        let mut bytes = [0; 8];
        bytes[..t.width].copy_from_slice(&t.backing[pos..pos + t.width]);
        Some(u64::from_le_bytes(bytes))
    }

    /// Reject truncation and out-of-range coordinates before changing state.
    pub fn write(&mut self, id: usize, row: usize, lane: usize, value: u64) -> Result<(), String> {
        let pos = self
            .offset(id, row, lane)
            .ok_or_else(|| format!("invalid array {id} row {row} lane {lane}"))?;
        let t = &mut self.tables[id];
        let bits = if t.packed { 1 } else { t.width * 8 };
        if value > (u64::MAX >> (64 - bits)) {
            return Err(format!("value does not fit array {id} ({bits} bits)"));
        }
        if t.packed {
            let mask = 1 << (row % 8);
            t.backing[pos] = (t.backing[pos] & !mask) | if value == 0 { 0 } else { mask };
        } else {
            t.backing[pos..pos + t.width].copy_from_slice(&value.to_le_bytes()[..t.width]);
        }
        Ok(())
    }

    /// Replace classic entries only. Inputs are tightly packed little-endian
    /// slices. For levels/availability join SC then BW player-major blocks.
    /// For AI concatenate eight build-limit rows. For overlays concatenate
    /// five image planes then the shield plane. Counts are unit-major.
    pub fn import_classic(&mut self, id: usize, source: &[u8]) -> Result<(), String> {
        let t = self
            .tables
            .get_mut(id)
            .ok_or_else(|| format!("invalid array {id}"))?;
        let width = t.width;
        let lanes = t.lanes;
        let rows = match id {
            0 | 1 | 4 => UPGRADES,
            2 | 3 | 5 => TECH,
            6..=14 => UNITS,
            15 => SPRITES,
            _ => IMAGES,
        };
        let groups = if t.packed { rows.div_ceil(8) } else { rows };
        let src_lanes = if id == 12 { AI_PLAYERS } else { lanes };
        let expected = groups * src_lanes * width;
        if source.len() != expected {
            return Err(format!(
                "array {id} needs {expected} classic bytes, got {}",
                source.len()
            ));
        }

        let range = t.range();
        let dest = &mut t.backing[range];
        match id {
            0..=3 => {
                let sc = if id < 2 { 46 } else { 24 };
                let (base, expansion) = source.split_at(sc * PLAYERS);
                transpose(base, &mut dest[..base.len()], sc, PLAYERS, 1);
                transpose(expansion, &mut dest[base.len()..], rows - sc, PLAYERS, 1);
            }
            4 | 5 => {
                // The final byte may already hold progress for new IDs.
                for group in 0..groups {
                    let mask = u8::MAX >> (8 - (rows - group * 8).min(8));
                    for player in 0..PLAYERS {
                        let byte = &mut dest[group * PLAYERS + player];
                        *byte = (*byte & !mask) | (source[player * groups + group] & mask);
                    }
                }
            }
            6 | 11 | 12 | 17 => {
                if id == 12 {
                    dest[..rows * lanes].fill(0);
                }
                transpose(source, dest, rows, lanes, width);
            }
            _ => dest[..expected].copy_from_slice(source),
        }
        Ok(())
    }
}

// Source [lane][row] to destination [row][lane]. AI has eight populated lanes.
fn transpose(source: &[u8], dest: &mut [u8], rows: usize, lanes: usize, width: usize) {
    for (lane, plane) in source.chunks_exact(rows * width).enumerate() {
        for (row, bytes) in plane.chunks_exact(width).enumerate() {
            let pos = (row * lanes + lane) * width;
            dest[pos..pos + width].copy_from_slice(bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn expanded() -> Storage {
        Storage::new(262, 65, 49, 519, 1001).unwrap()
    }

    #[test]
    fn all_payloads_are_zeroed_aligned_exact_and_stable() {
        let mut s = expanded();
        let lengths = [
            65 * 12,
            65 * 12,
            49 * 12,
            49 * 12,
            9 * 12,
            7 * 12,
            262 * 12,
            262 * 48,
            262 * 48,
            262 * 48,
            262 * 48,
            262 * 8,
            262 * 12,
            262 * 48,
            262 * 48,
            519,
            1001 * 8,
            1001 * 48,
        ];
        for (id, len) in lengths.into_iter().enumerate() {
            let data = s.bytes(id).unwrap();
            assert_eq!(data.len(), len);
            assert!(data.iter().all(|&x| x == 0));
            let base = data.as_ptr();
            assert_eq!(base.align_offset(8), 0);
            let data = s.bytes_mut(id).unwrap();
            assert_eq!(data.as_ptr(), base);
            data[len - 1] = 33;
            assert_eq!(s.bytes(id).unwrap()[len - 1], 33);
        }
        assert!(s.bytes(18).is_none());
        assert!(s.bytes_mut(usize::MAX).is_none());
    }

    #[test]
    fn unit_261_does_not_alias_5_or_any_other_table() {
        let mut s = expanded();
        for id in [7, 8, 9, 10, 13, 14] {
            let mut classic = vec![0; 228 * 12 * 4];
            let old = (5 * 12 + 11) * 4;
            classic[old..old + 4].copy_from_slice(&123456u32.to_le_bytes());
            let value = 0xaabbcc00 + id as u64;
            s.write(id, 261, 11, value).unwrap();
            s.import_classic(id, &classic).unwrap();
            assert_eq!(s.read(id, 5, 11), Some(123456));
            assert_eq!(s.read(id, 261, 11), Some(value));
            assert_eq!(s.read(id, 261, 10), Some(0));
            assert_eq!(
                &s.bytes(id).unwrap()[(261 * 12 + 11) * 4..],
                &[id as u8, 0xcc, 0xbb, 0xaa]
            );
        }
        s.write(10, 261, 11, 0).unwrap();
        assert_eq!(s.read(9, 261, 11), Some(0xaabbcc09));
        assert_eq!(s.read(10, 5, 11), Some(123456));
    }

    #[test]
    fn classic_players_and_strength_planes_are_transposed() {
        let mut s = expanded();
        for (id, players) in [(6, 12), (12, 8)] {
            let mut classic = vec![0; 228 * players];
            classic[227 + (players - 1) * 228] = 27;
            s.write(id, 261, 2, 8).unwrap();
            s.import_classic(id, &classic).unwrap();
            assert_eq!(s.read(id, 227, players - 1), Some(27));
            assert_eq!(s.bytes(id).unwrap()[227 * 12 + players - 1], 27);
            assert_eq!(s.read(id, 261, 2), Some(8));
        }
        assert_eq!(s.read(12, 227, 8), Some(0));
        let mut strength = vec![0; 2 * 228 * 4];
        strength[5 * 4] = 23;
        strength[(228 + 5) * 4 + 1] = 5;
        s.import_classic(11, &strength).unwrap();
        assert_eq!(s.read(11, 5, 0), Some(23));
        assert_eq!(s.read(11, 5, 1), Some(1280));
        assert_eq!(s.read(11, 5, 2), None);
    }

    #[test]
    fn expansion_ids_follow_two_separate_player_major_blocks() {
        let mut s = expanded();
        for (id, sc, bw) in [(0, 46, 15), (1, 46, 15), (2, 24, 20), (3, 24, 20)] {
            let mut classic = vec![0; 12 * (sc + bw)];
            classic[4 * sc - 1] = 7;
            classic[12 * sc + 3 * bw] = 8;
            classic[12 * (sc + bw) - 1] = 9;
            s.import_classic(id, &classic).unwrap();
            assert_eq!(s.read(id, sc - 1, 3), Some(7));
            assert_eq!(s.read(id, sc, 3), Some(8));
            assert_eq!(s.read(id, sc + bw - 1, 11), Some(9));
            assert_eq!(s.read(id, sc + bw, 11), Some(0));
        }
    }

    #[test]
    fn progress_import_keeps_extended_neighbors_and_discards_unused_input_bits() {
        let mut s = expanded();
        for (id, rows, groups) in [(4, 61, 8), (5, 44, 6)] {
            let mut classic = vec![0; groups * 12];
            classic[3 * groups - 1] = 0xff;
            s.write(id, rows + 1, 2, 1).unwrap();
            s.import_classic(id, &classic).unwrap();
            assert_eq!(s.read(id, rows - 1, 2), Some(1));
            assert_eq!(s.read(id, rows, 2), Some(0));
            assert_eq!(s.read(id, rows + 1, 2), Some(1));
            assert_eq!(s.read(id, rows - 1, 1), Some(0));
            s.write(id, rows - 1, 2, 0).unwrap();
            assert_eq!(s.read(id, rows - 2, 2), Some(1));
            s.write(id, groups * 8, 11, 1).unwrap();
            assert_eq!(s.bytes(id).unwrap()[groups * 12 + 11], 1);
            assert_eq!(s.read(id, groups * 8 + 1, 11), None);
        }
    }

    #[test]
    fn sprite_sync_and_opaque_x64_words_include_shields() {
        let mut s = expanded();
        s.import_classic(15, &[1; 517]).unwrap();
        assert_eq!(s.read(15, 516, 0), Some(1));
        assert_eq!(s.read(15, 517, 0), Some(0));
        for (id, planes) in [(16, 1), (17, 6)] {
            let mut classic = vec![0; 999 * planes * 8];
            for plane in 0..planes {
                let start = (plane * 999 + 8) * 8;
                classic[start..start + 8].copy_from_slice(&(u64::MAX - plane as u64).to_le_bytes());
            }
            s.import_classic(id, &classic).unwrap();
            for plane in 0..planes {
                assert_eq!(s.read(id, 8, plane), Some(u64::MAX - plane as u64));
                assert_eq!(s.read(id, 999, plane), Some(0));
            }
            assert_eq!(s.read(id, 8, planes), None);
        }
    }

    #[test]
    fn invalid_shapes_indices_values_and_imports_leave_state_intact() {
        let stock = [228, 61, 44, 517, 999];
        for i in 0..5 {
            for bad in [stock[i] - 1, 65_536, usize::MAX] {
                let mut counts = stock;
                counts[i] = bad;
                let [u, a, t, s, m] = counts;
                assert!(Storage::new(u, a, t, s, m).is_err());
            }
        }
        let mut s = expanded();
        for (id, row, lane) in [
            (6, 228, 0),
            (10, 260, 0),
            (11, 262, 0),
            (17, 0, 6),
            (18, 0, 0),
            (1, usize::MAX, 0),
            (1, 0, 12),
        ] {
            assert_eq!(s.read(id, row, lane), None);
            assert!(s.write(id, row, lane, 1).is_err());
        }
        for (id, overflow) in [(4, 2), (6, 256), (10, 1u64 << 32)] {
            s.write(id, 5, 1, 1).unwrap();
            assert!(s.write(id, 5, 1, overflow).is_err());
            assert_eq!(s.read(id, 5, 1), Some(1));
        }
        let lengths = [
            732, 732, 528, 528, 96, 72, 2736, 10944, 10944, 10944, 10944, 1824, 1824, 10944, 10944,
            517, 7992, 47952,
        ];
        for (id, length) in lengths.into_iter().enumerate() {
            let before = s.bytes(id).unwrap().to_vec();
            assert!(s.import_classic(id, &vec![2; length - 1]).is_err());
            assert!(s.import_classic(id, &vec![2; length + 1]).is_err());
            assert_eq!(s.bytes(id).unwrap(), before);
        }
        assert!(s.import_classic(18, &[]).is_err());
    }
}

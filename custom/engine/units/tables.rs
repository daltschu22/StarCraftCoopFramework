//! Private unit table expansion. No engine writes, FFI, address math or assets.
//! Input is the classic field-major file and a typed snapshot of stock state.
//! The result is an owned model for checking layouts, never a replacement DAT.
#![forbid(unsafe_code)]

pub const STOCK: usize = 228;
// bw_dat::UnitId::optional excludes NONE through 260 inclusive.
pub const FIRST_NEW: u16 = 261;
const FILE_SIZE: usize = 19_876;
const PLAYERS: usize = 12;
const AI_PLAYERS: usize = 8;
pub(crate) const WIDTHS: [usize; 54] = [
    1, 2, 2, 2, 4, 1, 1, 2, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 4, 1, 1, 1, 1, 1, 1, 2, 2, 2,
    2, 2, 2, 2, 4, 4, 8, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 2, 2, 2, 1, 2,
];

pub(crate) fn stock_range(field: usize) -> std::ops::Range<usize> {
    // Building-only infestation and addon placement, then infantry voice ranges.
    match field {
        3 | 37 => 106..202,
        29 | 32..=35 => 0..106,
        _ => 0..STOCK,
    }
}

#[derive(Clone, Copy)]
pub struct NewUnit {
    pub id: u16,
    pub template: u16,
    pub hit_points_256: u32,
    pub armor: u8,
}

// Keep the native field widths, including every byte of a dimension rectangle.
enum Column {
    Byte(Vec<u8>),
    Word(Vec<u16>),
    Dword(Vec<u32>),
    Rect(Vec<u64>),
}

impl Column {
    fn decode(field: usize, bytes: &[u8], rows: usize, additions: &[NewUnit]) -> Self {
        macro_rules! unpack {
            ($variant:ident, $ty:ty) => {{
                let mut out = vec![0; rows];
                let width = size_of::<$ty>();
                for (id, item) in stock_range(field).zip(bytes.chunks_exact(width)) {
                    out[id] = <$ty>::from_le_bytes(item.try_into().expect("fixed width"));
                }
                for unit in additions {
                    out[usize::from(unit.id)] = out[usize::from(unit.template)];
                }
                Column::$variant(out)
            }};
        }
        match WIDTHS[field] {
            1 => unpack!(Byte, u8),
            2 => unpack!(Word, u16),
            4 => unpack!(Dword, u32),
            8 => unpack!(Rect, u64),
            _ => unreachable!("constant layout"),
        }
    }

    fn get(&self, id: usize) -> u64 {
        match self {
            Self::Byte(data) => data[id].into(),
            Self::Word(data) => data[id].into(),
            Self::Dword(data) => data[id].into(),
            Self::Rect(data) => data[id],
        }
    }
}

type Counts = [u32; PLAYERS];

// An explicit typed input contract, independent of engine struct layout.
// Trigger caches must be supplied in logical unit/player order.
pub struct StockState<'a> {
    pub available: &'a [[u8; STOCK]; PLAYERS],
    pub all: &'a [Counts; STOCK],
    pub completed: &'a [Counts; STOCK],
    pub kills: &'a [Counts; STOCK],
    pub deaths: &'a [Counts; STOCK],
    pub strength: &'a [[u32; STOCK]; 2],
    pub ai_limits: &'a [[u8; STOCK]; AI_PLAYERS],
    pub trigger_all: &'a [Counts; STOCK],
    pub trigger_completed: &'a [Counts; STOCK],
}

// Pinned dat/game.rs extended arrays 6..=14. No pointer table is installed.
// Rows for the reserved range and new IDs start entirely unavailable and empty.
pub struct SideTables {
    pub available: Vec<[u8; PLAYERS]>,
    pub all: Vec<Counts>,
    pub completed: Vec<Counts>,
    pub kills: Vec<Counts>,
    pub deaths: Vec<Counts>,
    pub strength: Vec<[u32; 2]>,
    pub ai_limits: Vec<[u8; PLAYERS]>,
    pub trigger_all: Vec<Counts>,
    pub trigger_completed: Vec<Counts>,
}

impl SideTables {
    fn from_stock(s: StockState<'_>, rows: usize) -> Self {
        let counts = |src: &[Counts; STOCK]| {
            let mut out = src.to_vec();
            out.resize(rows, [0; PLAYERS]);
            out
        };
        let mut available = vec![[0; PLAYERS]; rows];
        let mut strength = vec![[0; 2]; rows];
        let mut ai_limits = vec![[0; PLAYERS]; rows];
        for id in 0..STOCK {
            available[id] = std::array::from_fn(|p| s.available[p][id]);
            strength[id] = std::array::from_fn(|k| s.strength[k][id]);
            for p in 0..AI_PLAYERS {
                ai_limits[id][p] = s.ai_limits[p][id];
            }
        }
        Self {
            available,
            all: counts(s.all),
            completed: counts(s.completed),
            kills: counts(s.kills),
            deaths: counts(s.deaths),
            strength,
            ai_limits,
            trigger_all: counts(s.trigger_all),
            trigger_completed: counts(s.trigger_completed),
        }
    }
}

pub struct Expanded {
    rows: usize,
    columns: Vec<Column>,
    pub side: SideTables,
}

impl Expanded {
    pub fn rows(&self) -> usize {
        self.rows
    }

    pub fn value(&self, id: u16, field: usize) -> Option<u64> {
        let i = usize::from(id);
        if i >= self.rows || (i >= STOCK && id < FIRST_NEW) {
            return None;
        }
        Some(self.columns.get(field)?.get(i))
    }

    pub fn stock_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(FILE_SIZE);
        for (field, column) in self.columns.iter().enumerate() {
            for id in stock_range(field) {
                out.extend_from_slice(&column.get(id).to_le_bytes()[..WIDTHS[field]]);
            }
        }
        out
    }
}

pub fn expand(
    classic: &[u8],
    state: StockState<'_>,
    additions: &[NewUnit],
) -> Result<Expanded, &'static str> {
    if classic.len() != FILE_SIZE {
        return Err("Expected classic units.dat");
    }
    if additions.is_empty() || additions.len() > usize::from(u16::MAX - FIRST_NEW) {
        return Err("Expected new rows below the 0xffff sentinel");
    }
    for (i, unit) in additions.iter().enumerate() {
        if usize::from(unit.id) != usize::from(FIRST_NEW) + i {
            return Err("Use consecutive unit IDs from 261");
        }
        if unit.template >= 106 || !(1..=i32::MAX as u32).contains(&unit.hit_points_256) {
            return Err("Expected a mobile template and positive signed HP");
        }
    }

    let rows = usize::from(FIRST_NEW) + additions.len();
    let mut columns = Vec::with_capacity(WIDTHS.len());
    let mut cursor = 0;
    for (field, width) in WIDTHS.into_iter().enumerate() {
        let end = cursor + stock_range(field).len() * width;
        let bytes = classic.get(cursor..end).ok_or("Truncated field")?;
        columns.push(Column::decode(field, bytes, rows, additions));
        cursor = end;
    }
    if cursor != classic.len() {
        return Err("Unexpected field layout");
    }
    for unit in additions {
        let id = usize::from(unit.id);
        let field = |index: usize| columns[index].get(id);
        // This offline slice models a single-body fighter with stock commands.
        if field(0) >= 209 || field(1) != 228 || field(2) != 228 || field(22) & 0x81b != 0 {
            return Err("Expected a single-body combat template");
        }
        if (12..=16).any(|i| field(i) >= 189) {
            return Err("Missing stock order");
        }
        if field(17) > 130 || field(19) > 130 || (field(17) == 130 && field(19) == 130) {
            return Err("Expected a stock combat weapon");
        }
        if let Column::Dword(hp) = &mut columns[8] {
            hp[id] = unit.hit_points_256;
        }
        if let Column::Byte(armor) = &mut columns[27] {
            armor[id] = unit.armor;
        }
    }
    Ok(Expanded {
        rows,
        columns,
        side: SideTables::from_stock(state, rows),
    })
}

// Read only valid stock indices. Snapshot the five typed per-player tables
// before expansion and re-read all 13,680 entries after private mutations.
pub fn verify_copy(
    classic: &[u8],
    mut read: impl FnMut(u8, u16) -> (bool, u32, u32, u32, u32),
) -> Result<(), &'static str> {
    let mut available = [[0; STOCK]; PLAYERS];
    let mut counts = vec![[[0; PLAYERS]; STOCK]; 4];
    for id in 0..STOCK {
        for (p, slots) in available.iter_mut().enumerate() {
            let (enabled, all, completed, kills, deaths) = read(p as u8, id as u16);
            slots[id] = u8::from(enabled);
            counts[0][id][p] = all;
            counts[1][id][p] = completed;
            counts[2][id][p] = kills;
            counts[3][id][p] = deaths;
        }
    }
    let state = StockState {
        available: &available,
        all: &counts[0],
        completed: &counts[1],
        kills: &counts[2],
        deaths: &counts[3],
        strength: &[[0; STOCK]; 2],
        ai_limits: &[[0; STOCK]; AI_PLAYERS],
        trigger_all: &[[0; PLAYERS]; STOCK],
        trigger_completed: &[[0; PLAYERS]; STOCK],
    };
    let first = NewUnit {
        id: FIRST_NEW,
        template: 0,
        hit_points_256: 120 * 256,
        armor: 3,
    };
    let second = NewUnit {
        id: FIRST_NEW + 1,
        hit_points_256: 90 * 256,
        armor: 5,
        ..first
    };
    let mut copy = expand(classic, state, &[first, second])?;
    if copy.rows() != 263
        || copy.stock_bytes() != classic
        || (228..FIRST_NEW).any(|id| copy.value(id, 0).is_some())
        || copy.value(263, 0).is_some()
    {
        return Err("stock-or-bounds");
    }
    for unit in [first, second] {
        for field in 0..WIDTHS.len() {
            let expected = match field {
                8 => Some(u64::from(unit.hit_points_256)),
                27 => Some(u64::from(unit.armor)),
                _ => copy.value(unit.template, field),
            };
            if copy.value(unit.id, field) != expected {
                return Err("new-row");
            }
        }
    }
    let i = usize::from(first.id);
    let side = &mut copy.side;
    for id in STOCK..copy.rows {
        if side.available[id] != [0; PLAYERS]
            || side.all[id] != [0; PLAYERS]
            || side.completed[id] != [0; PLAYERS]
            || side.kills[id] != [0; PLAYERS]
            || side.deaths[id] != [0; PLAYERS]
        {
            return Err("unexpected-extra-counts");
        }
    }
    side.all[i][0] = 1;
    for id in 0..STOCK {
        for (p, slots) in available.iter().enumerate() {
            let before = (
                slots[id] != 0,
                counts[0][id][p],
                counts[1][id][p],
                counts[2][id][p],
                counts[3][id][p],
            );
            let after = (
                side.available[id][p] != 0,
                side.all[id][p],
                side.completed[id][p],
                side.kills[id][p],
                side.deaths[id][p],
            );
            if before != after || after != read(p as u8, id as u16) {
                return Err("stock-side-changed");
            }
        }
    }
    if side.all[i + 1][0] != 0
        || side.all[i][1] != 0
        || side.completed[i][0] != 0
        || side.kills[i][0] != 0
        || side.deaths[i][0] != 0
        || side.available[i][0] != 0
        || side.ai_limits[i][0] != 0
        || side.trigger_all[i][0] != 0
        || side.trigger_completed[i][0] != 0
        || side.strength[i] != [0; 2]
    {
        return Err("side-array-alias");
    }
    Ok(())
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;

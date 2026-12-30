//! A pose is resolved against a bounded, checked animation directory.
//! A script can request a number, never a raw byte offset or opcode.
use super::{Effects, MAX_WRITES, Units, number, units::id};
use mlua::{Error, Result, Scope, Table, Value};
use serde::Serialize;
use std::{
    cell::RefCell,
    collections::{BTreeMap, BTreeSet},
};

pub const ISCRIPT: &str = "scripts/iscript.bin";
pub const ISCRIPT_SD: &str = "sd/scripts/iscript.bin";
const LIMIT: usize = 65536;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Pose {
    pub animation: u8,
    pub script: u16,
    #[serde(skip)]
    pub header: u16,
    #[serde(skip)]
    pub pos: u16,
}
struct Entry {
    header: u16,
    starts: Vec<u16>,
}
pub struct Animations {
    scripts: BTreeMap<u16, Entry>,
    headers: BTreeMap<u16, u16>,
    skipped: BTreeSet<u16>,
}

fn word(data: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(data.get(i..i + 2)?.try_into().ok()?))
}

impl Animations {
    /// Installed game data must use the known layout throughout.
    pub fn parse(data: &[u8]) -> Result<Self> {
        Self::checked(data, false)
            .ok_or_else(|| Error::runtime("Invalid iscript.bin animation table or start offset"))
    }

    /// Packs can also contain private lookup tables. Ignore only entries
    /// with an unknown layout. Never interpret their payload as offsets.
    pub fn parse_pack(data: &[u8]) -> Result<Self> {
        Self::checked(data, true)
            .ok_or_else(|| Error::runtime("Invalid iscript.bin animation table or start offset"))
    }

    pub fn skipped(&self) -> &BTreeSet<u16> {
        &self.skipped
    }

    pub fn warning(&self) -> Option<String> {
        let n = self.skipped.len();
        if n == 0 {
            return None;
        }
        let mut ids = self
            .skipped
            .iter()
            .take(12)
            .map(u16::to_string)
            .collect::<Vec<_>>()
            .join(", ");
        if n > 12 {
            ids.push_str(", ...");
        }
        Some(format!(
            "game.play skipped {n} unsupported iscript.bin entries ({ids})."
        ))
    }

    fn checked(data: &[u8], allow_custom: bool) -> Option<Self> {
        if data.len() > LIMIT {
            return None;
        }
        let directory = word(data, 0)? as usize;
        let mut cursor = directory;
        let mut scripts = BTreeMap::new();
        let mut headers = BTreeMap::new();
        let mut skipped = BTreeSet::new();
        let mut reserved = vec![false; directory];
        reserved.get_mut(..2)?.fill(true);
        while scripts.len() + skipped.len() <= 4096 {
            let id = word(data, cursor)?;
            let header = word(data, cursor + 2)?;
            cursor += 4;
            if id == u16::MAX {
                if header != 0 || scripts.is_empty() {
                    return None;
                }
                for entry in scripts.values() {
                    let entry: &Entry = entry;
                    for &start in &entry.starts {
                        if start != 0
                            && (*reserved.get(start as usize)? || *data.get(start as usize)? > 0x44)
                        {
                            return None;
                        }
                    }
                }
                return Some(Self {
                    scripts,
                    headers,
                    skipped,
                });
            }
            if scripts.contains_key(&id) || skipped.contains(&id) {
                return None;
            }
            let p = header as usize;
            // Even skipped rows need a distinct, in-bounds header. Keep
            // those bytes off limits to every standard animation start.
            let prefix = data.get(p..p + 8)?;
            // SCPE types encode the size of the animation array, not
            // necessarily the index of the last nonzero animation.
            let count = match (&prefix[..4], word(prefix, 4)?, word(prefix, 6)?) {
                (b"SCPE", 0 | 1, 0) => 2,
                (b"SCPE", 2, 0) => 4,
                (b"SCPE", 12 | 13, 0) => 14,
                (b"SCPE", 14 | 15, 0) => 16,
                (b"SCPE", 20 | 21, 0) => 22,
                (b"SCPE", 23, 0) => 24,
                (b"SCPE", 24, 0) => 26,
                (b"SCPE", 26 | 27, 0) => 28,
                _ if allow_custom => 0,
                _ => return None,
            };
            let h = reserved.get_mut(p..p + 8 + 2 * count)?;
            if h.iter().any(|v| *v) {
                return None;
            }
            h.fill(true);
            if count == 0 {
                skipped.insert(id);
                continue;
            }
            let starts = (0..count)
                .map(|i| word(data, p + 8 + i * 2))
                .collect::<Option<Vec<_>>>()?;
            scripts.insert(id, Entry { header, starts });
            headers.insert(header, id);
        }
        None
    }
    pub fn entry(&self, header: u16) -> Option<u16> {
        self.headers.get(&header).copied()
    }
    pub fn pose(&self, original: u16, script: Option<u16>, animation: u8) -> Option<Pose> {
        let script = script.unwrap_or(original);
        let entry = self.scripts.get(&script)?;
        // Subsequent engine actions can select another animation from the
        // new script. Never replace a long table with a shorter one.
        if entry.starts.len() < self.scripts.get(&original)?.starts.len() {
            return None;
        }
        let pos = *entry.starts.get(animation as usize)?;
        (pos != 0).then_some(Pose {
            animation,
            script,
            header: entry.header,
            pos,
        })
    }
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    units: &'s Units,
    animations: Option<&'s Animations>,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    game.set(
        "play",
        scope.create_function(move |_, (key, animation, entry): (Value, Value, Value)| {
            let key = id(key)?;
            let anim = number(animation, 0, 27, "animation")? as u8;
            let entry = if entry.is_nil() {
                None
            } else {
                Some(number(entry, 0, 65534, "animation script")? as u16)
            };
            let mut e = effects.borrow_mut();
            let Some(u) = units.get(&key) else {
                return Ok(false);
            };
            if u.invincible || e.endings.contains_key(&key) {
                return Ok(false);
            }
            let table = animations.ok_or_else(|| {
                Error::runtime("Supply --iscript and a fixture script number to rehearse game.play")
            })?;
            let Some(pose) = u.script.and_then(|id| table.pose(id, entry, anim)) else {
                return Ok(false);
            };
            if e.unit_writes.len() >= MAX_WRITES && !e.unit_writes.contains_key(&key) {
                return Err(Error::runtime("Too many unit changes in one frame"));
            }
            e.unit_writes.entry(key).or_default().pose = Some(pose);
            Ok(true)
        })?,
    )
}

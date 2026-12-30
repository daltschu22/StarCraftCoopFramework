//! A pose is resolved against a bounded, checked animation directory.
//! A script can request a number, never a raw byte offset or opcode.
use super::{Effects, MAX_WRITES, Units, number, units::id};
use mlua::{Error, Result, Scope, Table, Value};
use serde::Serialize;
use std::{cell::RefCell, collections::BTreeMap};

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
}

fn word(data: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(data.get(i..i + 2)?.try_into().ok()?))
}

impl Animations {
    pub fn parse(data: &[u8]) -> Result<Self> {
        Self::checked(data)
            .ok_or_else(|| Error::runtime("Invalid iscript.bin animation table or start offset"))
    }
    fn checked(data: &[u8]) -> Option<Self> {
        if data.len() > LIMIT {
            return None;
        }
        let directory = word(data, 0)? as usize;
        let mut cursor = directory;
        let mut scripts = BTreeMap::new();
        let mut headers = BTreeMap::new();
        let mut reserved = vec![false; directory];
        reserved.get_mut(..2)?.fill(true);
        while scripts.len() <= 4096 {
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
                return Some(Self { scripts, headers });
            }
            let p = header as usize;
            if data.get(p..p + 4)? != b"SCPE" || word(data, p + 6)? != 0 {
                return None;
            }
            // SCPE types encode the size of the animation array, not
            // necessarily the index of the last nonzero animation.
            let count = match word(data, p + 4)? {
                0 | 1 => 2,
                2 => 4,
                12 | 13 => 14,
                14 | 15 => 16,
                20 | 21 => 22,
                23 => 24,
                24 => 26,
                26 | 27 => 28,
                _ => return None,
            };
            let h = reserved.get_mut(p..p + 8 + 2 * count)?;
            if h.iter().any(|v| *v) {
                return None;
            }
            h.fill(true);
            let starts = (0..count)
                .map(|i| word(data, p + 8 + i * 2))
                .collect::<Option<Vec<_>>>()?;
            if scripts.insert(id, Entry { header, starts }).is_some() {
                return None;
            }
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

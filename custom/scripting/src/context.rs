//! Mission inputs belong to the shared setup. They never depend on which
//! machine is hosting or on display settings.
use super::{Document, Script};
use mlua::{Error, Result, Table};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Variant {
    pub mission: String,
    pub difficulty: String,
    pub hash: String,
}

fn valid_mission(s: &str) -> bool {
    s.len() == 3 && s.starts_with('C') && s[1..].bytes().all(|b| b.is_ascii_digit()) && s != "C00"
}

impl Document {
    pub(super) fn check_variants(&self) -> Result<()> {
        if self.variants.len() > 198 {
            return Err(Error::runtime("Too many mission variants"));
        }
        let mut seen = std::collections::BTreeSet::new();
        let mut keys = std::collections::BTreeSet::new();
        for v in &self.variants {
            if !valid_mission(&v.mission)
                || !matches!(v.difficulty.as_str(), "regular" | "easy")
                || v.hash.len() != 64
                || !v
                    .hash
                    .bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
                || !seen.insert((&v.mission, &v.hash))
                || !keys.insert((&v.mission, &v.difficulty))
            {
                return Err(Error::runtime("Invalid or ambiguous mission variant"));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Context {
    pub mission: String,
    pub difficulty: String,
    pub humans: Vec<u8>,
    pub width: u16,
    pub height: u16,
}

impl Default for Context {
    fn default() -> Self {
        Self {
            mission: "C01".into(),
            difficulty: "regular".into(),
            humans: vec![1, 2],
            width: 8192,
            height: 8192,
        }
    }
}

impl Context {
    pub(super) fn info(&self, lua: &mlua::Lua) -> Result<Table> {
        let t = lua.create_table_with_capacity(0, 4)?;
        t.raw_set("mission", self.mission.as_str())?;
        t.raw_set("difficulty", self.difficulty.as_str())?;
        t.raw_set(
            "humans",
            lua.create_sequence_from(self.humans.iter().copied())?,
        )?;
        t.raw_set("solo", self.humans.len() == 1)?;
        Ok(t)
    }
}

impl Script {
    pub fn needs(&self, key: &str) -> bool {
        self.requires.iter().any(|s| s == key)
    }
    pub fn context(&mut self, mut info: Context, staged_hash: Option<&str>) -> Result<()> {
        if self.last.is_some()
            || !valid_mission(&info.mission)
            || !(1..=2).contains(&info.humans.len())
            || info.humans.iter().any(|p| !(1..=8).contains(p))
            || (info.humans.len() == 2 && info.humans[0] == info.humans[1])
            || !(1..=8192).contains(&info.width)
            || !(1..=8192).contains(&info.height)
        {
            return Err(Error::runtime(
                "Invalid mission, player slots or map dimensions",
            ));
        }
        if let Some(hash) = staged_hash
            && !self.variants.is_empty()
        {
            let v = self
                .variants
                .iter()
                .find(|v| v.mission == info.mission && v.hash == hash)
                .ok_or_else(|| {
                    Error::runtime("Staged map does not match the script variant list")
                })?;
            if !info.difficulty.is_empty() && v.difficulty != info.difficulty {
                return Err(Error::runtime(
                    "Script and launcher disagree about difficulty",
                ));
            }
            info.difficulty.clone_from(&v.difficulty);
        }
        if info.difficulty.is_empty() && !self.needs("info") {
            info.difficulty = "regular".into()
        }
        if !matches!(info.difficulty.as_str(), "regular" | "easy") {
            return Err(Error::runtime(
                "Missing difficulty. Rebuild with the Script Kit or use a compatible launcher",
            ));
        }
        self.info = info;
        Ok(())
    }
}

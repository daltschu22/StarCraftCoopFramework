//! One format for the author tool and game. Capabilities are compatibility
//! hints. The launcher independently authenticates the selected client bytes.
use super::{Document, Effects, MAX_SOURCE};
use mlua::{Error, Function, Lua, Result, Scope, Table, Value, chunk::ChunkMode};
use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};

// Keep exactly one marker in the binary. The launcher and checker inspect
// the same record before offering an installed Lua client to either player.
macro_rules! capabilities {
    ($extra:literal) => {
        concat!("SCMOD_CAPS/1 diagnostics helpers modules soft-edits info hud world targeting orders appearance selection damage animations commands sound save stun-control partial-animations switches locations nearby barracks-vulture routing", $extra, ";")
    };
}
#[cfg(feature = "engine")]
pub const CAPABILITIES: &str = capabilities!(" engine-routes engine-pools engine-dat");
#[cfg(not(feature = "engine"))]
pub const CAPABILITIES: &str = capabilities!("");
pub const MAX_PROGRAM: usize = 256 * 1024;
pub const MAX_FILE: usize = 128 * 1024;
pub const DATA_PREFIX: &str = "scmod/data/";

pub fn name(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}
pub fn asset_name(s: &str, ext: &str) -> bool {
    s.strip_suffix(ext).is_some_and(name)
}

impl Document {
    pub fn needs(&self, cap: &str) -> bool {
        self.requires.iter().any(|s| s == cap)
    }
    pub fn validate(&self, length: usize) -> Result<()> {
        self.check_variants()?;
        self.check_cards()?;
        let mut seen = BTreeSet::new();
        let supported = CAPABILITIES
            .trim_end_matches(';')
            .split_ascii_whitespace()
            .skip(1);
        for key in &self.requires {
            if !supported.clone().any(|k| k == key) || !seen.insert(key) {
                return Err(Error::runtime("Unknown or repeated script capability"));
            }
        }
        if self.api != 1 || self.source.is_empty() {
            return Err(Error::runtime("Expected API 1 and Lua source"));
        }
        if self.sources.len() > 64
            || self.data.len() > 64
            || self.sources.iter().any(|(k, s)| !name(k) || s.is_empty())
            || self.data.iter().any(|k| !asset_name(k, ".json"))
        {
            return Err(Error::runtime("Invalid script module or data declaration"));
        }
        if !self.needs("modules") {
            if !self.sources.is_empty() || !self.data.is_empty() || self.source.len() > MAX_SOURCE {
                return Err(Error::runtime(
                    "Enable modules for imports, data or source larger than 64 KiB",
                ));
            }
            if length > 128 * 1024 && self.requires.is_empty() {
                return Err(Error::runtime("Script document exceeds 128 KiB"));
            }
        }
        if self.source.len() + self.sources.values().map(String::len).sum::<usize>() > MAX_PROGRAM {
            return Err(Error::runtime("Total script source exceeds 256 KiB"));
        }
        Ok(())
    }
}

// Lua has no file loader. All imports are compiled eagerly as text in the
// same restricted environment, then evaluated once on first use.
pub(super) fn modules(lua: &Lua, env: &Table, sources: BTreeMap<String, String>) -> Result<()> {
    let chunks = lua.create_table()?;
    for (k, s) in sources {
        let f: Function = lua
            .load(s)
            .set_mode(ChunkMode::Text)
            .set_name(format!("@{k}.lua"))
            .set_environment(env.clone())
            .into_function()?;
        chunks.raw_set(k, f)?;
    }
    let busy = lua.create_table()?;
    let cache = lua.create_table()?;
    env.set(
        "import",
        lua.create_function(move |_, key: Value| {
            let Value::String(key) = key else {
                return Err(Error::runtime("Import needs a declared name"));
            };
            let cached: Value = cache.raw_get(&key)?;
            if !cached.is_nil() {
                return Ok(cached);
            }
            let Some(f): Option<Function> = chunks.raw_get(&key)? else {
                return Err(Error::runtime("Undeclared module"));
            };
            if busy.raw_get::<bool>(&key)? {
                return Err(Error::runtime("Circular module import"));
            }
            busy.raw_set(&key, true)?;
            let module: Value = f.call(())?;
            if module.is_nil() {
                return Err(Error::runtime("A module must return a value"));
            }
            busy.raw_set(&key, false)?;
            cache.raw_set(key, module.clone())?;
            Ok(module)
        })?,
    )
}

pub(super) type Data = BTreeMap<String, serde_json::Value>;
pub(super) fn data<B: AsRef<[u8]>>(
    keys: Vec<String>,
    mut get: impl FnMut(&str) -> Option<B>,
) -> Result<Data> {
    let mut result = BTreeMap::new();
    let mut size = 0;
    let mut count = 0;
    for k in keys {
        let raw = get(&format!("{DATA_PREFIX}{k}")).ok_or_else(|| {
            Error::runtime(format!(
                "Missing declared JSON data assets/{DATA_PREFIX}{k}"
            ))
        })?;
        let raw = raw.as_ref();
        size += raw.len();
        if raw.len() > MAX_FILE || size > 512 * 1024 || result.contains_key(&k) {
            return Err(Error::runtime("Oversized or duplicate JSON data"));
        }
        let value = serde_json::from_slice(raw).map_err(Error::external)?;
        if !matches!(
            &value,
            serde_json::Value::Object(_) | serde_json::Value::Array(_)
        ) {
            return Err(Error::runtime("Use a JSON object or list"));
        }
        validate(&value, 0, &mut count)?;
        result.insert(k, value);
    }
    Ok(result)
}
fn validate(v: &serde_json::Value, depth: usize, count: &mut usize) -> Result<()> {
    use serde_json::Value as Json;
    *count += 1;
    if depth > 16 || *count > 16384 {
        return Err(Error::runtime("Too many JSON values or levels"));
    }
    match v {
        Json::Object(map) => {
            for v in map.values() {
                validate(v, depth + 1, count)?
            }
        }
        Json::Array(list) => {
            for v in list {
                validate(v, depth + 1, count)?
            }
        }
        Json::Bool(_) | Json::String(_) => (),
        Json::Number(n) if n.is_i64() => (),
        _ => return Err(Error::runtime("Use boolean, integer or string JSON values")),
    }
    Ok(())
}
fn convert(lua: &Lua, v: &serde_json::Value) -> Result<Value> {
    use serde_json::Value as Json;
    Ok(match v {
        Json::Bool(b) => Value::Boolean(*b),
        Json::Number(n) => Value::Integer(
            n.as_i64()
                .ok_or_else(|| Error::runtime("Expected integer"))?,
        ),
        Json::String(s) => Value::String(lua.create_string(s)?),
        Json::Array(list) => {
            let t = lua.create_table_with_capacity(list.len(), 0)?;
            for item in list {
                t.raw_push(convert(lua, item)?)?
            }
            Value::Table(t)
        }
        Json::Object(map) => {
            let t = lua.create_table_with_capacity(0, map.len())?;
            for (k, item) in map {
                t.raw_set(k.as_str(), convert(lua, item)?)?
            }
            Value::Table(t)
        }
        _ => return Err(Error::runtime("Invalid data value")),
    })
}

pub(super) fn tables(lua: &Lua, data: Data) -> Result<Table> {
    let t = lua.create_table()?;
    for (k, v) in data {
        t.raw_set(k, convert(lua, &v)?)?
    }
    Ok(t)
}

// Keep diagnostics in a single log record. Never let an authored string
// masquerade as a game result, another log entry or a campaign observation.
pub fn clean_line(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '[' => '(',
            ']' => ')',
            '\u{2028}' | '\u{2029}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .take(512)
        .collect::<String>()
        .replace("SC1_COOP_", "SC1-COOP-")
}
pub fn diagnostic(e: &Error) -> String {
    let raw = e.to_string();
    let cause = raw.lines().next().unwrap_or("Script error");
    let detail = raw
        .lines()
        .find(|s| s.contains(".lua:") || s.contains(".lua\"]:"));
    let text = match detail {
        Some(line) if line != cause => format!("{} | {}", line.trim(), cause),
        _ => cause.to_owned(),
    };
    clean_line(&text)
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    data: &'s Table,
    logs: &'s Cell<usize>,
    effects: &'s std::cell::RefCell<Effects>,
) -> Result<()> {
    game.set(
        "data",
        scope.create_function(move |_, name: Value| {
            let Value::String(k) = name else {
                return Err(Error::runtime("Expected a declared JSON name"));
            };
            data.raw_get::<Option<Table>>(k)?
                .ok_or_else(|| Error::runtime("Undeclared JSON data"))
        })?,
    )?;
    game.set(
        "log",
        scope.create_function(move |_, message: Value| {
            let Value::String(s) = message else {
                return Err(Error::runtime("Expected log text"));
            };
            let mut effects = effects.borrow_mut();
            if effects.notes.len() >= 8 || logs.get() >= 2000 {
                return Ok(false);
            }
            if s.as_bytes().len() > 2048 {
                return Err(Error::runtime("Log message too long"));
            }
            effects.notes.push(clean_line(&s.to_str()?));
            logs.set(logs.get() + 1);
            Ok(true)
        })?,
    )
}

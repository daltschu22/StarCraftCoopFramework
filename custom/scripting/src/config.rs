//! File access exists only in the offline tool. Resolve a fixed list of
//! ordinary files alongside the author's configuration, never from Lua.
use scmod_script::{Document, MAX_PROGRAM, asset_name};
use serde::Deserialize;
use std::{collections::BTreeMap, fs::File, io::Read, path::Path};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    requires: Vec<String>,
    sources: BTreeMap<String, String>,
    data: Vec<String>,
    sounds: Vec<String>,
    commands: scmod_script::Cards,
}

pub fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    if !path.symlink_metadata()?.is_file() {
        return Err("Expected a regular file without links".into());
    }
    let mut bytes = vec![];
    File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(format!("File exceeds {limit} bytes").into());
    }
    Ok(bytes)
}
pub fn document(source: &Path, config: Option<&Path>) -> Result<Document> {
    let source = String::from_utf8(read(source, MAX_PROGRAM)?)?;
    let mut remaining = MAX_PROGRAM - source.len();
    let mut doc = Document {
        api: 1,
        source,
        ..Default::default()
    };
    if let Some(path) = config {
        let cfg: Config = serde_json::from_slice(&read(path, 65536)?)?;
        if cfg.sources.len() > 64 {
            return Err("Use at most 64 modules".into());
        }
        let dir = path.parent().ok_or("Missing configuration directory")?;
        for (name, file) in cfg.sources {
            if !asset_name(&file, ".lua") {
                return Err("Use lowercase .lua filenames alongside the configuration".into());
            }
            let text = String::from_utf8(read(&dir.join(file), remaining)?)?;
            remaining -= text.len();
            doc.sources.insert(name, text);
        }
        doc.requires = cfg.requires;
        doc.data = cfg.data;
        doc.sounds = cfg.sounds;
        doc.commands = cfg.commands;
    }
    Ok(doc)
}

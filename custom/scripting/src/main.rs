//! Offline script rehearsal. No game, remote service or native client needed.
use scmod_script::{Document, MAX_SOURCE, Script};
use serde_json::json;
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (source, output, stop) = match args.as_slice() {
        [cmd, source, frames] if cmd == "check" => (source, None, frames),
        [cmd, source, output, frames] if cmd == "build" => (source, Some(output), frames),
        _ => return Err("Use scmod-script check FILE.lua LAST_FRAME or scmod-script build FILE.lua NEW.json LAST_FRAME".into()),
    };
    let stop: u32 = stop.parse()?;
    if stop > 14400 {
        return Err("Choose a final frame from 0 through 14400".into());
    }
    let mut text = String::new();
    File::open(source)?
        .take(MAX_SOURCE as u64 + 1)
        .read_to_string(&mut text)?;
    let bytes = serde_json::to_vec(&Document {
        api: 1,
        source: text,
    })?;
    let mut script = Script::load(&bytes)?;
    let mut counters = BTreeMap::new();
    let mut drawn = 0;
    let mut first_write = None;
    let mut first_overlay = None;
    for frame in 0..=stop {
        let effects = script
            .step(frame, |key| *counters.get(&key).unwrap_or(&0))
            .map_err(|e| format!("Frame {frame} failed: {e}"))?;
        if !effects.writes.is_empty() {
            first_write.get_or_insert(frame);
            counters.extend(effects.writes);
        }
        if !effects.overlay.is_empty() {
            drawn += 1;
            first_overlay.get_or_insert(effects.overlay);
        }
    }
    if let Some(path) = output {
        if Path::new(path).extension().is_none_or(|ext| ext != "json") {
            return Err("Choose a new .json file".into());
        }
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)?
            .write_all(&bytes)?;
    }
    let values: BTreeMap<_, _> = counters
        .iter()
        .map(|(k, v)| (format!("{k:?}"), v))
        .collect();
    println!(
        "{}",
        json!({"api":1, "lastFrame":stop, "initialCounters":0,
        "firstWrite":first_write, "counters":values, "overlayFrames":drawn, "firstOverlay":first_overlay, "output":output})
    );
    Ok(())
}

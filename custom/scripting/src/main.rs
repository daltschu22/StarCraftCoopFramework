//! Offline script rehearsal. No game, remote service or native client needed.
use scmod_script::{Document, MAX_SOURCE, Script, UnitState, Units};
use serde_json::json;
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Fixture {
    units: Vec<UnitState>,
    #[serde(default)]
    changes: Vec<Change>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    frame: u32,
    id: u32,
    hp: u32,
}

fn read_units(path: &str) -> Result<(Units, Vec<Change>), Box<dyn std::error::Error>> {
    let mut data = Vec::new();
    File::open(path)?.take(262145).read_to_end(&mut data)?;
    if data.len() > 262144 {
        return Err("Unit fixture exceeds 256 KiB".into());
    }
    let Fixture { units, mut changes } = serde_json::from_slice(&data)?;
    if units.is_empty() || units.len() > 1700 {
        return Err("Use 1 to 1700 units".into());
    }
    let mut result = Units::new();
    for (i, u) in units.into_iter().enumerate() {
        if !(1..=8).contains(&u.slot)
            || u.kind > 227
            || u.hp == 0
            || u.hp > u.max_hp
            || u.max_hp > 8_388_607
            || u.shields > u.max_shields
            || u.max_shields > 65535
            || u.energy > 255
        {
            return Err(format!("Invalid unit fixture at row {}", i + 1).into());
        }
        result.insert(i as u32 + 1, u);
    }
    for c in &changes {
        if c.frame > 14400 || result.get(&c.id).is_none_or(|u| c.hp > u.max_hp) {
            return Err("Invalid change frame, unit ID or HP".into());
        }
    }
    changes.sort_by_key(|c| c.frame);
    Ok((result, changes))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (args, (mut units, changes)) = match args.as_slice() {
        [args @ .., flag, path] if flag == "--units" => (args, read_units(path)?),
        args => (args, (Units::new(), vec![])),
    };
    let (source, output, stop) = match args {
        [cmd, source, frames] if cmd == "check" => (source, None, frames),
        [cmd, source, output, frames] if cmd == "build" => (source, Some(output), frames),
        _ => return Err("Use scmod-script check FILE.lua LAST_FRAME or scmod-script build FILE.lua NEW.json LAST_FRAME. Both accept --units FIXTURE.json".into()),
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
    let mut first_unit_write = None;
    let mut first_overlay = None;
    let mut changes = changes.into_iter().peekable();
    for frame in 0..=stop {
        // Fixtures hold positions fixed. Approximate status ticks from
        // frame zero. Real units can have a different timer phase.
        for u in units.values_mut() {
            if frame > 0 {
                u.ground_cooldown = u.ground_cooldown.saturating_sub(1);
                u.air_cooldown = u.air_cooldown.saturating_sub(1);
                if frame % 8 == 0 {
                    u.stun_ticks = u.stun_ticks.saturating_sub(1)
                }
            }
        }
        while let Some(c) = changes.next_if(|c| c.frame == frame) {
            let u = units
                .get_mut(&c.id)
                .ok_or("A fixture change targets a removed unit")?;
            if c.hp == 0 {
                units.remove(&c.id);
            } else {
                u.hp = c.hp;
            }
        }
        let effects = script
            .step_with_units(frame, |key| *counters.get(&key).unwrap_or(&0), &units)
            .map_err(|e| format!("Frame {frame} failed: {e}"))?;
        for (id, change) in effects.unit_writes {
            first_unit_write.get_or_insert(frame);
            change.apply(units.get_mut(&id).ok_or("Invalid unit handle")?);
        }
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
        "firstWrite":first_write, "counters":values, "firstUnitWrite":first_unit_write, "units":units,
        "overlayFrames":drawn, "firstOverlay":first_overlay, "output":output})
    );
    Ok(())
}

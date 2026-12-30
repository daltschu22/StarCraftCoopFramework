//! Offline script rehearsal. No game, remote service or native client needed.
use scmod_script::{
    Action, Counter, Document, Hit, IMAGE_PREFIX, Inputs, MAX_IMAGE_BYTES, MAX_IMAGES, MAX_SOURCE,
    Script, UnitState, Units, image_name,
};
use serde_json::json;
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Fixture {
    #[serde(default)]
    units: Vec<UnitState>,
    #[serde(default)]
    changes: Vec<Change>,
    #[serde(default)]
    actions: Vec<Delivery>,
    #[serde(default)]
    resources: Vec<Resources>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Resources {
    slot: u8,
    #[serde(default)]
    minerals: u32,
    #[serde(default)]
    gas: u32,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Delivery {
    frame: u32,
    slot: u8,
    id: u16,
    issued: u32,
}

#[derive(Default)]
struct Rehearsal {
    counters: BTreeMap<Counter, u32>,
    units: Units,
    changes: Vec<Change>,
    actions: Vec<Delivery>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    frame: u32,
    id: u32,
    hp: Option<u32>,
    shields: Option<u32>,
    weapon: Option<u8>,
    source: Option<u32>,
}

impl Change {
    fn apply(&self, units: &mut Units, hits: &mut Vec<Hit>) -> Result<(), &'static str> {
        let u = *units
            .get(&self.id)
            .ok_or("A fixture change targets a removed unit")?;
        let hp = self.hp.unwrap_or(u.hp);
        let shields = self.shields.unwrap_or(u.shields);
        if let (Some(weapon), Some(id)) = (self.weapon, self.source) {
            let attacker = units
                .get(&id)
                .ok_or("A fixture hit uses a removed attacker")?;
            if hp > u.hp || shields > u.shields || (hp == u.hp && shields == u.shields) {
                return Err("Fixture hits must reduce HP or shields without healing");
            }
            hits.push(Hit {
                weapon,
                source: Some(id),
                source_slot: attacker.slot,
                source_type: Some(attacker.kind),
                target: Some(self.id),
                target_slot: u.slot,
                target_type: u.kind,
                hp256: (u.hp - hp) * 256,
                shields256: (u.shields - shields) * 256,
                fatal: hp == 0,
            });
        }
        if hp == 0 {
            units.remove(&self.id);
        } else {
            units.insert(self.id, UnitState { hp, shields, ..u });
        }
        Ok(())
    }
}

fn read_units(path: &str) -> Result<Rehearsal, Box<dyn std::error::Error>> {
    let mut data = Vec::new();
    File::open(path)?.take(262145).read_to_end(&mut data)?;
    if data.len() > 262144 {
        return Err("Unit fixture exceeds 256 KiB".into());
    }
    let Fixture {
        units,
        mut changes,
        mut actions,
        resources,
    } = serde_json::from_slice(&data)?;
    let mut counters = BTreeMap::new();
    for row in resources {
        if !(1..=8).contains(&row.slot)
            || counters
                .insert(Counter::Minerals(row.slot), row.minerals)
                .is_some()
        {
            return Err("Use one resource row per player slot from 1 to 8".into());
        }
        counters.insert(Counter::Gas(row.slot), row.gas);
    }
    if (units.is_empty() && actions.is_empty() && counters.is_empty()) || units.len() > 1700 {
        return Err("Provide initial resources, actions or 1 to 1700 units".into());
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
        if c.frame > 14400
            || result.get(&c.id).is_none_or(|u| {
                c.hp.is_some_and(|v| v > u.max_hp) || c.shields.is_some_and(|v| v > u.max_shields)
            })
            || (c.hp.is_none() && c.shields.is_none())
            || c.source.is_some() != c.weapon.is_some()
            || c.source.is_some_and(|id| !result.contains_key(&id))
            || c.weapon.is_some_and(|id| id >= 130)
        {
            return Err("Invalid change frame, unit ID, HP, shields or weapon/source pair".into());
        }
    }
    changes.sort_by_key(|c| c.frame);
    if actions
        .iter()
        .any(|a| a.frame > 14400 || a.id == 0 || !(1..=8).contains(&a.slot) || a.issued >= a.frame)
    {
        return Err("Use a valid slot, button ID and issue frame before delivery".into());
    }
    actions.sort_by_key(|a| a.frame);
    Ok(Rehearsal {
        counters,
        units: result,
        changes,
        actions,
    })
}

fn image_files(path: &Path) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    if !path.symlink_metadata()?.is_dir() {
        return Err("Use a local image folder without links".into());
    }
    let mut names = vec![];
    for entry in path.read_dir()? {
        let entry = entry?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "Use ASCII image names")?;
        if !entry.file_type()?.is_file() || !image_name(&name) {
            return Err(format!("Expected lowercase PNG filenames using a-z, 0-9, - and _ in scmod/ui. Invalid file {name}").into());
        }
        if names.len() >= MAX_IMAGES || entry.metadata()?.len() > MAX_IMAGE_BYTES as u64 {
            return Err("Use at most 64 images, each up to 16 MiB".into());
        }
        names.push(name);
    }
    names.sort();
    Ok(names)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let mut args = args.as_slice();
    let (mut fixture, mut folder) = (None, None);
    while let [rest @ .., flag, value] = args {
        match flag.as_str() {
            "--units" if fixture.is_none() => fixture = Some(read_units(value)?),
            "--images" if folder.is_none() => folder = Some(Path::new(value)),
            _ => break,
        }
        args = rest;
    }
    let Rehearsal {
        mut counters,
        mut units,
        changes,
        actions,
    } = fixture.unwrap_or_default();
    let mut actions = actions.into_iter().peekable();
    let mut accepted = 0;
    let mut submitted = 0;
    let (source, output, stop) = match args {
        [cmd, source, frames] if cmd == "check" => (source, None, frames),
        [cmd, source, output, frames] if cmd == "build" => (source, Some(output), frames),
        _ => return Err("Use scmod-script check FILE.lua LAST_FRAME or scmod-script build FILE.lua NEW.json LAST_FRAME. Both accept --units FIXTURE.json and --images PNG_FOLDER".into()),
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
        images: folder.map(image_files).transpose()?.unwrap_or_default(),
    })?;
    let (mut script, images) = Script::load_with_assets(&bytes, |key| {
        let path = folder?.join(key.strip_prefix(IMAGE_PREFIX)?);
        let mut bytes = vec![];
        File::open(path)
            .ok()?
            .take(MAX_IMAGE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        Some(bytes)
    })?;
    let sizes = images
        .into_iter()
        .map(|(name, p)| (name, p.size))
        .collect::<BTreeMap<_, _>>();
    let initial = if counters.is_empty() {
        json!(0)
    } else {
        json!(
            counters
                .iter()
                .map(|(k, v)| (format!("{k:?}"), v))
                .collect::<BTreeMap<_, _>>()
        )
    };
    let mut drawn = 0;
    let mut first_write = None;
    let mut first_unit_write = None;
    let mut first_overlay = None;
    let mut hit_count = 0;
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
        let mut hits = vec![];
        while let Some(c) = changes.next_if(|c| c.frame == frame) {
            c.apply(&mut units, &mut hits)
                .map_err(|e| format!("Frame {frame} failed: {e}"))?;
        }
        hit_count += hits.len();
        let mut incoming = vec![];
        while let Some(a) = actions.next_if(|a| a.frame == frame) {
            incoming.push(Action {
                slot: a.slot,
                id: a.id,
                issued: a.issued,
            });
        }
        submitted += incoming.len();
        let effects = script
            .step_with_inputs(
                frame,
                |key| *counters.get(&key).unwrap_or(&0),
                Inputs {
                    units: &units,
                    hits: &hits,
                    actions: &incoming,
                },
            )
            .map_err(|e| format!("Frame {frame} failed: {e}"))?;
        accepted += effects.accepted.len();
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
        json!({
            "api": 1, "lastFrame": stop, "initialCounters": initial, "images": sizes,
            "firstWrite": first_write, "counters": values, "firstUnitWrite": first_unit_write,
            "units": units, "overlayFrames": drawn, "firstOverlay": first_overlay,
            "weaponHits": hit_count, "actionsAccepted": accepted,
            "actionsIgnored": submitted - accepted, "output": output
        })
    );
    Ok(())
}

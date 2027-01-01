//! Offline script rehearsal. No game, remote service or native client needed.
mod config;
mod preview;
mod simulation;
use scmod_script::{
    Action, Context, Counter, DATA_PREFIX, Hit, IMAGE_PREFIX, Inputs, MAX_FILE, MAX_IMAGE_BYTES,
    MAX_IMAGES, Script, UnitState, Units, diagnostic, image_name,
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
    switches: Vec<u16>,
    #[serde(default)]
    locations: Option<Vec<scmod_script::Location>>,
    #[serde(default)]
    blocked: Vec<[i16; 2]>,
    #[serde(default)]
    allies: Vec<[u8; 2]>,
    #[serde(default)]
    selected: BTreeMap<u8, Vec<u32>>,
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
    x: Option<u16>,
    y: Option<u16>,
}

#[derive(Default)]
struct Rehearsal {
    switches: [u8; 32],
    locations: Option<Vec<scmod_script::Location>>,
    blocked: std::collections::BTreeSet<(i16, i16)>,
    allies: Vec<[u8; 2]>,
    selected: BTreeMap<u8, Vec<u32>>,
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
    raw_hp256: Option<u32>,
    shields: Option<u32>,
    weapon: Option<u8>,
    source: Option<u32>,
}

impl Change {
    fn apply(
        &self,
        units: &mut Units,
        hits: &mut Vec<Hit>,
        rules: &scmod_script::DamageRules,
    ) -> Result<(), &'static str> {
        let u = *units
            .get(&self.id)
            .ok_or("A fixture change targets a removed unit")?;
        let mut hp256 = self.hp.map_or(u.hp256, |v| v * 256);
        let shields = self.shields.unwrap_or(u.shields);
        if let (Some(weapon), Some(id)) = (self.weapon, self.source) {
            let attacker = units
                .get(&id)
                .ok_or("A fixture hit uses a removed attacker")?;
            let raw = self
                .raw_hp256
                .unwrap_or_else(|| u.hp256.saturating_sub(hp256));
            if hp256 > u.hp256 || shields > u.shields || (raw == 0 && shields == u.shields) {
                return Err("Fixture hits must reduce HP or shields without healing");
            }
            let loss = rules
                .adjust(u.kind, weapon, self.id, u.hp256, raw)
                .min(u.hp256);
            hp256 = u.hp256 - loss;
            hits.push(Hit {
                weapon,
                source: Some(id),
                source_slot: attacker.slot,
                source_type: Some(attacker.kind),
                target: Some(self.id),
                target_slot: u.slot,
                target_type: u.kind,
                raw_hp256: raw,
                hp256: loss,
                shields256: (u.shields - shields) * 256,
                fatal: hp256 == 0,
            });
        }
        if hp256 == 0 {
            units.remove(&self.id);
        } else {
            units.insert(
                self.id,
                UnitState {
                    hp: hp256.div_ceil(256),
                    hp256,
                    shields,
                    ..u
                },
            );
        }
        Ok(())
    }
}

const MAX_UNITS: usize = 3400;
const LAST_FRAME: u32 = 518_400; // Six hours at 24 simulation frames per second.

fn read_units(path: &str) -> Result<Rehearsal, Box<dyn std::error::Error>> {
    let mut data = Vec::new();
    File::open(path)?
        .take(4 * 1024 * 1024 + 1)
        .read_to_end(&mut data)?;
    if data.len() > 4 * 1024 * 1024 {
        return Err("Unit fixture exceeds 4 MiB".into());
    }
    let Fixture {
        switches,
        locations,
        blocked,
        allies,
        selected,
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
    let mut bits = [0u8; 32];
    for n in switches {
        if !(1..=256).contains(&n) {
            return Err("Switch numbers are 1 through 256".into());
        }
        let i = n - 1;
        bits[usize::from(i / 8)] |= 1 << (i % 8);
    }
    if (units.is_empty()
        && bits == [0; 32]
        && locations.is_none()
        && actions.is_empty()
        && counters.is_empty()
        && blocked.is_empty()
        && allies.is_empty())
        || units.len() > MAX_UNITS
    {
        return Err("Provide initial resources, actions or 1 to 3400 units".into());
    }
    let mut result = Units::new();
    for (i, mut u) in units.into_iter().enumerate() {
        if u.hp256 == 0 {
            u.hp256 = u.hp.saturating_mul(256)
        }
        if !(1..=8).contains(&u.slot)
            || u.kind > 227
            || u.hp == 0
            || u.hp > u.max_hp
            || u.max_hp > 8_388_607
            || u.hp256.div_ceil(256) != u.hp
            || u.animation > 27
            || u.shields > u.max_shields
            || u.max_shields > 65535
            || u.energy > 255
        {
            return Err(format!("Invalid unit fixture at row {}", i + 1).into());
        }
        result.insert(i as u32 + 1, u);
    }
    for c in &changes {
        if c.frame > LAST_FRAME
            || result.get(&c.id).is_none_or(|u| {
                c.hp.is_some_and(|v| v > u.max_hp) || c.shields.is_some_and(|v| v > u.max_shields)
            })
            || (c.hp.is_none() && c.shields.is_none() && c.raw_hp256.is_none())
            || c.raw_hp256
                .is_some_and(|v| v > i32::MAX as u32 || c.hp.is_some() || c.weapon.is_none())
            || c.source.is_some() != c.weapon.is_some()
            || c.source.is_some_and(|id| !result.contains_key(&id))
            || c.weapon.is_some_and(|id| id >= 130)
        {
            return Err("Invalid change frame, unit ID, HP, shields or weapon/source pair".into());
        }
    }
    changes.sort_by_key(|c| c.frame);
    if actions.iter().any(|a| {
        a.frame > LAST_FRAME
            || a.id == 0
            || !(1..=8).contains(&a.slot)
            || a.issued >= a.frame
            || a.x.is_some() != a.y.is_some()
    }) {
        return Err("Use a valid slot, button ID and issue frame before delivery".into());
    }
    actions.sort_by_key(|a| a.frame);
    if blocked.iter().flatten().any(|v| !(0..16384).contains(v))
        || allies.iter().flatten().any(|v| !(1..=8).contains(v))
        || selected.iter().any(|(p, ids)| {
            !(1..=8).contains(p) || ids.len() > 12 || ids.iter().any(|v| !result.contains_key(v))
        })
        || result
            .values()
            .any(|u| u.target.is_some_and(|k| !result.contains_key(&k)))
    {
        return Err("Invalid fixture terrain, alliance, selection or target".into());
    }
    Ok(Rehearsal {
        switches: bits,
        locations,
        blocked: blocked.into_iter().map(|[x, y]| (x / 8, y / 8)).collect(),
        allies,
        selected,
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

// Used by the kit's offline map-copy tool. Compile only the selected
// briefing. The regular checker still validates the revised briefing,
// availability, actual DAT bounds and the rest of the bundle together.
#[cfg(feature = "engine")]
fn placements(dir: &Path, width: &str, height: &str) -> Result<(), Box<dyn std::error::Error>> {
    use scmod_script::dat_runtime::mission::{Action, Limits, parse};
    use std::fmt::Write as _;
    #[derive(serde::Deserialize)]
    struct Selection {
        choices: Vec<(i32, u16)>,
    }
    if !dir.symlink_metadata()?.is_dir() {
        return Err("Expected the staged data folder".into());
    }
    let config: Selection = serde_json::from_slice(&config::read(&dir.join("engine.json"), 8192)?)?;
    let briefing = config::read(&dir.join("briefing.bin"), 65536)?;
    let mission = parse(Some(&briefing), None)?;
    let limits = Limits {
        width: width.parse()?,
        height: height.parse()?,
        units: u16::MAX,
        upgrades: u16::MAX,
        techs: u16::MAX,
    };
    let plan = mission.plan(&config.choices, limits)?;
    let mut rows = vec![];
    let mut rest = String::from("[control:-700 choice:1]\nname = Fixed starting forces\n");
    for &action in plan.actions() {
        match action {
            Action::Spawn { player, unit, x, y } => {
                // The Queen and these ordinary structures can be placed by
                // the map loader. Do not widen the live creation API.
                let map_only = matches!(
                    unit,
                    45 | 106 | 109 | 111..=113 | 122..=124 | 131..=132 | 135 | 139
                        | 141..=144 | 146 | 154 | 156 | 160
                );
                if player >= 8 || !(scmod_script::creatable(unit) || map_only) {
                    return Err(format!(
                        "Unsupported starting placement for P{} unit {unit}",
                        player + 1
                    )
                    .into());
                }
                rows.push(json!({"type":unit,"x":x,"y":y,"slot":player+1}));
            }
            Action::Deaths {
                player,
                unit,
                count,
            } => writeln!(rest, "deaths {unit} {} = {count}", player + 1)?,
            Action::Unit {
                player,
                unit,
                available,
            } => writeln!(
                rest,
                "unit_availability {unit} [{}] = {}",
                player + 1,
                u8::from(available)
            )?,
            Action::Tech {
                player,
                tech,
                researched,
                available,
            } => writeln!(
                rest,
                "tech_availability {tech} [{}] = {},{}",
                player + 1,
                u8::from(researched),
                u8::from(available)
            )?,
            Action::Upgrade {
                player,
                upgrade,
                level,
                max,
            } => writeln!(
                rest,
                "upgrade_availability {upgrade} [{}] = {level},{max}",
                player + 1
            )?,
        }
    }
    if !(1..=64).contains(&rows.len()) || rest.len() > 65536 {
        return Err(
            "Preplacement needs 1–64 starting units and a remaining briefing up to 64 KiB".into(),
        );
    }
    let checked = parse(Some(rest.as_bytes()), None)?.plan(&[(-700, 1)], limits)?;
    if !checked.actions().iter().eq(plan
        .actions()
        .iter()
        .filter(|a| !matches!(a, Action::Spawn { .. })))
    {
        return Err("Selected briefing effects changed during placement".into());
    }
    println!("{}", json!({"units":rows,"briefing":rest}));
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    #[cfg(feature = "engine")]
    if let [cmd, dir, width, height] = args.as_slice()
        && cmd == "placements"
    {
        return placements(Path::new(dir), width, height);
    }
    let mut args = args.as_slice();
    let (mut fixture, mut folder) = (None, None);
    let (mut config, mut data) = (None, None);
    let mut sounds = None;
    let mut saved = None;
    let mut resumed = false;
    let (mut iscript, mut sd_iscript) = (None, None);
    let mut info = Context::default();
    let mut map_locations: Vec<scmod_script::Location> = Vec::new();
    let mut preview = preview::Preview::default();
    let mut seen = std::collections::BTreeSet::new();
    while let [rest @ .., flag, value] = args {
        if !flag.starts_with("--") {
            break;
        }
        if !seen.insert(flag) {
            return Err(format!("Duplicate {flag}").into());
        }
        match flag.as_str() {
            "--units" if fixture.is_none() => fixture = Some(read_units(value)?),
            "--locations" => {
                map_locations = serde_json::from_slice(&config::read(Path::new(value), 65536)?)?
            }
            "--images" if folder.is_none() => folder = Some(Path::new(value)),
            "--config" => config = Some(Path::new(value)),
            "--data" => data = Some(Path::new(value)),
            "--sounds" => sounds = Some(Path::new(value)),
            "--resumed" => resumed = value.parse()?,
            "--saved" => {
                saved = Some(serde_json::from_slice::<scmod_script::values::Values>(
                    &config::read(Path::new(value), scmod_script::values::MAX_BYTES * 2)?,
                )?)
            }
            "--iscript" => iscript = Some(config::read(Path::new(value), 65536)?),
            "--sd-iscript" => sd_iscript = Some(config::read(Path::new(value), 65536)?),
            "--mission" => info.mission = value.clone(),
            "--difficulty" => info.difficulty = value.clone(),
            "--humans" => {
                info.humans = value
                    .split(',')
                    .map(str::parse)
                    .collect::<Result<Vec<u8>, _>>()?
            }
            "--width" => info.width = value.parse()?,
            "--height" => info.height = value.parse()?,
            "--draw" => preview.path = Some(value),
            "--slot" => preview.slot = Some(value.parse()?),
            "--view" => preview.size = Some(preview::parse(value, 'x')?),
            "--camera" => preview.camera = Some(preview::parse(value, ',')?),
            _ => return Err(format!("Unknown option {flag}").into()),
        }
        args = rest;
    }
    let Rehearsal {
        switches,
        locations,
        blocked,
        allies,
        selected,
        mut counters,
        mut units,
        changes,
        actions,
    } = fixture.unwrap_or_default();
    let locations = locations.unwrap_or(map_locations);
    if locations.len() > 255 {
        return Err("Expected at most 255 locations".into());
    }
    let mut actions = actions.into_iter().peekable();
    let mut accepted = 0;
    let mut submitted = 0;
    let (source, output, stop) = match args {
        [cmd, source, frames] if cmd == "check" => (source, None, frames),
        [cmd, source, output, frames] if cmd == "build" => (source, Some(output), frames),
        _ => return Err("Use scmod-script check FILE.lua LAST_FRAME or scmod-script build FILE.lua NEW.json LAST_FRAME. Both accept --units FIXTURE.json and --images PNG_FOLDER".into()),
    };
    let stop: u32 = stop.parse()?;
    if stop > LAST_FRAME {
        return Err("Choose a final frame from 0 through 518400".into());
    }
    let mut doc = config::document(Path::new(source), config)?;
    doc.images = folder.map(image_files).transpose()?.unwrap_or_default();
    let bytes = serde_json::to_vec(&doc)?;
    let (mut script, images) = Script::load_with_assets(&bytes, |key| {
        if key == scmod_script::ISCRIPT {
            return iscript.take();
        }
        if key == scmod_script::ISCRIPT_SD {
            return sd_iscript.take();
        }
        let (base, name, limit) = if let Some(name) = key.strip_prefix(IMAGE_PREFIX) {
            (folder?, name, MAX_IMAGE_BYTES)
        } else if let Some(name) = key.strip_prefix(scmod_script::SOUND_PREFIX) {
            (sounds?, name, scmod_script::MAX_SOUND_BYTES)
        } else {
            let name = key.strip_prefix(DATA_PREFIX)?;
            let limit = if cfg!(feature = "engine") && name.ends_with(".dat") {
                8 * 1024 * 1024
            } else {
                MAX_FILE
            };
            (data?, name, limit)
        };
        if !base.symlink_metadata().ok()?.is_dir() {
            return None;
        }
        config::read(&base.join(name), limit).ok()
    })
    .map_err(|e| format!("Script load failed: {}", diagnostic(&e)))?;
    script.context(info.clone(), None)?;
    if resumed && saved.is_none() {
        return Err("--resumed true needs --saved".into());
    }
    if script.needs("save") || saved.is_some() {
        script.start_snapshot(saved.get_or_insert_default().clone(), resumed)?;
    }
    let sizes = images
        .iter()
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
    let mut simulation = simulation::Simulation::new(&units);
    let walkable = |x: i16, y: i16| !blocked.contains(&(x / 8, y / 8));
    let mut map = scmod_script::Battlefield {
        switches,
        locations,
        walkable: &walkable,
        ..Default::default()
    };
    for a in &info.humans {
        for b in &info.humans {
            map.alliances[(a - 1) as usize][(b - 1) as usize] = 1;
        }
    }
    for [a, b] in allies {
        map.alliances[(a - 1) as usize][(b - 1) as usize] = 1
    }
    for (p, ids) in selected {
        map.selected[(p - 1) as usize] = ids
    }
    let mut first_overlay = None;
    let mut hit_count = 0usize;
    let mut dropped_hits = 0usize;
    let mut checkpoint = None;
    let mut notes = Vec::new();
    let durations = script
        .sounds
        .iter()
        .map(|(k, clip)| (k.clone(), clip.frames))
        .collect::<BTreeMap<_, _>>();
    let mut cues = Vec::new();
    let mut cue_count = 0;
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
            c.apply(&mut units, &mut hits, script.damage())
                .map_err(|e| format!("Frame {frame} failed: {e}"))?;
        }
        hit_count += hits.len();
        dropped_hits += hits.len().saturating_sub(scmod_script::MAX_HITS);
        let mut incoming = vec![];
        while let Some(a) = actions.next_if(|a| a.frame == frame) {
            incoming.push(Action {
                slot: a.slot,
                id: a.id,
                issued: a.issued,
                point: a.x.zip(a.y).map(|(x, y)| [x, y]),
            });
        }
        submitted += incoming.len();
        for row in &mut map.selected {
            row.retain(|id| units.contains_key(id))
        }
        let effects = script
            .step_on_map(
                frame,
                |key| *counters.get(&key).unwrap_or(&0),
                Inputs {
                    units: &units,
                    hits: &hits,
                    dropped: 0,
                    actions: &incoming,
                },
                &map,
            )
            .map_err(|e| {
                let usage = script.instructions();
                format!(
                    "Frame {frame} failed: {} (peak {} instructions at frame {}, limit {})",
                    diagnostic(&e),
                    usage.peak,
                    usage.peak_frame.unwrap_or(frame),
                    usage.limit
                )
            })?;
        if effects.checkpoint {
            checkpoint = Some(json!({"frame":frame,"values":script.proposal()}));
        }
        accepted += effects.accepted.len();
        effects.apply_switches(&mut map.switches);
        simulation.apply(frame, &effects, &mut units, &mut counters)?;
        if frame == stop {
            preview.render(&info, &images, &effects.overlay)?
        }
        cue_count += effects.cues.len();
        for cue in effects.cues.into_iter().take(256 - cues.len()) {
            cues.push(json!({"frame":frame,"cue":cue}));
        }
        for line in effects.notes {
            notes.push(json!({"frame":frame,"text":line}))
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
    let animations = script.animations.as_ref();
    let warnings: Vec<_> = animations
        .and_then(|table| table.warning())
        .into_iter()
        .collect();
    let skipped = animations
        .map(|table| table.skipped().iter().copied().collect::<Vec<_>>())
        .unwrap_or_default();
    println!(
        "{}",
        json!({
            "api": 1, "lastFrame": stop, "initialCounters": initial, "images": sizes,
            "switches": (0..256usize).filter(|i| map.switches[i/8] & (1 << (i%8)) != 0).map(|i| i+1).collect::<Vec<_>>(),
            "instructions": script.instructions(), "warnings": warnings, "skippedAnimations": skipped,
            "saved": saved, "proposal": script.proposal(),
            "checkpoint": checkpoint, "resumed": resumed, "hitsDropped": dropped_hits,
            "requires":doc.requires,"commands":doc.commands,"notes":notes,"info":info,"draw":preview.path,
            "firstWrite": first_write, "counters": values, "firstUnitWrite": simulation.first,
            "unitEvents":simulation.events,"unitEventCount":simulation.count,
            "units": units, "overlayFrames": drawn, "firstOverlay": first_overlay,
            "soundFrames":durations,"soundEvents":cues,"soundCount":cue_count,
            "weaponHits": hit_count, "actionsAccepted": accepted,
            "actionsIgnored": submitted - accepted, "output": output
        })
    );
    Ok(())
}

//! Static checks for ordinary editor exports. A branch on disk
//! is a possible destination, never evidence of in-game victory.
use crate::maps::tool;
use anyhow::{Context, Result, bail, ensure};
use ring::digest::{self, SHA256};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::Path,
};

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
pub struct Marker {
    pub roles: String,
    pub record: u32,
    pub target: Option<(String, u32)>,
}
pub type Records = HashMap<String, Marker>;
pub struct Scenario<const N: usize = 2> {
    pub title: String,
    pub slots: [u8; N],
    pub races: [String; N],
    pub team: u8,
    pub updates: BTreeMap<u32, String>,
    pub objectives: String,
    pub cues: Vec<Value>,
    pub choices: Vec<(String, String, u32)>,
    pub records: Records,
    pub warnings: Vec<String>,
}
fn u32at(data: &[u8], i: usize) -> u32 {
    u32::from_le_bytes(data[i..i + 4].try_into().unwrap())
}
fn clean(s: &str) -> String {
    s.chars()
        .filter(|&c| c == '\n' || c > '\u{1f}' && c != '\u{7f}')
        .collect::<String>()
        .trim()
        .to_owned()
}
fn text(table: &[u8], size: usize, index: u32) -> Result<String> {
    let read = |p: usize| {
        if size == 4 {
            u32at(table, p)
        } else {
            u16::from_le_bytes([table[p], table[p + 1]]) as u32
        }
    };
    if index == 0
        || table.len() < size
        || index > read(0)
        || (index as usize + 1) * size > table.len()
    {
        return Ok(String::new());
    }
    let offset = read(index as usize * size) as usize;
    if offset == 0 || offset >= table.len() {
        return Ok(String::new());
    }
    let tail = &table[offset..];
    let end = tail
        .iter()
        .take(16385)
        .position(|&c| c == 0)
        .context("Invalid or oversized map string")?;
    let bytes = &tail[..end];
    Ok(clean(
        &std::str::from_utf8(bytes)
            .map(std::borrow::Cow::Borrowed)
            .unwrap_or_else(|_| encoding_rs::WINDOWS_1252.decode(bytes).0),
    ))
}
fn signature(t: &[u8]) -> String {
    let hash = t[..2368]
        .iter()
        .enumerate()
        .fold(2166136261u32, |hash, (i, &b)| {
            let mask = if i >= 320 && i % 32 == 28 && matches!(t[i - 2], 4 | 7 | 10) {
                254
            } else {
                255
            };
            (hash ^ u32::from(b & mask)).wrapping_mul(16777619)
        });
    format!("{hash:08x}")
}
fn actions(t: &[u8]) -> impl Iterator<Item = (u8, u32, u32, u32)> + '_ {
    t[320..2368]
        .chunks_exact(32)
        .enumerate()
        .take_while(|(_, a)| a[26] != 0)
        .filter(|(_, a)| a[28] & 2 == 0)
        .map(|(i, a)| (a[26], u32at(a, 4), i as u32 + 1, u32at(a, 12)))
}
pub fn inspect(bytes: &[u8], copy: &Path, helper: &Path) -> Result<Scenario> {
    inspect_for::<2>(bytes, copy, helper)
}
pub fn inspect_for<const N: usize>(
    bytes: &[u8],
    copy: &Path,
    helper: &Path,
) -> Result<Scenario<N>> {
    ensure!(matches!(N, 1 | 2), "Unsupported player count");
    let mut fingerprint = digest::Context::new(&SHA256);
    let (chk, _) =
        broodmap::extract_chk_from_map_with(bytes, None, None, &Default::default(), |b| {
            fingerprint.update(b)
        })?;
    ensure!(
        !chk.uses_eud(),
        "Custom maps must use standard StarCraft triggers"
    );
    let read = tool(helper).arg(copy).output()?;
    let raw = read.stdout;
    ensure!(
        read.status.success()
            && raw.len() <= 32 * 1024 * 1024
            && digest::digest(&SHA256, &raw).as_ref() == fingerprint.finish().as_ref(),
        "Map readers disagree"
    );
    let mut parts = HashMap::new();
    let (mut triggers, mut briefing) = (Vec::new(), Vec::new());
    let mut data = raw.as_slice();
    while !data.is_empty() {
        ensure!(data.len() >= 8, "Incomplete section header");
        let key = &data[..4];
        let n = u32at(data, 4) as usize;
        ensure!(n <= data.len() - 8, "Invalid or protected map section");
        let section = &data[8..8 + n];
        data = &data[8 + n..];
        match key {
            b"TRIG" | b"MBRF" => {
                ensure!(n % 2400 == 0, "Incomplete trigger");
                let out = if key == b"TRIG" {
                    &mut triggers
                } else {
                    &mut briefing
                };
                out.extend(section.chunks_exact(2400))
            }
            b"FORC" | b"STRx" | b"STR " | b"UNIT" | b"OWNR" | b"SIDE" | b"IOWN" | b"DIM "
            | b"SCMF" => {
                ensure!(
                    parts.insert(key, section).is_none(),
                    "Duplicate setup section"
                )
            }
            _ => (),
        }
    }
    let table = |key: &[u8]| parts.get(key).copied().unwrap_or_default();
    let melee = crate::maps::native_melee(&chk, N)?;
    ensure!(
        melee == parts.contains_key(b"SCMF".as_slice()),
        "Invalid SCMF mode"
    );
    let (strings, size) = if parts.contains_key(b"STRx".as_slice()) {
        (table(b"STRx"), 4)
    } else {
        (table(b"STR "), 2)
    };
    let players = chk
        .player_types()
        .map_err(|_| anyhow::anyhow!("Invalid players"))?;
    let slots: [u8; N] = (0u8..8)
        .filter(|&i| u8::from(players[i as usize]) == 6)
        .map(|i| i + 1)
        .collect::<Vec<_>>()
        .try_into()
        .map_err(|_| anyhow::anyhow!("Expected {N} human player(s)"))?;
    let forces = table(b"FORC");
    let units = table(b"UNIT");
    ensure!(
        forces.len() >= 20 && units.len() % 36 == 0,
        "Missing or damaged forces or units"
    );
    let team = forces[slots[0] as usize - 1];
    ensure!(
        team < 4 && slots.iter().all(|&s| forces[s as usize - 1] == team),
        "Invalid or mismatching human forces"
    );
    let flags = forces[16 + team as usize];
    ensure!(
        flags & 1 == 0 && (N == 1 || flags & 2 != 0),
        "Use fixed starts and enable Allies for co-op"
    );
    let race_ids = chk
        .player_races()
        .map_err(|_| anyhow::anyhow!("Missing race data"))?;
    let mut races = std::array::from_fn(|_| String::new());
    for (role, &slot) in slots.iter().enumerate() {
        races[role] = match u8::from(race_ids[(slot - 1) as usize]) {
            0 => "Z",
            1 => "T",
            2 => "P",
            _ => bail!("Choose a fixed race for P{slot}"),
        }
        .into();
        ensure!(
            units
                .chunks_exact(36)
                .filter(|u| u[16] == slot - 1 && u[8..10] == [214, 0])
                .count()
                == 1,
            "Place one Start Location for P{slot}"
        );
    }
    let owners = |t: &[u8]| {
        slots
            .iter()
            .enumerate()
            .filter(|&(_, slot)| {
                t[2372 + *slot as usize - 1] != 0 || t[2389] != 0 || t[2390 + team as usize] != 0
            })
            .map(|(i, _)| if i == 0 { '1' } else { '2' })
            .collect::<String>()
    };
    let mut total = 0;
    let mut string = |n| -> Result<String> {
        let value = text(strings, size, n)?;
        total += value.encode_utf16().count();
        ensure!(total <= 131072, "Too much briefing or objective text");
        Ok(value)
    };
    let (mut updates, mut records, mut choices) = (BTreeMap::new(), Records::new(), Vec::new());
    let mut duplicates = HashSet::new();
    let mut wins = HashSet::new();
    let mut losses = HashSet::new();
    ensure!(
        triggers.len() == chk.trigger_action_stats().trigger_count,
        "Invalid trigger count"
    );
    for (i, t) in triggers.iter().enumerate() {
        if t[2368] & 8 != 0 {
            continue;
        }
        let roles = owners(t);
        if roles.is_empty() {
            continue;
        }
        let key = signature(t);
        if records
            .insert(
                key.clone(),
                Marker {
                    roles: roles.clone(),
                    record: i as u32 + 1,
                    target: None,
                },
            )
            .is_some()
        {
            duplicates.insert(key.clone());
        }
        for (kind, n, pos, _) in actions(t) {
            match kind {
                1 => wins.extend(roles.chars()),
                2 => losses.extend(roles.chars()),
                12 if !updates.contains_key(&n) => {
                    let word = string(n)?;
                    if !word.is_empty() {
                        updates.insert(n, word);
                    }
                }
                41 => choices.push((key.clone(), string(n)?, pos)),
                _ => (),
            }
        }
    }
    let mut warnings = Vec::new();
    for (role, slot) in ['1', '2'].into_iter().zip(slots) {
        if !melee && !wins.contains(&role) {
            warnings.push(format!("P{slot} has no active Victory action."))
        }
        if !melee && !losses.contains(&role) {
            warnings.push(format!("P{slot} has no active Defeat action."))
        }
    }
    if !duplicates.is_empty() {
        warnings.push("Duplicate triggers will be omitted from numbered reports.".into())
    }
    for key in duplicates {
        records.remove(&key);
    }
    if wins.len() == N && !(0..8).any(|i| u8::from(players[i]) == 5) {
        warnings
            .push("No computer opponent. If every slot wins, StarCraft may record a draw.".into());
    }
    let props = chk
        .scenario_props()
        .map_err(|_| anyhow::anyhow!("Missing map properties"))?;
    let title = clean(props.name.as_deref().unwrap_or_default())
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(80)
        .collect();
    let mut objectives = clean(props.description.as_deref().unwrap_or_default());
    if objectives.is_empty() {
        objectives = "Follow the objectives shown in the game.".into()
    }
    let mut cues = vec![];
    for t in briefing {
        if t[2368] & 8 != 0 || owners(t).len() != N {
            continue;
        }
        for (kind, n, _, ms) in actions(t) {
            if !matches!(kind, 3 | 4 | 8) {
                continue;
            }
            let word = string(n)?;
            if word.is_empty() {
                continue;
            }
            if kind == 4 {
                objectives = word
            } else {
                cues.push(json!({"text":word,"ms":if ms==0{8000}else{ms.min(120000)}}))
            }
        }
    }
    Ok(Scenario {
        title,
        slots,
        races,
        team,
        updates,
        objectives,
        cues,
        choices,
        records,
        warnings,
    })
}

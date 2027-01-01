//! Pregame interpreter for the observed staredit/briefing.ini and availability.ini
//! directives. No I/O, engine calls or implicit menu defaults. Parse both files,
//! show controls in source order, then plan with the host's explicit choices.
//! Compare the plan alongside the exact map, INI, client and DAT identities on
//! both peers before readying. Never execute configuration on receipt.
//!
//! Accept UTF-8, # comments, named controls, explicit choices, absolute
//! deaths, spawns, and unit/upgrade/tech availability. Files are limited to
//! 64 KiB each and 4096 combined actions after expanding player lists.
//! Only spawn centers and table indices are validated here. The caller must
//! also check unit types, footprint, free capacity and supported operations.
#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};

const MAX_BYTES: usize = 65_536;
const MAX_CONTROLS: usize = 128;
const MAX_STEPS: usize = 4096;
const MAX_SIDE: u32 = 512 * 32;

/// Map dimensions in pixels, followed by the loaded row counts, not last IDs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    pub width: u32,
    pub height: u32,
    pub units: u16,
    pub upgrades: u16,
    pub techs: u16,
}

/// INI players 1..=12 become zero-based engine slots. IDs and coordinates
/// are preserved. Deaths and upgrade levels are absolute assignments.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Spawn {
        player: u8,
        unit: u16,
        x: u16,
        y: u16,
    },
    Deaths {
        player: u8,
        unit: u16,
        count: u32,
    },
    Unit {
        player: u8,
        unit: u16,
        available: bool,
    },
    Upgrade {
        player: u8,
        upgrade: u16,
        level: u8,
        max: u8,
    },
    Tech {
        player: u8,
        tech: u16,
        researched: bool,
        available: bool,
    },
}

#[derive(Debug)]
struct Step {
    line: usize,
    action: Action,
}

#[derive(Debug)]
pub struct Control {
    pub id: i32,
    /// None is a display label. Choice numbers retain their source IDs.
    pub choice: Option<u16>,
    /// Plain text. Escape for the rendering context.
    pub name: String,
    steps: Vec<Step>,
}

#[derive(Debug, Default)]
pub struct Mission {
    controls: Vec<Control>,
    base: Vec<Step>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Plan {
    limits: Limits,
    selected: BTreeMap<i32, u16>,
    actions: Vec<Action>,
}

impl Action {
    // Version 1 record: tag, player, ID, payload. Only spawns are cumulative.
    fn record(self) -> (u8, u8, u16, u32) {
        match self {
            Self::Spawn { player, unit, x, y } => {
                (1, player, unit, u32::from(x) | (u32::from(y) << 16))
            }
            Self::Deaths {
                player,
                unit,
                count,
            } => (2, player, unit, count),
            Self::Unit {
                player,
                unit,
                available,
            } => (3, player, unit, available.into()),
            Self::Upgrade {
                player,
                upgrade,
                level,
                max,
            } => (4, player, upgrade, u16::from_le_bytes([level, max]).into()),
            Self::Tech {
                player,
                tech,
                researched,
                available,
            } => (
                5,
                player,
                tech,
                u16::from_le_bytes([researched as u8, available as u8]).into(),
            ),
        }
    }

    fn validate(self, limits: Limits) -> Result<(), String> {
        match self {
            Self::Spawn { x, y, .. }
                if u32::from(x) >= limits.width || u32::from(y) >= limits.height =>
            {
                Err(format!("spawn ({x},{y}) outside map"))
            }
            Self::Spawn { unit, .. } | Self::Deaths { unit, .. } | Self::Unit { unit, .. }
                if unit >= limits.units =>
            {
                Err(format!("unit {unit} outside {} rows", limits.units))
            }
            Self::Upgrade { upgrade, .. } if upgrade >= limits.upgrades => Err(format!(
                "upgrade {upgrade} outside {} rows",
                limits.upgrades
            )),
            Self::Tech { tech, .. } if tech >= limits.techs => {
                Err(format!("tech {tech} outside {} rows", limits.techs))
            }
            _ => Ok(()),
        }
    }
}

impl Plan {
    pub fn actions(&self) -> &[Action] {
        &self.actions
    }

    /// Stable little-endian agreement input, not authentication or a map hash.
    /// Includes limits, choices in control-ID order and actions in execution order.
    /// Labels and unselected alternatives stay covered by the caller's INI hashes.
    pub fn agreement_bytes(&self) -> Vec<u8> {
        let mut out = b"SCMI\x01".to_vec();
        let limits = self.limits;
        out.extend(limits.width.to_le_bytes());
        out.extend(limits.height.to_le_bytes());
        for value in [
            limits.units,
            limits.upgrades,
            limits.techs,
            self.selected.len() as u16,
        ] {
            out.extend(value.to_le_bytes());
        }
        for (&control, &choice) in &self.selected {
            out.extend(control.to_le_bytes());
            out.extend(choice.to_le_bytes());
        }
        out.extend((self.actions.len() as u32).to_le_bytes());
        for &action in &self.actions {
            let (tag, player, id, payload) = action.record();
            out.extend([tag, player]);
            out.extend(id.to_le_bytes());
            out.extend(payload.to_le_bytes());
        }
        out
    }
}

impl Mission {
    pub fn controls(&self) -> &[Control] {
        &self.controls
    }

    /// One selection per menu. Base settings come first. Preserve order within
    /// each file, regardless of the order the peers supplied their choices.
    /// Reject duplicate assignments, including conflicts across files.
    pub fn plan(&self, choices: &[(i32, u16)], limits: Limits) -> Result<Plan, String> {
        if [limits.width, limits.height]
            .iter()
            .any(|&s| s == 0 || s > MAX_SIDE || s % 32 != 0)
            || [limits.units, limits.upgrades, limits.techs].contains(&0)
        {
            return Err("invalid map dimensions or table counts".into());
        }
        let mut selected = BTreeMap::new();
        for &(id, value) in choices {
            if selected.insert(id, value).is_some() {
                return Err(format!("duplicate selection for control {id}"));
            }
            if !self
                .controls
                .iter()
                .any(|c| c.id == id && c.choice == Some(value))
            {
                return Err(format!("unknown control {id} choice {value}"));
            }
        }
        let mut actions = Vec::new();
        let mut writes = BTreeSet::new();
        let mut append = |file: &str, steps: &[Step]| -> Result<(), String> {
            for &Step { line, action } in steps {
                action
                    .validate(limits)
                    .map_err(|e| format!("{file}:{line}: {e}"))?;
                let (tag, player, id, _) = action.record();
                if tag != 1 && !writes.insert((tag, player, id)) {
                    return Err(format!(
                        "{file}:{line}: repeated assignment for P{} ID {id}",
                        player + 1
                    ));
                }
                actions.push(action);
            }
            Ok(())
        };
        append("availability.ini", &self.base)?;
        for c in &self.controls {
            if let Some(value) = c.choice {
                let chosen = selected
                    .get(&c.id)
                    .ok_or_else(|| format!("missing choice for control {}", c.id))?;
                if value == *chosen {
                    append("briefing.ini", &c.steps)?;
                }
            }
        }
        Ok(Plan {
            limits,
            selected,
            actions,
        })
    }
}

/// None means the file is absent. A present file must contain a valid section.
/// All alternatives are syntax checked. Only the selected ones need to fit
/// the actual map and loaded tables, so invalid alternatives can be diagnosed.
pub fn parse(briefing: Option<&[u8]>, availability: Option<&[u8]>) -> Result<Mission, String> {
    let mut result = Mission::default();
    let mut remaining = MAX_STEPS;
    if let Some(data) = availability {
        let mut players = Vec::new();
        let mut empty = true;
        lines("availability.ini", data, |line, text| {
            if text.starts_with('[') {
                if !players.is_empty() && empty {
                    return Err("empty player section".into());
                }
                players = player_list(
                    bracketed(text)?
                        .strip_prefix("players:")
                        .ok_or("expected players section")?,
                )?;
                empty = true;
            } else {
                if players.is_empty() {
                    return Err("missing players section".into());
                }
                let (key, value) = assignment(text)?;
                let offset = key.find(|c: char| c.is_ascii_digit()).ok_or("missing ID")?;
                let (kind, id) = key.split_at(offset);
                for &player in &players {
                    let action = setting(kind, number(id)?, player, value)?;
                    push(&mut result.base, &mut remaining, line, action)?;
                }
                empty = false;
            }
            Ok(())
        })?;
        if empty {
            return Err("availability.ini: empty or incomplete players section".into());
        }
    }
    if let Some(data) = briefing {
        let controls = &mut result.controls;
        lines("briefing.ini", data, |line, text| {
            if text.starts_with('[') {
                let (id, choice) = header(bracketed(text)?)?;
                if controls.len() >= MAX_CONTROLS {
                    return Err("too many controls".into());
                }
                if controls.iter().any(|c| {
                    c.id == id && (choice.is_none() || c.choice.is_none() || c.choice == choice)
                }) {
                    return Err("duplicate control, choice or label/menu conflict".into());
                }
                controls.push(Control {
                    id,
                    choice,
                    name: String::new(),
                    steps: Vec::new(),
                });
                return Ok(());
            }
            let control = controls.last_mut().ok_or("missing control section")?;
            if let Some((key, value)) = text.split_once('=') {
                if key.trim() == "name" {
                    let name = value.trim();
                    if !control.name.is_empty()
                        || name.is_empty()
                        || name.len() > 512
                        || name.chars().any(char::is_control)
                    {
                        return Err("invalid or repeated control name".into());
                    }
                    control.name = name.to_owned();
                    return Ok(());
                }
            }
            if control.choice.is_none() {
                return Err("actions on a display label".into());
            }
            effects(text, |action| {
                push(&mut control.steps, &mut remaining, line, action)
            })
        })?;
        if controls.is_empty() || controls.iter().any(|c| c.name.is_empty()) {
            return Err("briefing.ini: expected named controls".into());
        }
    }
    Ok(result)
}

fn lines(
    file: &str,
    data: &[u8],
    mut visit: impl FnMut(usize, &str) -> Result<(), String>,
) -> Result<(), String> {
    if data.len() > MAX_BYTES {
        return Err(format!("{file}: file too large"));
    }
    let input = std::str::from_utf8(data).map_err(|_| format!("{file}: invalid UTF-8"))?;
    for (i, line) in input.trim_start_matches('\u{feff}').lines().enumerate() {
        if line.len() > 2048 || line.chars().any(|c| c.is_control() && c != '\t') {
            return Err(format!("{file}:{}: invalid or oversized line", i + 1));
        }
        let text = line.split_once('#').map_or(line, |(t, _)| t).trim();
        if !text.is_empty() {
            visit(i + 1, text).map_err(|e| format!("{file}:{}: {e}", i + 1))?;
        }
    }
    Ok(())
}

fn push(
    steps: &mut Vec<Step>,
    remaining: &mut usize,
    line: usize,
    action: Action,
) -> Result<(), String> {
    *remaining = remaining
        .checked_sub(1)
        .ok_or("too many expanded actions")?;
    steps.push(Step { line, action });
    Ok(())
}

fn number<T: std::str::FromStr>(text: &str) -> Result<T, String> {
    if text.is_empty() || !text.bytes().all(|c| c.is_ascii_digit()) {
        return Err("expected unsigned decimal integer".into());
    }
    text.parse().map_err(|_| "integer out of range".into())
}

fn assignment(text: &str) -> Result<(&str, &str), String> {
    let (key, value) = text.split_once('=').ok_or("expected assignment")?;
    Ok((key.trim(), value.trim()))
}

fn bracketed(text: &str) -> Result<&str, String> {
    text.strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .ok_or_else(|| "expected brackets".into())
}

fn header(text: &str) -> Result<(i32, Option<u16>), String> {
    let mut tokens = text.split_ascii_whitespace();
    let id = tokens
        .next()
        .and_then(|s| s.strip_prefix("control:"))
        .ok_or("expected control")?;
    if id.starts_with('+') {
        return Err("invalid control ID".into());
    }
    let id = id.parse::<i32>().map_err(|_| "invalid control ID")?;
    let Some(choice) = tokens.next() else {
        return Ok((id, None));
    };
    let choice = number(choice.strip_prefix("choice:").ok_or("expected choice")?)?;
    if choice == 0 || tokens.next().is_some() {
        return Err("invalid choice section".into());
    }
    Ok((id, Some(choice)))
}

fn player(text: &str) -> Result<u8, String> {
    let slot = number::<u8>(text)?;
    if !(1..=12).contains(&slot) {
        return Err("player must be 1..12".into());
    }
    Ok(slot - 1)
}

fn player_list(text: &str) -> Result<Vec<u8>, String> {
    let mut players = Vec::new();
    for part in text.split(',') {
        let slot = player(part.trim())?;
        if players.contains(&slot) {
            return Err("repeated player".into());
        }
        players.push(slot);
    }
    Ok(players)
}

fn unit_id(id: u16) -> Result<u16, String> {
    if (228..=260).contains(&id) {
        return Err("reserved unit ID".into());
    }
    Ok(id)
}

fn setting(kind: &str, id: u16, player: u8, value: &str) -> Result<Action, String> {
    if kind == "unit" {
        let available = match value {
            "0" => false,
            "1" => true,
            _ => return Err("expected 0 or 1".into()),
        };
        return Ok(Action::Unit {
            player,
            unit: unit_id(id)?,
            available,
        });
    }
    let (start, max) = value.split_once(',').ok_or("expected start,max")?;
    let (level, max) = (number::<u8>(start.trim())?, number::<u8>(max.trim())?);
    if level > max {
        return Err("starting level exceeds maximum".into());
    }
    match kind {
        "upgrade" if id == 61 => Err("reserved upgrade ID".into()),
        "upgrade" => Ok(Action::Upgrade {
            player,
            upgrade: id,
            level,
            max,
        }),
        "tech" if id == 44 => Err("reserved tech ID".into()),
        "tech" if max <= 1 => Ok(Action::Tech {
            player,
            tech: id,
            researched: level == 1,
            available: max == 1,
        }),
        "tech" => Err("tech levels must be 0 or 1".into()),
        _ => Err("unknown availability directive".into()),
    }
}

fn effects(text: &str, mut add: impl FnMut(Action) -> Result<(), String>) -> Result<(), String> {
    if !text.contains('=') {
        let tokens: Vec<_> = text.split_ascii_whitespace().collect();
        let ["spawn", unit, x, y, slot] = tokens.as_slice() else {
            return Err("expected spawn unit x y player".into());
        };
        return add(Action::Spawn {
            player: player(slot)?,
            unit: unit_id(number(unit)?)?,
            x: number(x)?,
            y: number(y)?,
        });
    }
    let (key, value) = assignment(text)?;
    let (command, list) = match key.find('[') {
        Some(i) => (&key[..i], Some(&key[i..])),
        None => (key, None),
    };
    let tokens: Vec<_> = command.split_ascii_whitespace().collect();
    match (tokens.as_slice(), list) {
        (["deaths", unit, slot], None) => add(Action::Deaths {
            player: player(slot)?,
            unit: unit_id(number(unit)?)?,
            count: number(value)?,
        }),
        ([directive, id], Some(list)) => {
            let kind = directive
                .strip_suffix("_availability")
                .ok_or("expected availability directive")?;
            for slot in player_list(bracketed(list)?)? {
                add(setting(kind, number(id)?, slot, value)?)?;
            }
            Ok(())
        }
        _ => Err("unknown briefing directive".into()),
    }
}

#[cfg(test)]
#[path = "mission_tests.rs"]
mod tests;

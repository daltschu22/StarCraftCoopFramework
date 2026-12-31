//! Only observations from the local client can establish an outcome.
//! Pair the resulting digest with the other commander's report before saving.
use crate::{
    campaign::{Mission, Report},
    maps::sha,
    scenario::{Marker, Records},
};
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use std::collections::BTreeMap;

pub fn reference_records(id: &str) -> Result<Records> {
    let mut records = Records::new();
    let mut by_number = BTreeMap::new();
    for line in include_str!("../../route/records.tsv").lines().skip(1) {
        let col: Vec<_> = line.split('\t').collect();
        if col[0] != id {
            continue;
        }
        let record = col[1].parse()?;
        let target = if col[5].is_empty() {
            None
        } else {
            let event = sc1_coop_route::EVENTS
                .lines()
                .skip(1)
                .map(|l| l.split('\t').collect::<Vec<_>>())
                .find(|e| e[0] == id && e[3] == col[5] && e[4] == col[1])
                .context("Invalid route marker")?;
            Some((col[5].into(), event[5].parse()?))
        };
        let marker = Marker {
            roles: col[2].into(),
            record,
            target,
        };
        ensure!(
            records.insert(col[3].to_owned(), marker.clone()).is_none(),
            "Duplicate trigger"
        );
        by_number.insert(col[1], marker);
    }
    let mut alias = |orig: &str, new: &str, n: &str| -> Result<()> {
        let marker = by_number.get(n).context("Invalid trigger alias")?;
        ensure!(
            records.get(orig) == Some(marker)
                && marker.target.is_none()
                && records.insert(new.into(), marker.clone()).is_none(),
            "Invalid scenario alias"
        );
        Ok(())
    };
    match id {
        "BZ02" => alias("88464a53", "14851751", "49")?,
        "BT06" => alias("fcfde8f9", "f0c9de9a", "23")?,
        _ => (),
    }
    for line in include_str!("../../route/views.tsv").lines().skip(1) {
        let f: Vec<_> = line.split('\t').collect();
        if f[0] == id {
            alias(f[3], f[4], f[1])?;
        }
    }
    Ok(records)
}
#[derive(Debug, Deserialize)]
pub struct Observation {
    pub frame: u32,
    pub state: State,
}
#[derive(Debug, Deserialize)]
pub struct State {
    pub result: [u8; 2],
    pub drop: [u8; 2],
    pub force: [u8; 2],
    pub centers: [u32; 2],
    pub next: u32,
    pub objectives: [u32; 2],
}
#[derive(Debug)]
pub struct Change<'a> {
    pub frame: u32,
    pub role: usize,
    pub marker: Option<&'a Marker>,
    pub cursor: u32,
    pub crossed: bool,
}
pub fn change<'a>(records: &'a Records, line: &str) -> Result<Change<'a>> {
    let f: Vec<_> = line.split(' ').collect();
    ensure!(
        f.len() == 8
            && f[3].len() == 8
            && f[3]
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()),
        "Invalid live trigger"
    );
    let role = f[1].parse::<usize>()?;
    let marker = records.get(f[3]);
    ensure!(
        role < 2 && marker.is_none_or(|r| r.roles.contains(if role == 0 { '1' } else { '2' })),
        "Trigger ran for wrong player"
    );
    let _index = f[2].parse::<u32>()?;
    let prior = f[4].parse::<u32>()?;
    let _previous = f[5].parse::<u32>()?;
    let flags = f[6].parse::<u32>()?;
    let cursor = f[7].parse::<u32>()?;
    let crossed = marker
        .and_then(|m| m.target.as_ref())
        .is_some_and(|(_, pos)| prior & 8 == 0 && flags & 1 == 1 && cursor >= *pos);
    Ok(Change {
        frame: f[0].parse()?,
        role,
        marker,
        cursor,
        crossed,
    })
}
fn branch<'a>(
    mission: &Mission,
    changes: &[Change<'a>],
    states: &[Observation],
    end: &Observation,
) -> Result<&'a Marker> {
    let choices = changes
        .iter()
        .filter(|c| c.frame <= end.frame && c.marker.is_some_and(|m| m.target.is_some()))
        .collect::<Vec<_>>();
    let first = choices
        .iter()
        .find(|c| c.crossed)
        .context("Missing decision marker")?;
    let selected = first.marker.context("Unknown branch")?;
    let mut seen = [false; 2];
    let mut paths = [vec![], vec![]];
    let mut interrupted = false;
    for c in &choices {
        let m = c.marker.context("No decision trigger")?;
        if m.record != selected.record {
            ensure!(!c.crossed && c.frame < first.frame, "Conflicting decisions");
            interrupted = true
        }
        paths[c.role].push((c.frame, m.record, c.cursor, c.crossed));
        if c.crossed {
            seen[c.role] = true;
        }
        if mission.id == "BZ03" {
            let dest = &m.target.as_ref().context("Missing destination")?.0;
            let row = include_str!("../../route/bridge.tsv")
                .lines()
                .skip(1)
                .map(|l| l.split('\t').collect::<Vec<_>>())
                .find(|cols| cols[0] == dest)
                .context("Missing colony route")?;
            let state = states
                .iter()
                .find(|s| s.frame == c.frame)
                .context("Missing ownership evidence")?;
            ensure!(
                state.state.centers == [row[3].parse::<u32>()?, row[4].parse()?],
                "Center ownership differs"
            );
        }
    }
    ensure!(seen == [true, true], "Incomplete decision trigger");
    ensure!(
        !interrupted || (matches!(mission.id.as_str(), "BT04" | "BZ03") && paths[0] == paths[1]),
        "Different decision sequences"
    );
    let dest = &selected.target.as_ref().context("Missing branch")?.0;
    if mission.id == "BZ09" {
        ensure!(
            end.state.next == if dest == "BZbonus" { 1 } else { 2 },
            "Next scenario differs"
        )
    }
    Ok(selected)
}

#[derive(Default, Deserialize)]
pub struct Trace {
    pub rows: Vec<(String, String)>,
    pub samples: Vec<(u32, String, String)>,
    pub result: Option<[u8; 2]>,
    #[serde(rename = "teamRole")]
    pub team_role: Option<usize>,
}
impl Trace {
    /// Validate a bounded prefix before the outcome is known. Keep route
    /// markers for the ordinary end-of-game branch checks on both sides.
    pub fn compact(&self, mission: &Mission, records: &Records) -> Result<serde_json::Value> {
        ensure!(
            self.result.is_none() && self.samples.is_empty() && !self.rows.is_empty(),
            "Unexpected partial result"
        );
        let mut keep = Vec::new();
        let mut events = 0u32;
        let mut latest = 0;
        let mut last_state = None;
        for (index, (kind, raw)) in self.rows.iter().enumerate() {
            let frame = match kind.as_str() {
                "TRIG" => {
                    let c = change(records, raw)?;
                    if c.marker.is_some_and(|m| m.target.is_some()) {
                        keep.push(index);
                    } else if c.marker.is_some() {
                        events += 1;
                    }
                    c.frame
                }
                "STATE" => {
                    let s: Observation = serde_json::from_str(raw)?;
                    ensure!(
                        s.state.drop == [0, 0] && s.state.force[0] == s.state.force[1],
                        "Drop or different teams"
                    );
                    ensure!(
                        !s.state.result.iter().all(|r| matches!(r, 2 | 3)),
                        "Terminal state in prefix"
                    );
                    last_state = Some(s.frame.max(last_state.unwrap_or(0)));
                    // This route also checks colony ownership at each marker.
                    if mission.id == "BZ03" {
                        keep.push(index);
                    }
                    s.frame
                }
                _ => anyhow::bail!("Unexpected prefix row"),
            };
            latest = latest.max(frame);
        }
        Ok(
            serde_json::json!({"digest":sha(serde_json::to_vec(&self.rows)?), "events":events, "latest":latest, "lastState":last_state, "keep":keep}),
        )
    }

    pub fn summary(&self, mission: &Mission, records: &Records) -> Result<Report> {
        let (mut states, mut changes, mut dialogs, mut entries) = (vec![], vec![], vec![], vec![]);
        for row in &self.rows {
            match row.0.as_str() {
                "DIALOG" => dialogs.push(row.1.as_str()),
                "TRIG" => {
                    let c = change(records, &row.1)?;
                    entries.push((c.frame, row));
                    changes.push(c)
                }
                "STATE" => {
                    let s: Observation = serde_json::from_str(&row.1)?;
                    ensure!(
                        s.state.drop == [0, 0] && s.state.force[0] == s.state.force[1],
                        "Drop or different teams"
                    );
                    entries.push((s.frame, row));
                    states.push(s)
                }
                _ => (),
            }
        }
        let end = states
            .iter()
            .find(|s| s.state.result.iter().all(|r| matches!(r, 2 | 3)))
            .context("Missing terminal state")?;
        let win = dialogs == ["victory"];
        ensure!(win || dialogs == ["defeat"], "Missing or unexpected dialog");
        let expected = if win { [3, 3] } else { [2, 2] };
        // In Top vs Bottom the first eliminated client receives a provisional
        // result. It must stay connected through both final defeats. A
        // provisional report can never confirm a victory or advance a save.
        let watched_loss = !win
            && mission.id == "C01"
            && self.team_role.is_some_and(|role| {
                let (pending, eliminated) = match role {
                    0 => ([1, 0], [2, 0]),
                    1 => ([0, 1], [0, 2]),
                    _ => return false,
                };
                self.result == Some(pending)
                    && states.iter().any(|s| {
                        s.frame < end.frame
                            && s.state.result == eliminated
                            && s.state.force == [1, 1]
                    })
            });
        ensure!(
            (self.result == Some(expected) || watched_loss)
                && states
                    .iter()
                    .all(|s| s.frame < end.frame || s.state.result == expected),
            "Different results"
        );
        let frame = end.frame;
        let through = self
            .samples
            .iter()
            .filter(|(f, _, _)| *f <= frame)
            .collect::<Vec<_>>();
        ensure!(
            through.len() == (frame / 240 + 1) as usize
                && through
                    .iter()
                    .enumerate()
                    .all(|(i, (f, t, h))| i * 240 == *f as usize
                        && !t.is_empty()
                        && t.bytes().all(|c| c.is_ascii_digit())
                        && h.len() == 16
                        && h.bytes()
                            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())),
            "Missing simulation samples"
        );
        let shared = entries
            .into_iter()
            .filter_map(|(f, row)| (f <= frame).then_some(row))
            .collect::<Vec<_>>();
        let mut report = Report {
            proposal: None,
            trace: if win { "win" } else { "loss" }.into(),
            frame,
            samples: through.len() as u32,
            events: changes
                .iter()
                .filter(|c| c.frame <= frame && c.marker.is_some())
                .count()
                .try_into()?,
            digest: sha(serde_json::to_vec(&(&through, shared))?),
            record: None,
            destination: None,
        };
        if win && mission.next == "branch" {
            let m = branch(mission, &changes, &states, end)?;
            report.record = Some(m.record);
            report.destination = m.target.as_ref().map(|(d, _)| d.clone());
            report.trace = format!("win,record:{}", m.record);
        }
        Ok(report)
    }
}
#[test]
fn reference_markers_match_routes() {
    for mission in crate::campaign::Catalog::reference().iter() {
        let records = reference_records(&mission.id).unwrap();
        for (record, dest) in &mission.targets {
            assert!(
                records
                    .values()
                    .any(|v| v.record == *record
                        && v.target.as_ref().is_some_and(|(d, _)| d == dest))
            );
        }
    }
}

//! Map decisions for the supplied 1.2.3.35 pack. No game access or network I/O.
//! One Attempt per player per match. Feed only committed, executed actions.
#![forbid(unsafe_code)]

pub const MAPS: &str = include_str!("../maps.tsv");
pub const EVENTS: &str = include_str!("../events.tsv");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Map {
    pub id: &'static str,
    pub next: &'static str,
    /// One-based map slots, in persistent role order. BW indexes are these minus one.
    pub slots: [u8; 2],
    pub races: [&'static str; 2],
    pub sha256: &'static str,
    pub scenario_sha256: &'static str,
    pub path: &'static str,
    pub title: &'static str,
}

pub fn maps() -> impl Iterator<Item = Map> {
    MAPS.lines().skip(1).map(|line| {
        let f: Vec<_> = line.split('\t').collect();
        Map {
            id: f[0],
            next: f[1],
            slots: [f[2].parse().unwrap(), f[3].parse().unwrap()],
            races: [f[4], f[5]],
            sha256: f[6],
            scenario_sha256: f[7],
            path: f[8],
            title: f[9],
        }
    })
}
pub fn lookup(id: &str) -> Option<Map> {
    maps().find(|m| m.id == id)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Victory,
    Defeat,
    Disconnected,
    Unknown,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Advance(Map),
    EpisodeComplete,
    Retry,
    Hold(&'static str),
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Match {
    /// A new ID for each retry. Both peers must agree on role order.
    pub attempt_id: u64,
    pub roles: [u64; 2],
    pub map: Map,
}
#[derive(Debug)]
pub struct Attempt {
    game: Match,
    reporter: u64,
    branch: Option<&'static str>,
    conflict: bool,
    signals: Vec<(u8, u32, &'static str, u32)>,
}
#[derive(Debug)]
pub struct Report {
    game: Match,
    reporter: u64,
    outcome: Outcome,
    branch: Option<&'static str>,
    conflict: bool,
}

impl Attempt {
    /// Supply the digest of the actual local map file, measured before launch.
    pub fn start(game: Match, reporter: u64, local_sha256: &str) -> Result<Self, &'static str> {
        if game.roles[0] == game.roles[1] || !game.roles.contains(&reporter) {
            return Err("invalid roster");
        }
        if lookup(game.map.id) != Some(game.map) || local_sha256 != game.map.sha256 {
            return Err("unknown map or different build");
        }
        let signals = EVENTS
            .lines()
            .skip(1)
            .filter_map(|line| {
                let mut p = line.split('\t');
                if p.next()? != game.map.id {
                    return None;
                }
                Some((
                    p.next()?.parse().ok()?,
                    p.next()?.parse().ok()?,
                    p.next()?,
                    p.next()?.parse().ok()?,
                ))
            })
            .collect();
        Ok(Self {
            game,
            reporter,
            branch: None,
            conflict: false,
            signals,
        })
    }

    /// Only call for executed TRIG actions, never while enumerating map data.
    /// No allocation or I/O in this path. Identical repeats are harmless.
    pub fn executed(&mut self, kind: u8, string_id: u32) {
        if kind != 9 && kind != 41 {
            return;
        }
        self.note_signal(|op, id, _| (op, id) == (kind, string_id));
    }

    /// A verified map's original, one-based TRIG record advanced past its
    /// decision marker. Distinct from observing a particular action handler.
    pub fn observed_record(&mut self, record: u32) {
        self.note_signal(|_, _, n| record == n);
    }

    fn note_signal(&mut self, matches: impl Fn(u8, u32, u32) -> bool) {
        for &(op, id, to, record) in &self.signals {
            if matches(op, id, record) {
                if self.branch.is_some_and(|prev| prev != to) {
                    self.conflict = true;
                }
                self.branch = Some(to);
            }
        }
    }

    /// A CHK action is 32 bytes. This does not assume a runtime pointer layout.
    pub fn executed_chk_action(&mut self, a: &[u8; 32]) {
        if a[28] & 2 == 0 {
            self.executed(a[26], u32::from_le_bytes([a[4], a[5], a[6], a[7]]));
        }
    }

    pub fn finish(self, outcome: Outcome) -> Report {
        Report {
            game: self.game,
            reporter: self.reporter,
            outcome,
            branch: self.branch,
            conflict: self.conflict,
        }
    }
}

/// The coordinator must bind reports to authenticated peers and the current attempt.
/// A decision is a proposal. Only the coordinator may persist it once.
pub fn agree(expected: Match, a: &Report, b: &Report) -> Decision {
    use Decision::*;
    if a.game != expected || b.game != expected || a.reporter == b.reporter {
        return Hold("different attempt, map, roles or duplicate reporter");
    }
    if a.outcome == Outcome::Defeat && b.outcome == Outcome::Defeat {
        return Retry;
    }
    if a.outcome != Outcome::Victory || b.outcome != Outcome::Victory {
        return Hold("two confirmed wins required");
    }
    if a.conflict || b.conflict || a.branch != b.branch {
        return Hold("branch disagreement");
    }
    let next = match expected.map.next {
        "end" => return EpisodeComplete,
        "branch" => match a.branch {
            Some(next) => next,
            None => return Hold("no confirmed branch event"),
        },
        fixed => fixed,
    };
    lookup(next)
        .map(Advance)
        .unwrap_or(Hold("unknown destination"))
}

/// A display hint for build 13515. Never use a candidate index to launch a map.
/// Several native indices can belong to the same stage, and multiple co-op
/// scenarios can have the same total but different unit owners.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CampaignStage {
    pub stage: &'static str,
    pub candidate_indices: &'static str,
    /// In P4, P8 order. Missing outside the Brood War Zerg 4 variants.
    pub centers: Option<[u8; 2]>,
    /// Candidate interlude after a win, including end-of-episode interludes.
    pub after_marker: Option<u16>,
}

pub fn campaign_stage(map: Map) -> Option<CampaignStage> {
    if lookup(map.id)? != map {
        return None;
    }
    let row = include_str!("../bridge.tsv")
        .lines()
        .skip(1)
        .find(|row| row.split_once('\t').is_some_and(|(id, _)| id == map.id))?;
    let mut parts = row.split('\t').skip(1);
    let stage = parts.next()?;
    let candidate_indices = parts.next()?;
    let centers = match (parts.next()?, parts.next()?) {
        ("", "") if stage != "BZ04" => None,
        (a, b) if stage == "BZ04" => {
            let a = a.parse::<u8>().ok()?;
            let b = b.parse::<u8>().ok()?;
            if map.slots != [4, 8] || a.checked_add(b)? > 5 {
                return None;
            }
            Some([a, b])
        }
        _ => return None,
    };
    let after_marker = match parts.next()? {
        "" => None,
        n => Some(n.parse().ok()?),
    };
    Some(CampaignStage {
        stage,
        candidate_indices,
        centers,
        after_marker,
    })
}

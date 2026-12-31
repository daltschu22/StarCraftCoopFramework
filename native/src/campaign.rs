use anyhow::{Context, Result, ensure};
use sc1_coop_route as route;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Regular,
    Easy,
}
impl Level {
    pub fn name(self) -> &'static str {
        match self {
            Self::Regular => "regular",
            Self::Easy => "easy",
        }
    }
    pub fn parse(s: &str) -> Result<Self> {
        match s {
            "regular" => Ok(Self::Regular),
            "easy" => Ok(Self::Easy),
            _ => anyhow::bail!("Choose Regular or Easy"),
        }
    }
}
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Hub {
    pub requires: Vec<String>,
    pub then: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SoloResult {
    pub result: u8,
    pub records: Vec<u32>,
    pub proposal: Option<Proposal>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Mission {
    pub id: String,
    pub title: String,
    pub slots: Vec<u8>,
    pub races: Vec<String>,
    pub hub: Option<Hub>,
    pub digest: String,
    pub easy: bool,
    pub next: String,
    pub targets: Vec<(u32, String)>,
}
impl Mission {
    pub fn destination(&self, record: Option<u32>) -> Option<&str> {
        match self.next.as_str() {
            "end" => None,
            "branch" => self
                .targets
                .iter()
                .find(|(n, _)| Some(*n) == record)
                .map(|(_, name)| name.as_str()),
            s => Some(s),
        }
    }
    pub fn summary(&self) -> Value {
        json!({"id":self.id,"title":self.title,"races":self.races,"easyAvailable":self.easy})
    }
}
#[derive(Debug, Clone)]
pub struct Catalog {
    missions: Vec<Mission>,
    custom: bool,
    pub(crate) values: bool,
}
impl Catalog {
    pub fn reference() -> Self {
        let missions = route::maps()
            .map(|m| Mission {
                id: m.id.into(),
                title: m.title.into(),
                digest: m.sha256.into(),
                slots: m.slots.to_vec(),
                races: m.races.map(String::from).to_vec(),
                hub: None,
                easy: true,
                next: m.next.into(),
                targets: route::EVENTS
                    .lines()
                    .skip(1)
                    .filter_map(|line| {
                        let mut fields = line.split('\t');
                        if fields.next() != Some(m.id) {
                            return None;
                        }
                        let dest = fields.nth(2)?;
                        Some((fields.next()?.parse().ok()?, dest.to_owned()))
                    })
                    .collect(),
            })
            .collect();
        Self {
            missions,
            custom: false,
            values: false,
        }
    }
    pub fn custom(missions: Vec<Mission>) -> Result<Self> {
        Self::custom_with_values(missions, false)
    }
    pub fn custom_with_values(missions: Vec<Mission>, values: bool) -> Result<Self> {
        ensure!((1..=99).contains(&missions.len()), "Choose one to 99 maps.");
        let players = missions[0].slots.len();
        let hubs = missions.iter().any(|m| m.hub.is_some());
        let mut reachable = std::collections::HashSet::from(["C01"]);
        for (i, m) in missions.iter().enumerate() {
            ensure!(
                !hubs || reachable.contains(m.id.as_str()),
                "Unreachable mission"
            );
            let later = |id: &str| missions[i + 1..].iter().any(|other| other.id == id);
            ensure!(
                m.id == format!("C{:02}", i + 1)
                    && valid_hash(&m.digest)
                    && (1..=2).contains(&players)
                    && m.slots.len() == players
                    && m.races.len() == players
                    && m.slots.iter().all(|p| (1..=8).contains(p))
                    && m.slots.windows(2).all(|p| p[0] < p[1])
                    && m.races
                        .iter()
                        .all(|r| matches!(r.as_str(), "Z" | "P" | "T")),
                "Invalid map identity"
            );
            if m.next == "branch" {
                let mut records = std::collections::HashSet::new();
                let mut destinations = std::collections::HashSet::new();
                for (record, to) in &m.targets {
                    ensure!(
                        *record != 0 && records.insert(record) && later(to),
                        "Invalid branch"
                    );
                    reachable.insert(to.as_str());
                    destinations.insert(to);
                }
                ensure!(destinations.len() >= 2, "Need two destinations");
                if let Some(hub) = &m.hub {
                    let mut unique = std::collections::HashSet::new();
                    ensure!(
                        !hub.requires.is_empty()
                            && hub
                                .requires
                                .iter()
                                .all(|id| destinations.contains(id) && unique.insert(id))
                            && missions
                                .iter()
                                .filter(|child| destinations.contains(&child.id))
                                .all(|child| child.next == m.id)
                            && (hub.then == "end"
                                || later(&hub.then) && !destinations.contains(&hub.then)),
                        "Invalid hub requirements, return path or exit"
                    );
                    reachable.insert(hub.then.as_str());
                }
            } else {
                let returns = missions[..i].iter().any(|h| {
                    h.id == m.next && h.hub.is_some() && h.targets.iter().any(|(_, to)| *to == m.id)
                });
                reachable.insert(&m.next);
                ensure!(
                    m.hub.is_none()
                        && m.targets.is_empty()
                        && (m.next == "end" || later(&m.next) || returns),
                    "Invalid destination"
                );
            }
        }
        Ok(Self {
            missions,
            custom: true,
            values,
        })
    }
    pub fn iter(&self) -> impl Iterator<Item = &Mission> {
        self.missions.iter()
    }
    pub fn get(&self, id: &str) -> Result<&Mission> {
        self.iter().find(|m| m.id == id).context("Unknown mission")
    }
    pub fn is_custom(&self) -> bool {
        self.custom
    }
    pub fn solo(&self) -> bool {
        self.custom && self.missions[0].slots.len() == 1
    }

    pub fn has_hubs(&self) -> bool {
        self.missions.iter().any(|m| m.hub.is_some())
    }

    // The last required side mission goes to the exit instead of replaying
    // the hub. Repeated victories count once, independently of attempt IDs.
    pub fn victory(&self, map: &Mission, record: Option<u32>, won: &[String]) -> Decision {
        let Some(to) = map.destination(record) else {
            return if map.next == "end" {
                Decision::End
            } else {
                Decision::Hold
            };
        };
        if let Ok(target) = self.get(to)
            && let Some(hub) = &target.hub
            && hub
                .requires
                .iter()
                .all(|id| *id == map.id || won.contains(id))
        {
            return if hub.then == "end" {
                Decision::End
            } else {
                Decision::Next(hub.then.clone())
            };
        }
        Decision::Next(to.into())
    }

    pub fn agree(&self, id: &str, attempt: u64, reports: [&Report; 2]) -> Decision {
        self.agree_with_wins(id, attempt, reports, &[])
    }

    pub fn agree_with_wins(
        &self,
        id: &str,
        attempt: u64,
        reports: [&Report; 2],
        won: &[String],
    ) -> Decision {
        use Decision::*;
        let [a, b] = reports;
        let Ok(map) = self.get(id) else { return Hold };
        if self.solo()
            || attempt == 0
            || a != b
            || !valid_hash(&a.digest)
            || a.samples != a.frame / 240 + 1
        {
            return Hold;
        }
        match (&a.proposal, self.values) {
            (Some(p), true)
                if valid_hash(&p.from) && crate::values::Values::parse(&p.values).is_ok() => {}
            (None, false) => {}
            _ => return Hold,
        }
        let win = if let Some(record) = a.record {
            if map.next != "branch"
                || a.trace != format!("win,record:{record}")
                || a.destination.is_none()
                || map.destination(Some(record)) != a.destination.as_deref()
            {
                return Hold;
            }
            true
        } else {
            if a.destination.is_some() {
                return Hold;
            }
            match a.trace.as_str() {
                "loss" => false,
                "win" if map.next != "branch" => true,
                _ => return Hold,
            }
        };
        if self.custom {
            if !win {
                return Retry;
            }
            return self.victory(map, a.record, won);
        }
        let Some(m) = route::lookup(id) else {
            return Hold;
        };
        let game = route::Match {
            map: m,
            attempt_id: attempt,
            roles: [1001, 1002],
        };
        let pair = game.roles.map(|role| {
            let mut run = route::Attempt::start(game, role, &map.digest).ok()?;
            if let Some(n) = a.record {
                run.observed_record(n)
            }
            Some(run.finish(if win {
                route::Outcome::Victory
            } else {
                route::Outcome::Defeat
            }))
        });
        let [Some(left), Some(right)] = pair else {
            return Hold;
        };
        match route::agree(game, &left, &right) {
            route::Decision::Advance(dest) => Next(dest.id.into()),
            route::Decision::EpisodeComplete => End,
            route::Decision::Retry => Retry,
            route::Decision::Hold(_) => Hold,
        }
    }
}
pub fn valid_hash(v: &str) -> bool {
    v.len() == 64
        && v.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Proposal {
    pub from: String,
    pub values: String,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub struct Report {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proposal: Option<Proposal>,
    pub trace: String,
    pub frame: u32,
    pub samples: u32,
    pub events: u32,
    pub digest: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub destination: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "next", rename_all = "UPPERCASE")]
pub enum Decision {
    Next(String),
    End,
    Retry,
    Hold,
}
impl Decision {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Next(_) => "NEXT",
            Self::End => "END",
            Self::Retry => "RETRY",
            Self::Hold => "HOLD",
        }
    }
}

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
pub struct Mission {
    pub id: String,
    pub title: String,
    pub slots: [u8; 2],
    pub races: [String; 2],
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
                slots: m.slots,
                races: m.races.map(String::from),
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
        for (i, m) in missions.iter().enumerate() {
            let later = |id: &str| missions[i + 1..].iter().any(|other| other.id == id);
            ensure!(
                m.id == format!("C{:02}", i + 1)
                    && valid_hash(&m.digest)
                    && m.slots[0] > 0
                    && m.slots[0] < m.slots[1]
                    && m.slots[1] <= 8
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
                    destinations.insert(to);
                }
                ensure!(destinations.len() >= 2, "Need two destinations");
            } else {
                ensure!(
                    m.targets.is_empty() && (m.next == "end" || later(&m.next)),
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
    pub fn agree(&self, id: &str, attempt: u64, reports: [&Report; 2]) -> Decision {
        use Decision::*;
        let [a, b] = reports;
        let Ok(map) = self.get(id) else { return Hold };
        if attempt == 0 || a != b || !valid_hash(&a.digest) || a.samples != a.frame / 240 + 1 {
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
            return match map.destination(a.record) {
                Some(to) => Next(to.into()),
                None if map.next == "end" => End,
                _ => Hold,
            };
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

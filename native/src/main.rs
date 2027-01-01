#![forbid(unsafe_code)]
//! Local desktop protocol. One request per invocation for transactional
//! operations. Only a private room needs a long-lived transport process.
mod channel;

use anyhow::{Context, Result, ensure};
use coop_desktop::{
    campaign::{Catalog, Decision, Level, Mission, Report, SoloResult},
    maps::{self, Roster},
    results::{self, Trace},
    room,
    scenario::{self, Records},
    store::{Autosave, Saved, Store},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, Read},
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase", deny_unknown_fields)]
enum Request {
    Interfaces,
    Install {
        path: PathBuf,
    },
    Stage {
        source: PathBuf,
        folder: PathBuf,
        id: String,
        views: bool,
        level: Level,
    },
    Setup {
        file: PathBuf,
        digest: String,
        game: Uuid,
        seed: u32,
        id: String,
        custom: Option<Roster>,
        solo: bool,
    },
    Summary {
        id: String,
        mission: Option<Mission>,
        records: Option<Records>,
        trace: Trace,
        #[serde(default)]
        compact: bool,
    },
    Campaign {
        missions: Option<Vec<Mission>>,
        #[serde(default)]
        values: bool,
        dir: PathBuf,
        action: Action,
    },
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    Identity,
    Bind {
        family: String,
    },
    Preview {
        source: String,
    },
    ImportSave {
        source: String,
        id: String,
        revision: String,
    },
    List,
    Create {
        mission: String,
    },
    Current {
        id: String,
    },
    Start {
        saved: Saved,
        guest: String,
        level: Level,
        resume: Option<Autosave>,
    },
    Recovery {
        saved: Saved,
    },
    Checkpoint {
        saved: Saved,
        snapshot: Autosave,
        peer: String,
    },
    SoloResult {
        saved: Saved,
        result: SoloResult,
    },
    Agree {
        #[serde(default)]
        won: Vec<String>,
        id: String,
        attempt: u64,
        reports: [Value; 2],
    },
    Settle {
        saved: Saved,
        decision: Decision,
        reports: Option<[Value; 2]>,
    },
}

// The transaction token stays in the local launcher. Only list() is used
// for the home screen, which omits guest identity and active match IDs.
fn token(saved: Saved) -> Value {
    let mut token = json!({"id":saved.id,"attempt":saved.attempt,"mission":saved.mission,
        "updated":saved.updated,"difficulty":saved.difficulty,"completed":saved.completed,
        "won":saved.won, "guest":saved.guest,"active":saved.active,"digest":saved.digest});
    if let Some(raw) = saved.values {
        token["values"] = Value::String(raw);
    }
    token
}

fn pair(values: [Value; 2]) -> Option<[Report; 2]> {
    let [a, b] = values;
    Some([
        serde_json::from_value(a).ok()?,
        serde_json::from_value(b).ok()?,
    ])
}

fn campaign(dir: &Path, catalog: Catalog, action: Action) -> Result<Value> {
    if let Action::Agree {
        won,
        id,
        attempt,
        reports,
    } = action
    {
        let decision = pair(reports).map_or(Decision::Hold, |r| {
            catalog.agree_with_wins(&id, attempt, r.each_ref(), &won)
        });
        return Ok(json!(decision));
    }
    let mut store = Store::open(dir, catalog)?;
    Ok(match action {
        Action::Identity => json!(store.identity),
        Action::Bind { family } => {
            store.bind(&family)?;
            Value::Null
        }
        Action::Preview { source } => store.migrate(dir, &source, None)?,
        Action::ImportSave {
            source,
            id,
            revision,
        } => store.migrate(dir, &source, Some((&id, &revision)))?,
        Action::List => json!(store.list()?),
        Action::Create { mission } => token(store.create(&mission)?),
        Action::Current { id } => token(store.current(&id)?),
        Action::Start {
            saved,
            guest,
            level,
            resume,
        } => token(store.start_from(&saved, &guest, level, resume.as_ref())?),
        Action::Recovery { saved } => json!(store.recovery(&saved)?),
        Action::Checkpoint {
            saved,
            snapshot,
            peer,
        } => {
            store.checkpoint(&saved, &snapshot, &peer)?;
            Value::Null
        }
        Action::SoloResult { saved, result } => {
            let (decision, next) = store.settle_solo(&saved, &result)?;
            json!({"decision":decision,"next":next.map(token)})
        }
        Action::Settle {
            saved,
            decision,
            reports,
        } => {
            let reports = reports.and_then(pair);
            let evidence = reports.as_ref().map(|p| p.each_ref());
            let verified = evidence.map_or(Decision::Hold, |p| {
                store
                    .catalog
                    .agree_with_wins(&saved.mission, saved.attempt.into(), p, &saved.won)
            });
            ensure!(
                verified == decision,
                "The confirmed result differs from the game evidence"
            );
            let (_, next) = store.settle(&saved, evidence)?;
            next.map_or(Value::Null, token)
        }
        Action::Agree { .. } => unreachable!(),
    })
}

fn run(root: &Path, request: Request) -> Result<Value> {
    match request {
        Request::Interfaces => Ok(json!(room::interfaces())),
        Request::Install { path } => Ok(json!(maps::install(&path)?)),
        Request::Stage {
            source,
            folder,
            id,
            views,
            level,
        } => {
            let stage = maps::stage(root, &source, &folder, &id, views, level)?;
            Ok(
                json!({"file":stage.file,"voices":stage.folder(),"difficulty":level,"views":stage.views,
                "digest":stage.digest,"brief":stage.brief,"briefHash":stage.brief_hash}),
            )
        }
        Request::Setup {
            file,
            digest,
            game,
            seed,
            id,
            custom,
            solo,
        } => {
            let roster = if let Some(m) = custom {
                ensure!(m.id == id, "Different map selected");
                let data = maps::bounded(&file, maps::MAX_MAP)?;
                ensure!(maps::sha(&data) == digest, "Mission changed before launch");
                let helper = root.join("bin/coop-inspect.exe");
                let same = if solo {
                    let s = scenario::inspect_for::<1>(&data, &file, &helper)?;
                    m.slots == s.slots && m.races == s.races
                } else {
                    let s = scenario::inspect(&data, &file, &helper)?;
                    m.slots == s.slots && m.races == s.races
                };
                ensure!(same, "Staged map slot or race mismatch");
                m
            } else {
                ensure!(!solo, "Reference campaigns require two players");
                Roster::from(Catalog::reference().get(&id)?)
            };
            maps::setup(&file, &digest, &roster, game, seed)
        }
        Request::Summary {
            id,
            mission,
            records,
            trace,
            compact,
        } => {
            let (mission, records) = match (mission, records) {
                (Some(m), Some(r)) if m.id == id && id.starts_with('C') => (m, r),
                (None, None) => (
                    Catalog::reference().get(&id)?.clone(),
                    results::reference_records(&id)?,
                ),
                _ => anyhow::bail!("Missing scenario records"),
            };
            if compact {
                return trace.compact(&mission, &records);
            }
            Ok(json!(trace.summary(&mission, &records)?))
        }
        Request::Campaign {
            dir,
            missions,
            values,
            action,
        } => {
            let catalog = match missions {
                Some(m) => Catalog::custom_with_values(m, values)?,
                None if !values => Catalog::reference(),
                None => anyhow::bail!("Campaign values require a custom pack"),
            };
            campaign(&dir, catalog, action)
        }
    }
}

fn request() -> Result<Value> {
    let exe = std::env::current_exe()?;
    let root = exe
        .parent()
        .and_then(Path::parent)
        .context("Missing package directory")?;
    let mut input = Vec::new();
    const LIMIT: u64 = 64 * 1024 * 1024;
    io::stdin().take(LIMIT + 1).read_to_end(&mut input)?;
    ensure!(
        input.len() as u64 <= LIMIT,
        "Desktop request exceeds 64 MiB"
    );
    run(root, serde_json::from_slice(&input)?)
}

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some("--room".as_ref()) {
        if let Err(e) = channel::run() {
            channel::failure(&e);
        }
        return;
    }
    let output = match request() {
        Ok(value) => json!({"ok":true, "value":value}),
        Err(error) => json!({"ok":false, "error":error.to_string()}),
    };
    println!("{output}");
}

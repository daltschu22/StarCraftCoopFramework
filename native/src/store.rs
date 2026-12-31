//! Host saves use the same schema, IDs, transactions and clock as the desktop since v0.1.
use crate::campaign::{Catalog, Decision, Level, Report};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub struct Store {
    db: Connection,
    pub identity: String,
    pub catalog: Catalog,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct Saved {
    pub id: String,
    pub mission: String,
    pub attempt: u32,
    pub updated: i64,
    pub difficulty: Level,
    #[serde(skip_serializing)]
    pub guest: Option<String>,
    #[serde(skip_serializing)]
    pub active: Option<String>,
    #[serde(skip_serializing)]
    pub digest: String,
    pub completed: bool,
    #[serde(skip_serializing)]
    pub values: Option<String>,
}
#[derive(Debug, Serialize, serde::Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Autosave {
    pub frame: u32,
    pub values: String,
}

fn recovery(db: &Connection, saved: &Saved) -> Result<Option<Autosave>> {
    let Some(opening) = &saved.values else {
        return Ok(None);
    };
    let found = db.query_row(
        "SELECT frame,snapshot FROM mission_autosaves WHERE campaign=? AND mission=? AND digest=? AND difficulty=? AND opening=?",
        params![saved.id,saved.mission,saved.digest,saved.difficulty.name(),crate::maps::sha(opening)],
        |r| Ok(Autosave {frame:r.get(0)?,values:r.get(1)?}),
    ).optional()?;
    if let Some(s) = &found {
        crate::values::Values::parse(&s.values).map_err(anyhow::Error::msg)?;
    }
    Ok(found)
}

fn now() -> Result<i64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}
fn uuid() -> String {
    Uuid::new_v4().to_string()
}

const SELECT: &str =
    "SELECT id,mission,attempt,updated,difficulty,guest,active,digest,completed FROM campaigns";
fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Saved> {
    let difficulty = match row.get::<_, String>(4)?.as_str() {
        "regular" => Level::Regular,
        "easy" => Level::Easy,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    Ok(Saved {
        id: row.get(0)?,
        mission: row.get(1)?,
        attempt: row.get(2)?,
        updated: row.get(3)?,
        difficulty,
        guest: row.get(5)?,
        active: row.get(6)?,
        digest: row.get(7)?,
        completed: row.get(8)?,
        values: None,
    })
}
fn current(db: &Connection, catalog: &Catalog, id: &str) -> Result<Saved> {
    let mut row = db
        .query_row(&format!("{SELECT} WHERE id=?"), [id], read)
        .optional()?
        .context("Unknown campaign checkpoint")?;
    ensure!(!row.completed, "This episode is already complete");
    ensure!(
        catalog.get(&row.mission)?.digest == row.digest,
        "Invalid campaign checkpoint"
    );
    if catalog.values {
        let raw: String = db
            .query_row(
                "SELECT snapshot FROM campaign_values WHERE campaign=?",
                [id],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or_else(|| "{}".to_owned());
        crate::values::Values::parse(&raw).map_err(anyhow::Error::msg)?;
        row.values = Some(raw);
    }
    Ok(row)
}

impl Store {
    pub fn open(dir: &Path, catalog: Catalog) -> Result<Self> {
        std::fs::create_dir_all(dir)?;
        let mut db = Connection::open(dir.join("campaigns.sqlite3"))?;
        db.execute_batch("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS installation(id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS campaigns(
                id TEXT PRIMARY KEY,guest TEXT,mission TEXT NOT NULL,digest TEXT NOT NULL,
                attempt INTEGER NOT NULL DEFAULT 0,active TEXT,completed INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS history(
                game TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),
                attempt INTEGER NOT NULL,mission TEXT NOT NULL,decision TEXT,destination TEXT,
                frames INTEGER,branch INTEGER,UNIQUE(campaign,attempt));
            CREATE TABLE IF NOT EXISTS mission_autosaves(
                campaign TEXT PRIMARY KEY REFERENCES campaigns(id),mission TEXT NOT NULL,digest TEXT NOT NULL,
                difficulty TEXT NOT NULL,opening TEXT NOT NULL,game TEXT NOT NULL,frame INTEGER NOT NULL,snapshot TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS campaign_values(
                campaign TEXT PRIMARY KEY REFERENCES campaigns(id),snapshot TEXT NOT NULL);")?;
        for table in ["campaigns", "history"] {
            let missing = tx.query_row(
                "SELECT count(*)=0 FROM pragma_table_info(?) WHERE name='difficulty'",
                [table],
                |r| r.get::<_, bool>(0),
            )?;
            if missing {
                tx.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN difficulty TEXT NOT NULL DEFAULT 'regular' CHECK(difficulty IN ('regular','easy'))"))?;
            }
        }
        let identity = match tx
            .query_row("SELECT id FROM installation", [], |r| r.get::<_, String>(0))
            .optional()?
        {
            Some(s) => s,
            None => {
                let id = uuid();
                tx.execute("INSERT INTO installation(id) VALUES(?)", [&id])?;
                id
            }
        };
        tx.commit()?;
        Ok(Self {
            db,
            catalog,
            identity,
        })
    }
    pub fn list(&self) -> Result<Vec<Saved>> {
        let mut q = self
            .db
            .prepare(&format!("{SELECT} WHERE completed=0 ORDER BY updated DESC"))?;
        let mut saves = q
            .query_map([], read)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for save in &mut saves {
            if let Ok(map) = self.catalog.get(&save.mission)
                && !map.easy
            {
                save.difficulty = Level::Regular
            }
        }
        Ok(saves)
    }
    pub fn create(&self, mission: &str) -> Result<Saved> {
        let map = self.catalog.get(mission)?;
        let id = uuid();
        self.db.execute(
            "INSERT INTO campaigns(id,mission,digest,updated) VALUES (?,?,?,?)",
            params![id, mission, map.digest, now()?],
        )?;
        self.current(&id)
    }
    pub fn current(&self, id: &str) -> Result<Saved> {
        current(&self.db, &self.catalog, id)
    }
    pub fn recovery(&self, saved: &Saved) -> Result<Option<Autosave>> {
        ensure!(self.current(&saved.id)? == *saved, "The checkpoint changed");
        recovery(&self.db, saved)
    }

    pub fn checkpoint(&mut self, saved: &Saved, snapshot: &Autosave, peer: &str) -> Result<()> {
        crate::values::Values::parse(&snapshot.values).map_err(anyhow::Error::msg)?;
        ensure!(
            crate::maps::sha(&snapshot.values) == peer,
            "Autosave disagreement"
        );
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let row = current(&tx, &self.catalog, &saved.id)?;
        ensure!(row == *saved && row.active.is_some(), "Expired autosave");
        let opening = crate::maps::sha(row.values.as_ref().context("Unexpected autosave")?);
        // A new game after recovery restarts the frame clock. Within one
        // attempt, stale messages can never replace a newer snapshot.
        ensure!(tx.execute(
            "INSERT INTO mission_autosaves(campaign,mission,digest,difficulty,opening,game,frame,snapshot)
             VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(campaign) DO UPDATE SET
             game=excluded.game,frame=excluded.frame,snapshot=excluded.snapshot
             WHERE game<>excluded.game OR excluded.frame>=frame+720",
            params![row.id,row.mission,row.digest,row.difficulty.name(),opening,row.active,snapshot.frame,snapshot.values],
        )? == 1, "Out-of-order autosave");
        tx.commit()?;
        Ok(())
    }

    pub fn start(&mut self, saved: &Saved, guest: &str, level: Level) -> Result<Saved> {
        self.start_from(saved, guest, level, None)
    }

    pub fn start_from(
        &mut self,
        saved: &Saved,
        guest: &str,
        level: Level,
        resume: Option<&Autosave>,
    ) -> Result<Saved> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let row = current(&tx, &self.catalog, &saved.id)?;
        ensure!(
            row == *saved,
            "The checkpoint changed. Reopen this campaign."
        );
        ensure!(
            !guest.is_empty()
                && guest != self.identity
                && row.guest.as_deref().is_none_or(|v| v == guest),
            "This save belongs to a different pair of players"
        );
        ensure!(
            level == Level::Regular || self.catalog.get(&row.mission)?.easy,
            "Unsupported difficulty"
        );
        if let Some(snapshot) = resume {
            ensure!(
                level == row.difficulty && recovery(&tx, &row)?.as_ref() == Some(snapshot),
                "The autosave changed. Reopen this campaign."
            );
        } else if self.catalog.values {
            // Do not destroy a recovery point just for opening a briefing.
            tx.execute("DELETE FROM mission_autosaves WHERE campaign=?", [&row.id])?;
        }
        if let Some(active) = row.active {
            ensure!(tx.execute("UPDATE history SET decision='HOLD' WHERE game=? AND campaign=? AND attempt=? AND mission=? AND decision IS NULL",
                params![active,row.id,row.attempt,row.mission])?==1,"Missing interrupted attempt");
        }
        let game = uuid();
        let n = row
            .attempt
            .checked_add(1)
            .context("Invalid attempt number")?;
        tx.execute(
            "UPDATE campaigns SET active=?,guest=?,attempt=?,difficulty=?,updated=? WHERE id=?",
            params![game, guest, n, level.name(), now()?, row.id],
        )?;
        tx.execute(
            "INSERT INTO history(game,campaign,attempt,mission,difficulty) VALUES (?,?,?,?,?)",
            params![game, row.id, n, row.mission, level.name()],
        )?;
        let active = current(&tx, &self.catalog, &row.id)?;
        tx.commit()?;
        Ok(active)
    }
    pub fn settle(
        &mut self,
        active: &Saved,
        reports: Option<[&Report; 2]>,
    ) -> Result<(Decision, Option<Saved>)> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let row = current(&tx, &self.catalog, &active.id)?;
        ensure!(
            row.active.is_some() && row == *active,
            "Expired or duplicate campaign decision"
        );
        let result = reports.map_or(Decision::Hold, |r| {
            self.catalog.agree(&row.mission, row.attempt.into(), r)
        });
        let evidence = reports.filter(|_| result != Decision::Hold).map(|a| a[0]);
        let record = evidence.and_then(|e| e.record);
        let mission = self.catalog.get(&row.mission)?;
        let next = match &result {
            Decision::Next(id) => {
                ensure!(
                    mission.destination(record) == Some(id),
                    "Unexpected campaign destination"
                );
                self.catalog.get(id)?
            }
            Decision::End => {
                ensure!(mission.next == "end", "Unexpected episode ending");
                mission
            }
            _ => mission,
        };
        let finished = result == Decision::End;
        if let Some(proposal) = evidence.and_then(|report| report.proposal.as_ref()) {
            let initial = row
                .values
                .as_deref()
                .context("Unexpected campaign values")?;
            ensure!(
                crate::maps::sha(initial) == proposal.from,
                "Campaign values changed before settlement"
            );
            if matches!(result, Decision::Next(_) | Decision::End) {
                tx.execute("DELETE FROM mission_autosaves WHERE campaign=?", [&row.id])?;
                tx.execute(
                    "INSERT INTO campaign_values(campaign,snapshot) VALUES(?,?)
                    ON CONFLICT(campaign) DO UPDATE SET snapshot=excluded.snapshot",
                    params![row.id, proposal.values],
                )?;
            }
        }
        tx.execute(
            "UPDATE campaigns SET active=NULL,mission=?,digest=?,completed=?,updated=? WHERE id=?",
            params![next.id, next.digest, finished, now()?, row.id],
        )?;
        ensure!(tx.execute("UPDATE history SET decision=?,destination=?,frames=?,branch=? WHERE game=? AND campaign=? AND attempt=? AND mission=? AND decision IS NULL",
            params![result.kind(),next.id,evidence.map(|e|e.frame),record,row.active,row.id,row.attempt,row.mission])?==1,"Missing active match");
        let saved = if finished {
            None
        } else {
            Some(current(&tx, &self.catalog, &row.id)?)
        };
        tx.commit()?;
        Ok((result, saved))
    }
}

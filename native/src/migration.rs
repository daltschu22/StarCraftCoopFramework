//! An update can only copy the last committed mission boundary. Re-read
//! the source in a read-only SQLite snapshot when the player confirms.
use super::*;
use crate::campaign::valid_hash;
use rusqlite::OpenFlags;
use serde_json::{Value, json};

fn policy(db: &Connection) -> Result<(String, String)> {
    db.query_row(
        "SELECT family,digests FROM save_policy WHERE id=1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .context("This pack has no compatible save policy.")
}

impl Store {
    pub fn bind(&mut self, family: &str) -> Result<()> {
        ensure!(
            self.catalog.is_custom() && valid_hash(family),
            "Invalid save policy"
        );
        let hashes = serde_json::to_string(
            &self
                .catalog
                .iter()
                .map(|m| (&m.id, &m.digest))
                .collect::<std::collections::BTreeMap<_, _>>(),
        )?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS save_policy(
            id INTEGER PRIMARY KEY CHECK(id=1),family TEXT NOT NULL,digests TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS imports(
            revision TEXT PRIMARY KEY, campaign TEXT NOT NULL REFERENCES campaigns(id));",
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO save_policy VALUES(1,?,?)",
            params![family, hashes],
        )?;
        ensure!(
            policy(&tx)? == (family.to_owned(), hashes),
            "This checkpoint was created with different campaign rules."
        );
        tx.commit()?;
        Ok(())
    }

    pub fn migrate(
        &mut self,
        dir: &Path,
        from: &str,
        selection: Option<(&str, &str)>,
    ) -> Result<Value> {
        ensure!(
            self.catalog.is_custom()
                && valid_hash(from)
                && dir.file_name().and_then(|n| n.to_str()) != Some(from),
            "Choose a different source pack"
        );
        let path = dir
            .parent()
            .context("Missing save directory")?
            .join(from)
            .join("campaigns.sqlite3");
        let mut source = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let source = source.transaction()?;
        let (family, hashes) = policy(&source)?;
        ensure!(
            policy(&self.db)?.0 == family,
            "Save schema, campaign route, slots or game mode changed."
        );
        let hashes: std::collections::BTreeMap<String, String> = serde_json::from_str(&hashes)?;
        let mut query =
            source.prepare(&format!("{SELECT} WHERE completed=0 ORDER BY updated DESC"))?;
        let mut previews = vec![];
        for saved in query.query_map([], read)? {
            let mut old = saved?;
            if selection.is_some_and(|(id, _)| id != old.id) {
                continue;
            }
            let map = self.catalog.get(&old.mission)?;
            ensure!(
                hashes.get(&old.mission) == Some(&old.digest),
                "The original checkpoint failed its map check."
            );
            if old.active.is_some() {
                previews.push(json!({"error":"Finish or retry the interrupted attempt in the previous version first."}));
                continue;
            }
            if self.catalog.values {
                let raw: String = source
                    .query_row(
                        "SELECT snapshot FROM campaign_values WHERE campaign=?",
                        [&old.id],
                        |row| row.get(0),
                    )
                    .optional()?
                    .unwrap_or_else(|| "{}".to_owned());
                crate::values::Values::parse(&raw).map_err(anyhow::Error::msg)?;
                old.values = Some(raw);
            }
            old.won = victories(&source, &old.id)?;
            for id in &old.won {
                self.catalog.get(id)?;
            }
            let revision = crate::maps::sha(&serde_json::to_string(&(
                from,
                &old,
                &old.values,
                &old.guest,
            ))?);
            let level = if map.easy {
                old.difficulty
            } else {
                Level::Regular
            };
            if let Some((_, token)) = selection {
                ensure!(
                    revision == token,
                    "The previous checkpoint changed. Preview the update again."
                );
                let id = uuid();
                let tx = self
                    .db
                    .transaction_with_behavior(TransactionBehavior::Immediate)?;
                tx.execute("INSERT INTO campaigns(id,guest,mission,digest,difficulty,updated) VALUES(?,?,?,?,?,?)",
                    params![id,old.guest,map.id,map.digest,level.name(),now()?])?;
                tx.execute(
                    "INSERT INTO imports(revision,campaign) VALUES(?,?)",
                    params![revision, id],
                )
                .context("This checkpoint has already been copied.")?;
                if let Some(values) = old.values {
                    tx.execute(
                        "INSERT INTO campaign_values(campaign,snapshot) VALUES(?,?)",
                        params![id, values],
                    )?;
                }
                for won in old.won {
                    tx.execute(
                        "INSERT INTO campaign_wins(campaign,mission) VALUES(?,?)",
                        params![id, won],
                    )?;
                }
                let copy = current(&tx, &self.catalog, &id)?;
                tx.commit()?;
                return Ok(json!(copy));
            }
            if !self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM imports WHERE revision=?)",
                [&revision],
                |row| row.get::<_, bool>(0),
            )? {
                previews.push(json!({"id":old.id,"mission":old.mission,"updated":old.updated,"difficulty":level,
                    "revision":revision,"won":old.won}));
            }
        }
        ensure!(
            selection.is_none(),
            "The previous checkpoint is no longer available."
        );
        Ok(json!(previews))
    }
}

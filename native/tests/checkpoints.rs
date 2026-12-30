use anyhow::Result;
use coop_desktop::{
    campaign::{Catalog, Decision, Level, Report},
    store::Store,
};
use tempfile::tempdir;

fn win() -> Report {
    Report {
        proposal: None,
        trace: "win".into(),
        frame: 481,
        samples: 3,
        events: 5,
        digest: "a".repeat(64),
        record: None,
        destination: None,
    }
}
#[test]
fn all_reference_destinations_require_agreement() -> Result<()> {
    let catalog = Catalog::reference();
    let mut checked = 0;
    assert_eq!(catalog.iter().count(), 78);
    for m in catalog.iter() {
        let mut result = win();
        let loss = Report {
            trace: "loss".into(),
            ..win()
        };
        assert_eq!(catalog.agree(&m.id, 1, [&loss, &loss]), Decision::Retry);
        assert_eq!(catalog.agree(&m.id, 1, [&result, &loss]), Decision::Hold);
        for (record, to) in &m.targets {
            result.trace = format!("win,record:{record}");
            result.record = Some(*record);
            result.destination = Some(to.clone());
            assert_eq!(
                catalog.agree(&m.id, 1, [&result, &result]),
                Decision::Next(to.clone())
            );
            let wrong = Report {
                record: Some(record + 1),
                ..result.clone()
            };
            assert_eq!(catalog.agree(&m.id, 1, [&wrong, &wrong]), Decision::Hold);
            checked += 1;
        }
        let expected = match m.next.as_str() {
            "branch" => Decision::Hold,
            "end" => Decision::End,
            to => Decision::Next(to.into()),
        };
        assert_eq!(catalog.agree(&m.id, 1, [&win(), &win()]), expected);
    }
    assert_eq!(checked, 25);
    Ok(())
}
#[test]
fn interrupted_attempt_is_held_and_stale_or_foreign_results_rejected() -> Result<()> {
    let temp = tempdir()?;
    let mut db = Store::open(temp.path(), Catalog::reference())?;
    let campaign = db.create("T02")?;
    let first = db.start(&campaign, "guest", Level::Easy)?;
    let mut other = Store::open(temp.path(), Catalog::reference())?;
    assert_eq!(db.identity, other.identity);
    assert_eq!(other.current(&campaign.id)?, first);
    assert!(other.start(&campaign, "guest", Level::Easy).is_err());
    assert!(other.start(&first, "stranger", Level::Regular).is_err());
    let second = other.start(&first, "guest", Level::Easy)?;
    assert!(db.settle(&first, Some([&win(), &win()])).is_err());
    let different = Report {
        digest: "b".repeat(64),
        ..win()
    };
    let (held, s) = other.settle(&second, Some([&win(), &different]))?;
    assert_eq!(held, Decision::Hold);
    let third = db.start(&s.unwrap(), "guest", Level::Regular)?;
    let (next, row) = db.settle(&third, Some([&win(), &win()]))?;
    assert_eq!(next, Decision::Next("T03".into()));
    assert_eq!(row.unwrap().attempt, 3);
    assert!(other.settle(&third, None).is_err());
    let conn = rusqlite::Connection::open(temp.path().join("campaigns.sqlite3"))?;
    let decisions: String = conn.query_row(
        "SELECT group_concat(decision,',') FROM (SELECT decision FROM history ORDER BY attempt)",
        [],
        |r| r.get(0),
    )?;
    assert_eq!(decisions, "HOLD,HOLD,NEXT");
    Ok(())
}
#[test]
fn rollback_if_active_history_missing() -> Result<()> {
    let temp = tempdir()?;
    let mut db = Store::open(temp.path(), Catalog::reference())?;
    let active = db.start(&db.create("T10")?, "guest", Level::Easy)?;
    let conn = rusqlite::Connection::open(temp.path().join("campaigns.sqlite3"))?;
    conn.execute("DELETE FROM history", [])?;
    assert!(db.settle(&active, Some([&win(), &win()])).is_err());
    assert_eq!(db.current(&active.id)?, active);
    Ok(())
}

/// Use the source runtime with a developer-installed Node 24 only for this compatibility test.
#[test]
#[ignore = "requires Node 24"]
fn legacy_round_trip() -> Result<()> {
    let temp = tempdir()?;
    let run = |js: &str| -> Result<String> {
        let node = std::env::var_os("COOP_TEST_NODE").unwrap_or_else(|| "node".into());
        let code = format!(
            "import {{CampaignStore}} from './runtime/checkpoint.mjs';import assert from 'node:assert/strict';const db=new CampaignStore(process.argv[1]);{js};db.close()"
        );
        let out = std::process::Command::new(node)
            .current_dir("..")
            .args(["--input-type=module", "-e", &code])
            .arg(temp.path())
            .output()?;
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        Ok(String::from_utf8(out.stdout)?.trim().into())
    };
    let id = run("db.start(db.create('T02'),'guest','easy');console.log(db.identity)")?;
    {
        let mut db = Store::open(temp.path(), Catalog::reference())?;
        assert_eq!(db.identity, id);
        let saved = &db.list()?[0];
        assert_eq!(saved.difficulty, Level::Easy);
        let active = db.start(saved, "guest", Level::Easy)?;
        assert_eq!(
            db.settle(&active, Some([&win(), &win()]))?.0,
            Decision::Next("T03".into())
        );
    }
    assert_eq!(
        run(
            "const s=db.current(db.list()[0].id);assert.equal(s.mission,'T03');assert.equal(s.attempt,2);assert.equal(s.difficulty,'easy');db.settle(db.start(s,'guest'),{kind:'RETRY'});console.log(db.identity)"
        )?,
        id
    );
    assert_eq!(
        Store::open(temp.path(), Catalog::reference())?.list()?[0].attempt,
        3
    );
    Ok(())
}

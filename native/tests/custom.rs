//! Compare against the actual map kit reader on synthetic maps. No game needed.
use anyhow::{Context, Result, ensure};
use coop_desktop::{
    campaign::{Decision, Level, Report},
    custom::Pack,
    maps::tool,
};
use std::{env, fs, path::PathBuf, process::Command};
use uuid::Uuid;

#[test]
#[ignore = "needs the developer map kit and Node 24"]
fn compare_pack_codes_and_branch_saves() -> Result<()> {
    let root = env::current_dir()?.parent().unwrap().to_owned();
    let helper = root.join("local/runtime/bin/coop-inspect.exe");
    let work = tempfile::tempdir()?;
    let fixtures = PathBuf::from(
        env::var_os("COOP_TEST_CUSTOM")
            .context("Set COOP_TEST_CUSTOM to the test_maps.py output")?,
    );
    let folder = work.path().join("campaign é");
    fs::create_dir(&folder)?;
    for name in ["campaign.json", "Signal.scx", "Training.scx", "Home.scm"] {
        fs::copy(fixtures.join(name), folder.join(name))?;
    }
    let branch_data = r#"{"format":1,"title":"Fork","missions":[{"file":"Fork.scx","next":"branch"},{"file":"left.scx","next":"end"},{"file":"right.scx"}]}"#;
    let fork = work.path().join("branch");
    fs::create_dir(&fork)?;
    for name in ["Fork.scx", "left.scx", "right.scx"] {
        fs::copy(fixtures.join(name), fork.join(name))?;
    }
    let branch = fork.join("branch-native.json");
    fs::write(&branch, branch_data)?;
    let zip = work.path().join("author campaign.zip");
    ensure!(
        tool(&helper)
            .arg("--write")
            .arg(&folder)
            .arg(&zip)
            .output()?
            .status
            .success()
    );
    let regular = Pack::open(&folder, &helper)?;
    let linear = regular.digest.clone();
    assert_eq!(linear, Pack::open(&zip, &helper)?.digest);
    let auto = work.path().join("numbered");
    fs::create_dir(&auto)?;
    for (n, out) in [
        ("Signal.scx", "2 Signal.scx"),
        ("Home.scm", "10 Home.scm"),
        ("Training.scx", "2 Signal.easy.scx"),
    ] {
        fs::copy(folder.join(n), auto.join(out))?;
    }
    for path in [&branch, &folder, &zip, &fixtures.join("Signal.scx"), &auto] {
        let pack = Pack::open(path, &helper)?;
        let code = r#"import {openPack} from './custom/pack.mjs';import * as reader from './local/broodmap-0.3.0/package/node-entry.js';const p=openPack(process.argv[1],reader,process.argv[2]);console.log(p.digest);p.dispose?.()"#;
        let out = Command::new(env::var_os("COOP_TEST_NODE").unwrap_or("node".into()))
            .current_dir(&root)
            .args(["--input-type=module", "-e", code])
            .arg(path)
            .arg(&helper)
            .output()?;
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(
            pack.digest,
            String::from_utf8(out.stdout)?.trim(),
            "different pack codes for {path:?}"
        );
        for mission in pack.catalog.iter() {
            let session = tempfile::tempdir()?;
            for level in [Level::Regular, Level::Easy] {
                if level == Level::Easy && !mission.easy {
                    continue;
                }
                let staged = pack.stage(session.path(), &mission.id, level)?;
                let setup = staged.setup(mission, Uuid::new_v4(), 123)?;
                assert_eq!(setup["host"]["playerId"], mission.slots[0] - 1);
            }
            for (record, destination) in &mission.targets {
                let report = Report {
                    proposal: None,
                    trace: format!("win,record:{record}"),
                    digest: "b".repeat(64),
                    frame: 312,
                    events: 4,
                    samples: 2,
                    record: Some(*record),
                    destination: Some(destination.clone()),
                };
                assert_eq!(
                    pack.catalog.agree(&mission.id, 1, [&report, &report]),
                    Decision::Next(destination.clone())
                );
            }
        }
    }
    for n in ["Solo.scx", "Different.scx", "Random.scx", "Layout.scm"] {
        assert!(Pack::open(&fixtures.join(n), &helper).is_err(), "{n}");
    }
    fs::write(folder.join("Signal.scx"), "changed")?;
    assert!(regular.stage(work.path(), "C01", Level::Regular).is_err());
    Ok(())
}

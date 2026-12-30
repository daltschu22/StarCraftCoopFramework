//! Compare native reports with the previous backend on local captures.
//! Only hashes, trigger counts and filenames enter the test process.
use anyhow::{Result, ensure};
use coop_desktop::{
    campaign::{Catalog, Decision, Report},
    results::{Trace, reference_records},
};
use serde_json::Value;
use std::{collections::HashSet, env, fs, path::Path, process::Command};

#[test]
#[ignore = "uses local two-player captures and developer Node 24"]
fn replay_both_sides() -> Result<()> {
    let root = env::current_dir()?.parent().unwrap().to_owned();
    let out=Command::new(env::var_os("COOP_TEST_NODE").unwrap_or("node".into()))
        .current_dir(&root).args(["--input-type=module","-e",r#"
        import {readFileSync,readdirSync} from 'node:fs'
        import {summarize} from './runtime/game.mjs'
        const dir='local/audit-x86_64/'
        for(const f of readdirSync(dir).filter(n=>n.endsWith('.json'))){
          const {evidence:e,traces}=JSON.parse(readFileSync(dir+f))
          if(!e?.decision || traces?.length!==2)continue
          const reports=traces.map(t=>summarize(e.id,t.observations,t.result,t.checkpoints.map(([n,s])=>[n,...s.split('/')])))
          console.log(JSON.stringify([f,reports]))
        }
        "#]).output()?;
    ensure!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let cat = Catalog::reference();
    let mut ids = HashSet::new();
    let mut branches = HashSet::new();
    let mut cases = 0;
    let mut held = 0;
    for line in std::str::from_utf8(&out.stdout)?.lines() {
        let (file, expected): (String, [Value; 2]) = serde_json::from_str(line)?;
        let data: Value = serde_json::from_slice(&fs::read(
            root.join(Path::new("local/audit-x86_64")).join(&file),
        )?)?;
        let m = cat.get(data["evidence"]["id"].as_str().unwrap())?;
        let rec = reference_records(&m.id)?;
        ids.insert(&m.id);
        let mut reports = vec![];
        for (i, expected) in expected.iter().enumerate() {
            let t = &data["traces"][i];
            let mut trace = Trace {
                rows: serde_json::from_value(t["observations"].clone())?,
                result: serde_json::from_value(t["result"].clone())?,
                ..Trace::default()
            };
            let samples: Vec<(u32, String)> = serde_json::from_value(t["checkpoints"].clone())?;
            for (n, stamp) in samples {
                let (a, b) = stamp.split_once('/').unwrap();
                trace.samples.push((n, a.into(), b.into()));
            }
            let got = trace.summary(m, &rec);
            if expected["trace"] == "unknown" {
                assert!(got.is_err(), "{file} unconfirmed");
            } else {
                let r: Report = serde_json::from_value(expected.clone())?;
                assert_eq!(got.as_ref().ok(), Some(&r), "{file} player {i} {got:?}");
                reports.push(got?);
                trace.samples.clear();
                assert!(trace.summary(m, &rec).is_err());
            }
        }
        if reports.len() == 2 {
            let decision = cat.agree(&m.id, 1, [&reports[0], &reports[1]]);
            if let Decision::Next(to) = &decision
                && m.next == "branch"
            {
                branches.insert(to.clone());
            }
            if decision == Decision::Hold {
                held += 1;
            }
        } else {
            held += 1;
        }
        cases += 1;
    }
    ensure!(cases > 0, "No paired reports found");
    println!(
        "PASS {cases} paired reports, {} missions, {} branch destinations, {held} held",
        ids.len(),
        branches.len()
    );
    Ok(())
}

//! Offline trace player and line-oriented interface for the local coordinator.
use sc1_coop_route::*;
use std::str::FromStr;

fn report(game: Match, id: u64, digest: &str, trace: &str) -> Result<Report, &'static str> {
    let mut a = Attempt::start(game, id, digest)?;
    let mut fields = trace.split(',');
    let result = match fields.next() {
        Some("win") => Outcome::Victory,
        Some("loss") => Outcome::Defeat,
        Some("drop") => Outcome::Disconnected,
        Some("unknown") => Outcome::Unknown,
        _ => return Err("expected win, loss, drop or unknown"),
    };
    for e in fields {
        let (t, s) = e
            .split_once(':')
            .ok_or("expected opcode:string_id or record:number")?;
        if t == "record" {
            a.observed_record(u32::from_str(s).map_err(|_| "invalid trigger record")?);
            continue;
        }
        a.executed(
            u8::from_str(t).map_err(|_| "invalid opcode")?,
            u32::from_str(s).map_err(|_| "invalid string id")?,
        );
    }
    Ok(a.finish(result))
}

// The coordinator binds reports to the same run, attempt and map before calling.
// Validate even the first report so malformed input never occupies a player's slot.
fn reports(args: &[String]) -> Result<(), &'static str> {
    if !matches!(args.len(), 7 | 10) {
        return Err("expected MAP ATTEMPT ROLE1 ROLE2 and one or two PLAYER SHA256 TRACE triples");
    }
    let number = |s: &str| s.parse::<u64>().map_err(|_| "invalid numeric ID");
    let game = Match {
        map: lookup(&args[0]).ok_or("unknown map")?,
        attempt_id: number(&args[1])?,
        roles: [number(&args[2])?, number(&args[3])?],
    };
    let parse = |f: &[String]| report(game, number(&f[0])?, &f[1], &f[2]);
    let first = parse(&args[4..7])?;
    if args.len() == 7 {
        println!("WAIT");
        return Ok(());
    }
    match agree(game, &first, &parse(&args[7..])?) {
        Decision::Advance(m) => println!("NEXT\t{}\t{}", m.id, m.sha256),
        Decision::Retry => println!("RETRY"),
        Decision::Hold(reason) => println!("HOLD\t{reason}"),
        Decision::EpisodeComplete => println!("END"),
    }
    Ok(())
}

fn run() -> Result<(), &'static str> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|s| s == "--reports") {
        return reports(&args[1..]);
    }
    if args.len() != 3 {
        return Err("usage: sc1-coop-route BZ03 win,9:175 win,9:175");
    }
    let map = lookup(&args[0]).ok_or("unknown map")?;
    let game = Match {
        attempt_id: 1,
        roles: [1001, 1002],
        map,
    };
    let a = report(game, game.roles[0], map.sha256, &args[1])?;
    let b = report(game, game.roles[1], map.sha256, &args[2])?;
    println!(
        "{} {} [P{}, P{}]",
        map.id, map.title, map.slots[0], map.slots[1]
    );
    let decision = agree(game, &a, &b);
    if matches!(decision, Decision::Advance(_) | Decision::EpisodeComplete) {
        let stage = campaign_stage(map).ok_or("unknown campaign stage")?;
        if let Some(marker) = stage.after_marker {
            println!("INTERLUDE candidate {marker} after {}", map.id);
        }
    }
    if let Decision::Advance(next) = decision {
        let stage = campaign_stage(next).ok_or("unknown destination stage")?;
        println!(
            "STAGE {} candidate indices {}",
            stage.stage, stage.candidate_indices
        );
        if let Some([p4, p8]) = stage.centers {
            println!("INFESTED CENTERS P4={p4} P8={p8}");
        }
    }
    match decision {
        Decision::Advance(m) => println!(
            "NEXT {} {} [P{}, P{}]\n{}\nSHA-256 {}",
            m.id, m.title, m.slots[0], m.slots[1], m.path, m.sha256
        ),
        Decision::Retry => println!("RETRY {}", map.id),
        Decision::Hold(msg) => println!("HOLD {msg}"),
        Decision::EpisodeComplete => println!("EPISODE COMPLETE"),
    }
    Ok(())
}
fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(2);
    }
}

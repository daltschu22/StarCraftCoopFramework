//! Offline trace player. The two reporters and local digest inputs are simulated.
use sc1_coop_route::*;
use std::str::FromStr;

fn report(game: Match, id: u64, trace: &str) -> Result<Report, &'static str> {
    let mut a = Attempt::start(game, id, game.map.sha256)?;
    let mut fields = trace.split(',');
    let result = match fields.next() {
        Some("win") => Outcome::Victory,
        Some("loss") => Outcome::Defeat,
        Some("drop") => Outcome::Disconnected,
        Some("unknown") => Outcome::Unknown,
        _ => return Err("expected win, loss, drop or unknown"),
    };
    for e in fields {
        let (t, s) = e.split_once(':').ok_or("expected opcode:string_id")?;
        a.executed(
            u8::from_str(t).map_err(|_| "invalid opcode")?,
            u32::from_str(s).map_err(|_| "invalid string id")?,
        );
    }
    Ok(a.finish(result))
}
fn run() -> Result<(), &'static str> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() != 3 {
        return Err("usage: sc1-coop-route BZ03 win,9:175 win,9:175");
    }
    let map = lookup(&args[0]).ok_or("unknown map")?;
    let game = Match {
        attempt_id: 1,
        roles: [1001, 1002],
        map,
    };
    let a = report(game, game.roles[0], &args[1])?;
    let b = report(game, game.roles[1], &args[2])?;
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
        println!("STAGE {} candidate indices {}", stage.stage, stage.candidate_indices);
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

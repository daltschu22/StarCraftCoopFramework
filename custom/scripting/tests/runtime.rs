use scmod_script::{Counter, Document, Draw, Script};
use std::collections::BTreeMap;

fn load(source: &str) -> mlua::Result<Script> {
    Script::load(
        &serde_json::to_vec(&Document {
            api: 1,
            images: vec![],
            source: source.into(),
            ..Default::default()
        })
        .unwrap(),
    )
}

#[test]
fn example_is_repeatable_across_two_roles_and_starts_over_on_retry() {
    let run = || {
        let mut script = load(include_str!("../examples/dispatch.lua")).unwrap();
        let mut counters = BTreeMap::from([(Counter::Minerals(1), 250)]);
        let mut writes = vec![];
        let mut visible = 0;
        for frame in 0..=480 {
            let batch = script.step(frame, |k| counters[&k]).unwrap();
            if !batch.overlay.is_empty() {
                visible += 1
            }
            if !batch.writes.is_empty() {
                writes.push(frame);
            }
            if frame == 96 {
                assert!(
                    matches!(&batch.overlay[1],Draw::Text{text,..} if text.contains("Delivered"))
                );
                assert!(matches!(
                    batch.overlay[3],
                    Draw::Line {
                        x: 490,
                        x2: 790,
                        ..
                    }
                ));
            }
            counters.extend(batch.writes);
        }
        (counters, writes, visible)
    };
    let first = run();
    assert_eq!(first, run());
    assert_eq!(first, run());
    assert_eq!(first.0[&Counter::Minerals(1)], 275);
    assert_eq!(first.1, vec![96]);
    assert_eq!(first.2, 240);
}

#[test]
fn staged_counters_and_persistent_lua_locals() {
    let mut s = load(
        r#"local n=0
        return function(frame,g,ui)
            n=n+1
            g.set_deaths(8,227,g.deaths(8,227)+n)
            g.set_gas(3,g.gas(3)+g.deaths(8,227))
            ui.rect(10,20,30,40,0xffffffff)
            ui.text(1,2,12,0xff,"Hi "..n)
        end"#,
    )
    .unwrap();
    assert_eq!(s.step(1, |_| 10).unwrap().writes[&Counter::Gas(3)], 21);
    assert!(s.step(1, |_| 0).is_err());
    let second = s.step(2, |_| 10).unwrap();
    assert_eq!(second.writes[&Counter::Gas(3)], 22);
    assert_eq!(second.writes[&Counter::Deaths(8, 227)], 12);
    assert_eq!(second.overlay.len(), 2);
}

#[test]
fn instruction_report_separates_load_and_peak_without_raising_the_limit() {
    let mut script = load(
        r#"
        local x = 0
        for i=1,2000 do x=x+i end
        return function(f,g)
            if f==7 then for i=1,5000 do x=x+i end end
            if f==9 then while true do x=x+1 end end
            g.set_gas(1,x)
        end
    "#,
    )
    .unwrap();
    let initial = script.instructions();
    assert_eq!((initial.interval, initial.limit), (500, 50_000));
    assert!(initial.load >= 3000 && initial.load < 5000);
    assert_eq!(initial.peak_frame, None);
    script.step(0, |_| 0).unwrap();
    assert_eq!(script.instructions().peak_frame, Some(0));
    script.step(7, |_| 0).unwrap();
    script.step(8, |_| 0).unwrap();
    let usage = script.instructions();
    assert_eq!(usage.load, initial.load);
    assert_eq!(usage.peak_frame, Some(7));
    assert_eq!(usage.peak % usage.interval, 0);
    // The callback updates a captured variable (read, add, write, loop).
    assert!(usage.peak.abs_diff(5000 * 4) <= usage.interval, "{usage:?}");
    assert!(
        script
            .step(9, |_| 0)
            .unwrap_err()
            .to_string()
            .contains("50000")
    );
    assert!(script.step(10, |_| 0).is_err());
}

#[test]
fn invalid_source_limits_and_host_libraries() {
    for src in [
        "",
        "123",
        "not valid",
        "while true do end",
        "\u{1b}Lua",
        "return os.time()",
        "return io.open('x')",
        "return debug.getinfo(1)",
        "return load('x')",
        "return _G.io",
        "return require('x')",
        "return pcall(function()end)",
        "return math.random()",
        "return pairs({})",
        "return ('a'):rep(3)",
    ] {
        assert!(load(src).is_err(), "{src}");
    }
    assert!(Script::load(br#"{"api":2,"source":"return function() end"}"#).is_err());
    assert!(Script::load(br#"{"api":1,"source":"return function() end","other":0}"#).is_err());
    assert!(load(&" ".repeat(65537)).is_err());
    assert!(Script::load(&vec![0; 131073]).is_err());
}

#[test]
fn failing_frame_never_returns_partial_effects_or_resumes() {
    for bad in [
        "while true do end",
        "local a='a' for i=1,25 do a=a..a end",
        "for i=1,129 do ui.rect(0,0,1,1,0) end",
        "for i=0,65 do g.set_deaths(1,i,2) end",
        "g.set_gas(0,1)",
        "g.set_minerals(9,0)",
        "g.set_gas(8,0.5)",
        "g.set_deaths(1,228,0)",
        "g.set_gas(1,-1)",
        "g.set_gas(1,4294967296)",
        "g.set_gas(1,'7')",
        "ui.text(0,0,20,0,'bad\\n')",
        "ui.rect(0,0,-1,1,0)",
        "ui.line(0,0,1,1,42,0)",
    ] {
        let mut s = load(&format!(
            "return function(f,g,ui) g.set_gas(1,5) if f==1 then {bad} end end"
        ))
        .unwrap();
        assert!(s.step(1, |_| 0).is_err(), "{bad}");
        assert!(s.step(2, |_| 0).is_err());
    }
}

#[test]
fn expired_frame_handles_cannot_change_the_game() {
    let mut s = load("local old return function(f,g) if old then old(1,100) end old=g.set_gas end")
        .unwrap();
    assert!(s.step(1, |_| 0).unwrap().writes.is_empty());
    assert!(s.step(2, |_| 0).is_err());
}

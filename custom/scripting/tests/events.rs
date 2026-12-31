use scmod_script::{
    Counter, Document, Hit, HitOverflow, Inputs, MAX_HITS, Script, Units, diagnostic,
};
use std::process::Command;

fn code(source: &str) -> Script {
    let doc = Document {
        api: 1,
        images: vec![],
        source: source.to_owned(),
        ..Default::default()
    };
    Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap()
}

fn impact() -> Hit {
    Hit {
        weapon: 0,
        source: Some(3),
        source_slot: 1,
        source_type: Some(0),
        target: Some(1),
        target_slot: 6,
        target_type: 37,
        raw_hp256: 1500,
        hp256: 1500,
        shields256: 0,
        fatal: false,
    }
}

#[test]
fn multiple_impacts_are_filterable_copies_and_expire() {
    let mut s = code(
        r#"
return function(f,g)
    local all = g.hits()
    if #all == 0 then return end
    local rifle = g.hits(0)
    rifle[1].weapon = 99
    if #all == 3 and #rifle == 2 and #g.hits(2) == 1 and #g.hits(129) == 0
        and all[1].weapon == 0 and g.hits()[1].hp256 == 1500
        and all[1].target == all[2].target and all[2].source ~= all[1].source
        and all[2].shields256 == 512 and all[2].hp256 == 0
        and all[3].source == nil and all[3].source_type == nil and all[3].source_slot == 1
        and all[3].fatal and all[3].target_type == 37 and not g.unit(all[3].target)
    then g.set_gas(2, 1) end
end"#,
    );
    let hits = [
        impact(),
        Hit {
            weapon: 2,
            source: Some(4),
            hp256: 0,
            shields256: 512,
            ..impact()
        },
        Hit {
            source: None,
            source_type: None,
            fatal: true,
            ..impact()
        },
    ];
    let units = Units::new();
    let mut input = Inputs::new(&units);
    input.hits = &hits;
    let e = s.step_with_inputs(1, |_| 0, input).unwrap();
    assert_eq!(e.writes[&Counter::Gas(2)], 1);
    assert!(s.step(2, |_| 0).unwrap().writes.is_empty());
}

#[test]
fn hud_keeps_drawing_through_an_overflow() {
    let mut hud = code("return function(f,g,ui) ui.text(5,5,12,0xffffffff,'Ready') end");
    let units = Units::new();
    for (frame, n) in [(1, 512), (2, 513), (3, 0)] {
        let hits = vec![impact(); n];
        let mut input = Inputs::new(&units);
        input.hits = &hits;
        let effects = hud.step_with_inputs(frame, |_| 0, input).unwrap();
        assert_eq!(effects.overlay.len(), 1);
    }
}

#[test]
fn readers_get_the_whole_frame_or_the_same_error_even_with_a_filter() {
    assert_eq!(MAX_HITS, 512);
    let units = Units::new();
    let mut hits = vec![impact(); MAX_HITS];
    let mut reader = code("return function(f,g) g.set_gas(1,#g.hits()) end");
    let mut input = Inputs::new(&units);
    input.hits = &hits;
    let effects = reader.step_with_inputs(1, |_| 0, input).unwrap();
    assert_eq!(effects.writes[&Counter::Gas(1)], 512);

    hits.push(Hit {
        weapon: 2,
        ..impact()
    });
    for query in ["g.hits()", "g.hits(0)", "g.hits(2)", "g.hits(129)"] {
        let mut errors = Vec::new();
        for _ in 0..2 {
            let mut s = code(&format!("return function(f,g) g.set_gas(1,1) {query} end"));
            let mut input = Inputs::new(&units);
            input.hits = &hits;
            let error = s
                .step_with_inputs(2, |_| 0, input)
                .err()
                .expect("partial batch");
            assert!(error.downcast_ref::<HitOverflow>().is_some());
            errors.push(diagnostic(&error));
            assert!(s.step(3, |_| 0).is_err());
        }
        assert_eq!(errors[0], errors[1]);
        assert!(errors[0].contains("512 weapon impacts"), "{}", errors[0]);
    }
}

#[test]
fn overflow_keeps_the_same_prefix_and_reports_omissions_once_per_frame() {
    let units = Units::new();
    let mut hits = vec![impact(); MAX_HITS + 900];
    hits[MAX_HITS - 1].weapon = 12;
    hits[MAX_HITS].weapon = 13;
    for live in [false, true] {
        let mut s = code(
            "return function(f,g) if f==1 then local omitted=g.hits_dropped() g.set_gas(1, #g.hits()*10000 + #g.hits(12)*1000 + #g.hits(13)*100 + omitted) else g.set_gas(1, g.hits_dropped()) end end",
        );
        let mut input = Inputs::new(&units);
        input.hits = if live { &hits[..MAX_HITS] } else { &hits };
        input.dropped = if live { 900 } else { 0 };
        let result = s.step_with_inputs(1, |_| 0, input).unwrap();
        assert_eq!(result.writes[&Counter::Gas(1)], 5121900);
        assert_eq!(s.step(2, |_| 0).unwrap().writes[&Counter::Gas(1)], 0);
    }
    let mut hud = code("return function(f,g) g.set_gas(1,3) end");
    let mut input = Inputs::new(&units);
    input.hits = &hits;
    hud.step_with_inputs(1, |_| 0, input).unwrap();
    hud.step(2, |_| 0).unwrap();
}

#[test]
fn acknowledging_a_truncated_tick_does_not_silence_the_next_one() {
    let mut s = code("return function(f,g) if f==1 then g.hits_dropped() end g.hits(2) end");
    let units = Units::new();
    let hits = vec![impact(); MAX_HITS];
    for frame in 1..=2 {
        let mut input = Inputs::new(&units);
        input.hits = &hits;
        input.dropped = 1;
        let result = s.step_with_inputs(frame, |_| 0, input);
        if frame == 1 {
            result.unwrap();
        } else {
            assert!(result.unwrap_err().downcast_ref::<HitOverflow>().is_some());
        }
    }
}

#[test]
fn invalid_filters_and_query_limits_fail_the_batch() {
    let units = Units::new();
    for (source, n) in [
        ("g.hits(-1)", 0),
        ("g.hits(130)", 0),
        ("g.hits('0')", 0),
        ("for i=1,33 do g.hits() end", 0),
        ("for i=1,9 do g.hits() end", 128),
    ] {
        let mut s = code(&format!("return function(f,g) g.set_gas(1,1) {source} end"));
        let hits = vec![impact(); n];
        let mut input = Inputs::new(&units);
        input.hits = &hits;
        assert!(s.step_with_inputs(1, |_| 0, input).is_err(), "{source}");
        assert!(s.step(2, |_| 0).is_err());
    }
}

#[test]
fn only_the_selected_weapon_staggers_the_target() {
    let run = Command::new(env!("CARGO_BIN_EXE_scmod-script"))
        .args([
            "check",
            "examples/impact.lua",
            "40",
            "--units",
            "examples/impacts.json",
        ])
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&run.stdout).unwrap();
    assert_eq!(report["weaponHits"], 2);
    assert_eq!(report["firstUnitWrite"], 34);
    assert_eq!(report["units"]["3"]["stun_ticks"], 7);
}

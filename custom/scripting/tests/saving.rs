use scmod_script::{Context, Script, values::Values};
use serde_json::json;

fn make(body: &str) -> Script {
    let source = format!("return function(f,g) {body} end");
    let doc = json!({"api":1,"source":source,"requires":["save"]});
    Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap()
}

#[test]
fn immutable_during_play_and_inherited_once_at_start() {
    let mut vm = make(
        r#"
        if f==0 then
            g.save("b", true)
            g.save("z", -9007199254740991)
            g.save("a", "a\\b")
        end
        if g.saved("a")~=nil or g.saved("z")~=9 or g.saved("b")~=false or g.saved("city")~="川" then
            g.set_minerals(0,1)
        end
    "#,
    );
    let values = Values::parse(r#"{"b":false,"city":"川","z":9}"#).unwrap();
    vm.start_values(values).unwrap();
    assert!(vm.start_values(Values::default()).is_err());
    assert!(vm.proposal().is_none());
    vm.step(0, |_| 0).unwrap();
    vm.step(481, |_| 0).unwrap();
    assert_eq!(
        vm.proposal().unwrap().encode().unwrap(),
        r#"{"a":"a\\b","b":true,"city":"川","z":-9007199254740991}"#
    );
}

#[test]
fn missing_or_invalid_launch_cannot_silently_empty_the_save() {
    let mut vm = make("g.save('x',1)");
    assert!(vm.step(0, |_| 0).is_err());
    assert!(vm.proposal().is_none());
    let mut solo = make("g.save('jobs',g.saved('jobs') + 1)");
    solo.context(
        Context {
            humans: vec![3],
            ..Default::default()
        },
        None,
    )
    .unwrap();
    solo.start_values(Values::parse(r#"{"jobs":1}"#).unwrap())
        .unwrap();
    solo.step(0, |_| 0).unwrap();
    assert_eq!(solo.proposal().unwrap().encode().unwrap(), r#"{"jobs":2}"#);
    let mut basic = Script::load(br#"{"api":1,"source":"return function(f,g) if g.saved or g.save then g.set_gas(0,1) end end"}"#).unwrap();
    assert!(basic.start_values(Values::default()).is_err());
    basic.step(0, |_| 0).unwrap();
    assert!(basic.proposal().is_none());
}

#[test]
fn failing_or_over_budget_tick_cannot_publish_partial_results() {
    for invalid in [
        "g.save('n', nil)",
        "g.save('n', 1.0)",
        "g.save('n', {})",
        "g.save('n', 9007199254740992)",
        "g.save('n', '\\255')",
        "g.save('n','\\n')",
        "g.save('_n',1)",
        "g.saved(7)",
        "g.saved('number zero')",
        "for i=1,65 do g.save('k',1) end",
        "g.save('n',1) g.set_minerals(0,1)",
        "local s='x' for i=1,9 do s=s..s end g.save('k',s..'x')",
    ] {
        let mut vm = make(&format!("if f==0 then g.save('n',3) else {invalid} end"));
        vm.start_values(Values::default()).unwrap();
        vm.step(0, |_| 0).unwrap();
        assert!(vm.step(1, |_| 0).is_err(), "{invalid}");
        assert!(vm.proposal().is_none());
        assert!(vm.step(2, |_| 0).is_err());
    }
}

#[test]
fn key_limit_counts_previous_missions_and_replacements() {
    let mut vm =
        make("if f<8 then for i=1,64 do g.save('n'..(64*f+i),i) end else g.save('new',5) end");
    vm.start_values(Values::parse(r#"{"n1":42}"#).unwrap())
        .unwrap();
    for f in 0..8 {
        vm.step(f, |_| 0).unwrap();
    }
    assert!(vm.step(8, |_| 0).is_err());
    assert!(vm.proposal().is_none());
}

#[test]
fn wire_and_fixture_reject_duplicates_and_invalid_scalars() {
    for bad in [
        "[]",
        "null",
        r#"{"k":null}"#,
        r#"{"k":0.5}"#,
        r#"{"k":[]}"#,
        r#"{"__proto__":true}"#,
        r#"{"k":9007199254740992}"#,
        r#"{"x":1,"x":2}"#,
        r#"{"x":"\u0000"}"#,
        r#"{"a23456789012345678901234567890123":1}"#,
    ] {
        assert!(serde_json::from_str::<Values>(bad).is_err(), "{bad}");
    }
    for raw in [r#"{"z":2,"a":1}"#, r#"{ "x" : 2 }"#, r#"{"a":"\u0041"}"#] {
        assert!(Values::parse(raw).is_err());
        let canonical = serde_json::from_str::<Values>(raw)
            .unwrap()
            .encode()
            .unwrap();
        assert!(Values::parse(&canonical).is_ok());
    }
}

#[test]
fn snapshots_are_scheduled_only_by_successful_frames() {
    let doc = json!({"api":1,"requires":["save","info"],"source":r#"
        return function(f,g)
            if not g.info().resumed or g.saved('n') ~= 9 then g.save('bad',nil) end
            local requested = g.checkpoint()
            if requested ~= (f%720==0) or g.checkpoint() then g.save('bad',nil) end
            g.save('n',f)
            if f==1440 then g.save('bad',nil) end
        end"#});
    let mut s = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
    s.start_snapshot(Values::parse(r#"{"n":9}"#).unwrap(), true)
        .unwrap();
    for f in [0, 1, 719, 720] {
        assert_eq!(s.step(f, |_| 0).unwrap().checkpoint, f % 720 == 0);
        assert_eq!(
            s.proposal().unwrap().encode().unwrap(),
            format!(r#"{{"n":{f}}}"#)
        );
    }
    assert!(s.step(1440, |_| 0).is_err());
    assert!(s.proposal().is_none());
}

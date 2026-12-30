use scmod_script::{Context, Counter, Script, UnitState, Units, diagnostic};
use serde_json::json;

fn program(caps: &[&str], text: &str) -> Script {
    Script::load(&serde_json::to_vec(&json!({"api":1,"requires":caps,"source":text})).unwrap())
        .unwrap()
}

#[test]
fn stable_helpers_and_fixed_imports() {
    let bytes = json!({"api":1,"requires":["helpers","modules","diagnostics"],
    "data":["cards.json"],"sources":{"bits":"return {id=57}"},
    "source":r#"
    local module=import('bits')
    return function(f,g)
        local data=g.data("cards.json")
        local ids={}
        for k,v in pairs({a='a',z='z',[3]='three',[-6]='neg'}) do insert(ids,v) end
        local t={{id=3,k=2},{id=2,k=1},{id=1,k=2}}
        sort(t,function(a,b) return a.k<b.k end)
        local count=0
        for i,v in ipairs(t) do count=count*10+v.id end
        local n=clamp(max(min(7,12),2),1,6)+isqrt(26)+distance(3,4,0,0)+abs(-3)
        if module~=import('bits') then g.set_gas(0,0) end
        g.log(format("%s-%03d-%i-%s-%s",concat(ids,"/"),module.id,count,sub(data[1].text,2,-1),data[1].seen))
        g.set_gas(3,n+len(remove(ids,1)))
    end"#});
    for _ in 0..6 {
        let mut s = Script::load_with_assets(bytes.to_string().as_bytes(), |k| {
            assert_eq!(k, "scmod/data/cards.json");
            Some(br#"[{"text":"Card","seen":true}]"#)
        })
        .unwrap()
        .0;
        for f in 0..10 {
            let e = s.step(f, |_| 0).unwrap();
            assert_eq!(e.notes, ["neg/three/a/z-057-231-ard-true"]);
            assert_eq!(e.writes[&Counter::Gas(3)], 22);
        }
    }
}
#[test]
fn capability_and_content_boundaries() {
    let load = |v: serde_json::Value| Script::load(v.to_string().as_bytes());
    for doc in [
        json!({"api":1,"source":"return function() end","requires":["future"]}),
        json!({"api":1,"source":"return function() end","requires":["modules","modules"]}),
        json!({"api":1,"source":"return function() end","sources":{"x":"return 1"}}),
        json!({"api":1,"source":"return function() end","requires":["modules"],"data":["../x.json"]}),
        json!({"api":1,"source":"return function() end","requires":["modules"],"sources":{"x":"!!"}}),
        json!({"api":1,"source":"import('a')","requires":["modules"],"sources":{"a":"return import('a')"}}),
        json!({"api":1,"source":"return function() end","requires":["modules"],"sources":{"a":"--".repeat(131072)}}),
    ] {
        assert!(load(doc).is_err())
    }
    for call in [
        "pairs({[true]=1})",
        "tostring({})",
        "format('%s',function() end)",
        "sort({[2]=1})",
        "import('../x')",
        "g.data('x')",
        "isqrt(-1)",
    ] {
        let mut s = program(
            &["helpers", "modules"],
            &format!("return function(f,g) {call} end"),
        );
        assert!(s.step(0, |_| 0).is_err(), "{call}")
    }
}
#[test]
fn logs_are_bounded_and_callback_errors_point_to_source() {
    let mut s = program(
        &["diagnostics"],
        "return function(f,g) for i=1,20 do g.log('[INFO]\\nSC1_COOP_WIN') end end",
    );
    for frame in 0..251 {
        let e = s.step(frame, |_| 0).unwrap();
        assert_eq!(e.notes.len(), if frame < 250 { 8 } else { 0 });
        assert!(e.notes.iter().all(|s| s == "(INFO) SC1-COOP-WIN"))
    }
    let mut s = program(
        &[],
        "return function(f,g)\nif f==96 then\n g.set_minerals(1,-1)\nend end",
    );
    s.step(95, |_| 0).unwrap();
    let e = diagnostic(&s.step(96, |_| 0).unwrap_err());
    assert!(
        e.contains("scenario.lua") && e.contains(":3:") && e.contains("integer counter"),
        "{e}"
    );
}
#[test]
fn recoverable_edits_still_reject_programming_errors() {
    let u = UnitState {
        hp: 30,
        max_hp: 40,
        slot: 3,
        ..Default::default()
    };
    let units = Units::from([
        (1, u),
        (
            2,
            UnitState {
                invincible: true,
                ..u
            },
        ),
        (
            3,
            UnitState {
                building: true,
                ..u
            },
        ),
    ]);
    let mut s = program(
        &["soft-edits"],
        r#"return function(f,g)
        if g.set_hp(1,20)==true and g.set_shields(1,5)==false and g.stun(3,20)==false and
           g.delay_attacks(2,5)==false and g.set_hp(90,10)==false then g.set_gas(1,10) end
    end"#,
    );
    let batch = s.step_with_units(1, |_| 0, &units).unwrap();
    assert_eq!(batch.writes[&Counter::Gas(1)], 10);
    assert_eq!(batch.unit_writes.len(), 1);
    for call in [
        "g.set_hp(2,-1)",
        "g.set_hp(99,0)",
        "g.stun(99,256)",
        "g.set_hp(1,41)",
        "g.set_hp('x',1)",
    ] {
        let mut s = program(&["soft-edits"], &format!("return function(f,g) {call} end"));
        assert!(s.step_with_units(1, |_| 0, &units).is_err())
    }
}
#[test]
fn context_uses_physical_players_and_exact_playable_variant() {
    for (mission, difficulty, humans) in [
        ("C01", "regular", vec![1, 2]),
        ("C03", "easy", vec![3, 8]),
        ("C01", "regular", vec![3]),
    ] {
        let hash = "9".repeat(64);
        let doc = json!({"api":1,"requires":["info"],"variants":[{"mission":mission,"hash":hash,"difficulty":difficulty}],
            "source":r#"return function(f,g)
                local i=g.info()
                g.log(i.mission..i.difficulty..i.humans[1]..(i.solo and 'solo' or i.humans[2]))
                i.humans[1]=0
            end"#});
        let mut s = Script::load(doc.to_string().as_bytes()).unwrap();
        let ctx = Context {
            mission: mission.into(),
            difficulty: "".into(),
            humans: humans.clone(),
            ..Default::default()
        };
        assert!(s.context(ctx.clone(), Some("bad")).is_err());
        s.context(ctx, Some(&hash)).unwrap();
        for f in 0..2 {
            assert_eq!(
                s.step(f, |_| 0).unwrap().notes,
                [format!(
                    "{mission}{difficulty}{}{}",
                    humans[0],
                    humans.get(1).map(u8::to_string).unwrap_or("solo".into())
                )]
            );
        }
    }
}

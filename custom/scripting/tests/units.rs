use scmod_script::{Document, Handles, Script, UnitState, Units};
use std::collections::BTreeMap;
use std::process::Command;

fn script(source: &str) -> Script {
    Script::load(
        &serde_json::to_vec(&Document {
            api: 1,
            images: vec![],
            source: source.into(),
            ..Default::default()
        })
        .unwrap(),
    )
    .unwrap()
}

fn fixture() -> Units {
    let u = UnitState {
        slot: 1,
        hp: 40,
        max_hp: 40,
        x: 400,
        y: 900,
        ..UnitState::default()
    };
    Units::from([
        (1, u),
        (
            2,
            UnitState {
                slot: 2,
                kind: 65,
                shields: 60,
                max_shields: 60,
                ..u
            },
        ),
        (
            3,
            UnitState {
                slot: 6,
                kind: 37,
                air_cooldown: 60,
                stun_ticks: 3,
                ..u
            },
        ),
    ])
}

#[test]
fn bounded_staged_edits_read_back_without_modifying_the_snapshot() {
    let mut code = script(
        r#"return function(f,g)
        local list=g.units()
        if #list~=3 or list[1]~=1 or list[2]~=2 or list[3]~=3 then bad_order() end
        if #g.units(6)~=1 or #g.units(nil,65)~=1 or #g.units(2,0)~=0 then bad_filter() end
        local id=g.units(1,0)[1]
        local m=g.unit(id)
        if m.x~=400 or m.y~=900 or m.slot~=1 or m.type~=0 then bad_unit() end
        m.hp=500
        if g.unit(id).hp~=40 then changed_snapshot() end
        g.set_hp(id,1)
        g.set_hp(id,g.unit(id).hp+4)
        g.set_shields(2,0)
        g.stun(3,8)
        g.stun(3,1)
        g.delay_attacks(3,20)
        if g.unit(2).shields~=0 or not g.unit(3).disabled or g.unit(3).stun_ticks~=8
           or g.unit(3).ground_cooldown~=20 or g.unit(3).air_cooldown~=60 then bad_result() end
    end"#,
    );
    let units = fixture();
    let batch = code.step_with_units(1, |_| 0, &units).unwrap();
    assert_eq!(units, fixture());
    assert_eq!(batch.unit_writes[&1].hp, Some(5));
    assert_eq!(batch.unit_writes[&2].shields, Some(0));
    assert_eq!(batch.unit_writes[&3].stun_ticks, 8);
    assert_eq!(batch.unit_writes[&3].delay, 20);
}

#[test]
fn exact_stun_is_staged_in_call_order_and_respects_independent_disables() {
    let mut units = fixture();
    units.get_mut(&2).unwrap().disabled = true;
    units.insert(
        4,
        UnitState {
            building: true,
            ..units[&1]
        },
    );
    units.insert(
        5,
        UnitState {
            invincible: true,
            ..units[&1]
        },
    );
    let doc = serde_json::json!({"api":1,"requires":["stun-control","orders"],"source":r#"
        return function(f,g)
            if f==0 then
                if g.set_stun(4,0) or g.set_stun(5,2) or g.set_stun(99,0) then invalid() end
                g.stun(3,1)
                if g.unit(3).stun_ticks~=3 then lost_timer() end
                if not g.set_stun(3,1) or g.unit(3).stun_ticks~=1 then shorten() end
                g.set_stun(1,0)
                g.stun(1,12)
                if g.order(1,'stop') or not g.unit(1).disabled then premature() end
            else
                if g.unit(3).stun_ticks~=1 or g.order(3,'stop') then early() end
                if not g.set_stun(3,0) or g.unit(3).disabled or not g.order(3,'stop') then late() end
                g.set_stun(2,0)
                if not g.unit(2).disabled or g.order(2,'stop') then other_disable() end
            end
        end"#});
    let mut vm = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
    let edits = vm.step_with_units(0, |_| 0, &units).unwrap().unit_writes;
    assert_eq!(units[&3].stun_ticks, 3);
    assert_eq!(edits.len(), 2);
    for (id, edit) in edits {
        edit.apply(units.get_mut(&id).unwrap());
    }
    assert_eq!(units[&1].stun_ticks, 12);
    assert_eq!(units[&3].stun_ticks, 1);
    let next = vm.step_with_units(5, |_| 0, &units).unwrap();
    assert!(next.orders.contains_key(&3));
    next.unit_writes[&3].apply(units.get_mut(&3).unwrap());
    assert_eq!(units[&3].stun_ticks, 0);
    assert_eq!(units[&3].air_cooldown, 60);
}

#[test]
fn exact_stun_requires_support_and_rejects_bad_arguments_before_commit() {
    let units = fixture();
    let mut legacy = script("return function(f,g) if g.set_stun then bad() end end");
    legacy.step_with_units(0, |_| 0, &units).unwrap();
    for value in ["-1", "256", "0.5", "false", "nil"] {
        let doc = serde_json::json!({"api":1, "requires":["stun-control","soft-edits"],
            "source":format!("return function(f,g) g.set_stun(3,0) g.set_stun(99,{value}) end")});
        let mut vm = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
        assert!(vm.step_with_units(0, |_| 0, &units).is_err());
        assert_eq!(units[&3].stun_ticks, 3);
    }
}

#[test]
fn handles_retire_and_are_never_reissued_even_when_engine_tags_wrap() {
    let mut h = Handles::default();
    let mut live = BTreeMap::from([(12, ()), (5, ())]);
    let first = h.refresh(&live).unwrap();
    assert_eq!(first, BTreeMap::from([(1, 5), (2, 12)]));
    assert_eq!(first, h.refresh(&live).unwrap());
    live.remove(&5);
    assert_eq!(h.refresh(&live).unwrap(), BTreeMap::from([(2, 12)]));
    live.insert(5, ());
    assert_eq!(h.refresh(&live).unwrap(), BTreeMap::from([(2, 12), (3, 5)]));
    let mut code = script(
        "local id return function(f,g) if id then if g.unit(id) then reused() end else id=g.units()[1] end end",
    );
    let mut units = fixture();
    code.step_with_units(1, |_| 0, &units).unwrap();
    units.remove(&1);
    code.step_with_units(2, |_| 0, &units).unwrap();
}

#[test]
fn invalid_unit_mutations_discard_the_whole_frame() {
    let mut units = fixture();
    units.insert(
        4,
        UnitState {
            invincible: true,
            ..units[&1]
        },
    );
    units.insert(
        5,
        UnitState {
            building: true,
            ..units[&1]
        },
    );
    for i in 6..=75 {
        units.insert(i, units[&1]);
    }
    for call in [
        "g.set_hp(1,0)",
        "g.set_hp(1,41)",
        "g.set_hp(0,1)",
        "g.set_hp(1000,2)",
        "g.set_hp(4,1)",
        "g.set_shields(2,61)",
        "g.set_shields(1,1)",
        "g.stun(5,1)",
        "g.stun(1,-1)",
        "g.stun(1,256)",
        "g.delay_attacks(1,0)",
        "g.unit('1')",
        "g.units(9)",
        "g.units(nil,228)",
        "for i=1,33 do g.units() end",
        "for i=6,71 do g.set_hp(i,2) end",
    ] {
        let mut code = script(&format!(
            "return function(f,g) g.set_hp(1,30) g.set_gas(2,5) {call} end"
        ));
        assert!(code.step_with_units(1, |_| 0, &units).is_err(), "{call}");
        assert!(code.step_with_units(2, |_| 0, &units).is_err());
    }
}

#[test]
fn offline_example_reacts_to_damage_once_during_cooldown() {
    let run = Command::new(env!("CARGO_BIN_EXE_scmod-script"))
        .args([
            "check",
            "examples/stagger.lua",
            "120",
            "--units",
            "examples/units.json",
        ])
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&run.stdout).unwrap();
    assert_eq!(report["firstUnitWrite"], 24);
    assert_eq!(report["overlayFrames"], 64);
    assert_eq!(report["units"]["3"]["hp"], 23);
    assert_eq!(report["units"]["3"]["stun_ticks"], 0);
}

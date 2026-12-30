use scmod_script::{Script, UnitState, Units};

fn loaded(body: &str) -> Script {
    let doc = serde_json::json!({
        "api":1,"requires":["damage","orders"],
        "source":format!("return function(f,g) {body} end")
    });
    Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap()
}

fn team() -> Units {
    Units::from([(
        5,
        UnitState {
            kind: 37,
            slot: 6,
            hp: 25,
            max_hp: 35,
            hp256: 25 * 256,
            ..Default::default()
        },
    )])
}

#[test]
fn percentages_preserve_fractional_hp_and_overkill_cannot_heal_or_kill_through_a_floor() {
    let units = team();
    let mut vm = loaded(
        r#"
        if f==0 then
            g.damage_rule(37,nil,0)
            g.damage_rule(37,0,12)
            g.damage_rule(37,8,1000)
            if not g.min_hp(5,20) or g.min_hp(6,20) or g.min_hp(5,36) then broken() end
        else g.min_hp(5,0) end
    "#,
    );
    vm.step_with_units(0, |_| 0, &units).unwrap();
    let r = vm.damage();
    assert_eq!(r.adjust(37, 0, 5, 25 * 256, 6 * 256), 184);
    assert_eq!(r.adjust(37, 7, 5, 25 * 256, 9 * 256), 0);
    assert_eq!(r.adjust(37, 8, 5, 25 * 256, 80 * 256), 5 * 256);
    assert_eq!(r.adjust(37, 8, 5, 20 * 256, 80 * 256), 0);
    assert_eq!(r.adjust(37, 8, 5, 19 * 256, 80 * 256), 0);
    assert_eq!(
        r.adjust(37, 8, 6, 19 * 256, i32::MAX as u32),
        i32::MAX as u32
    );
    assert_eq!(r.adjust(38, 8, 7, 19 * 256, 100), 100);
    let engine = r.translated(|id| (id == 5).then_some(91));
    assert_eq!(engine.adjust(37, 8, 91, 22 * 256, 80 * 256), 512);
    assert_eq!(engine.adjust(37, 8, 5, 22 * 256, 80 * 256), 800 * 256);
    vm.step_with_units(1, |_| 0, &units).unwrap();
    assert_eq!(vm.damage().adjust(37, 8, 5, 25 * 256, 80 * 256), 800 * 256);
}

#[test]
fn failed_or_retired_rules_cannot_leak_into_the_next_snapshot() {
    let units = team();
    for code in [
        "g.damage_rule(228,0,0)",
        "g.damage_rule(37,130,1)",
        "g.damage_rule(37,0,-1)",
        "g.damage_rule(37,0,1001)",
        "g.min_hp(5,1.5)",
        "g.min_hp(0,20)",
        "g.min_hp(5,-1)",
        "for i=1,64 do g.damage_rule(37,i,1) end",
    ] {
        let mut vm = loaded(&format!("g.min_hp(5,20) g.damage_rule(37,0,20) {code}"));
        assert!(vm.step_with_units(0, |_| 0, &units).is_err(), "{code}");
        assert_eq!(vm.damage().adjust(37, 0, 5, 21 * 256, 1500), 1500);
    }
    let mut vm = loaded("if f==0 then g.min_hp(5,20) end");
    vm.step_with_units(0, |_| 0, &units).unwrap();
    vm.step(1, |_| 0).unwrap();
    assert_eq!(vm.damage().adjust(37, 0, 5, 21 * 256, 1500), 1500);
    let mut vm = loaded("for i=0,63 do g.damage_rule(f,i,1) end");
    for f in 0..4 {
        vm.step(f, |_| 0).unwrap();
    }
    assert!(vm.step(4, |_| 0).is_err());
}

#[test]
fn fixture_applies_simultaneous_hits_in_order_after_shields_and_drops_the_floor() {
    let dir = std::env::temp_dir().join(format!("scmod-rules-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let script = dir.join("probe.lua");
    let config = dir.join("config.json");
    let units = dir.join("fixture.json");
    std::fs::write(&config, r#"{"requires":["damage"]}"#).unwrap();
    std::fs::write(
        &script,
        r#"
    return function(f,g)
        if f==0 then
            g.min_hp(3,20)
            g.damage_rule(65,nil,50)
        elseif f==1 then
            local a,b,c=g.hits()[1],g.hits()[2],g.hits()[3]
            if #g.hits()==3 and a.shields256==512 and a.raw_hp256==0 and a.hp256==0
                and b.source==2 and b.shields256==256 and b.raw_hp256==515 and b.hp256==257
                and c.source==1 and c.raw_hp256==40000 and c.hp256==255 and not c.fatal
                and g.unit(3).hp256==5120 then g.set_minerals(1,1) end
            g.min_hp(3,0)
        elseif f==2 then
            local h=g.hits()[1]
            if h.raw_hp256==40000 and h.hp256==5120 and h.fatal and not g.unit(3)
                then g.set_minerals(2,1) end
        end
    end"#,
    )
    .unwrap();
    std::fs::write(&units,r#"{
        "units":[{"slot":1,"kind":0,"x":32,"y":48,"hp":40,"max_hp":40},
                 {"slot":1,"kind":0,"x":64,"y":48,"hp":40,"max_hp":40},
                 {"slot":6,"kind":65,"x":96,"y":48,"hp":22,"max_hp":100,"shields":3,"max_shields":60}],
        "changes":[{"frame":1,"id":3,"source":1,"weapon":0,"shields":1},
                   {"frame":1,"id":3,"source":2,"weapon":0,"shields":0,"raw_hp256":515},
                   {"frame":1,"id":3,"source":1,"weapon":0,"raw_hp256":40000},
                   {"frame":2,"id":3,"source":1,"weapon":0,"raw_hp256":40000}]
    }"#).unwrap();
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_scmod-script"))
        .arg("check")
        .arg(&script)
        .args(["2", "--config"])
        .arg(&config)
        .arg("--units")
        .arg(&units)
        .output()
        .unwrap();
    for p in [script, config, units] {
        std::fs::remove_file(p).unwrap();
    }
    std::fs::remove_dir(dir).unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["weaponHits"], 4);
    assert_eq!(report["counters"]["Minerals(1)"], 1);
    assert_eq!(report["counters"]["Minerals(2)"], 1);
}

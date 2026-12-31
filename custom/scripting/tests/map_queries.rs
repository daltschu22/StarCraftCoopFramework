use scmod_script::{Battlefield, Counter, Inputs, Location, Script, UnitState, Units};

fn script(body: &str) -> Script {
    let doc = serde_json::json!({
        "api": 1, "requires": ["switches","locations","nearby","orders"],
        "source": format!("return function(f,g) {body} end"),
    });
    Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap()
}

#[test]
fn map_snapshots_use_editor_indices_and_switch_writes_are_atomic() {
    let mut map = Battlefield::default();
    map.switches[0] = 3;
    map.locations.resize(255, Location::default());
    map.locations[254].left = 72;
    let mut s = script(
        r#"
        local r = g.location(255)
        if f == 0 and g.switch(1) then
            g.set_switch(1, false)
            g.set_switch(256, true)
            r.left = -500
        end
        if not g.switch(1) and g.switch(256) and g.switch(2) then
            g.set_minerals(1, g.location(255).left)
        end
    "#,
    );
    for f in 0..2 {
        let e = s
            .step_on_map(f, |_| 0, Inputs::new(&Units::new()), &map)
            .unwrap();
        assert_eq!(e.writes[&Counter::Minerals(1)], 72 + f);
        e.apply_switches(&mut map.switches);
        assert_eq!((map.switches[0], map.switches[31]), (2, 128));
        map.locations[254].left += 1;
    }
    for body in [
        "g.switch(0)",
        "g.set_switch(257,false)",
        "g.set_switch(1,1)",
        "g.location(256)",
        "g.location(-1)",
        "g.nearby(0,0,-1)",
    ] {
        let mut bad = script(&format!("g.set_switch(3,true) {body}"));
        assert!(
            bad.step_on_map(0, |_| 0, Inputs::new(&Units::new()), &map)
                .is_err()
        );
        assert_eq!(map.switches[0], 2);
    }
}

#[test]
fn nearby_is_inclusive_sorted_filtered_and_shares_the_scan_limit() {
    let units = [(9, 2, 5, 0), (4, 1, 3, 4), (2, 1, 4, 4), (1, 1, 0, 0)]
        .into_iter()
        .map(|(id, slot, x, y)| {
            (
                id,
                UnitState {
                    slot,
                    x,
                    y,
                    kind: 7,
                    hp: 5,
                    max_hp: 5,
                    ..Default::default()
                },
            )
        })
        .collect::<Units>();
    let e = script(
        r#"
        local list = g.nearby(0,0,5,nil,7)
        g.set_gas(1,list[1]*100+list[2]*10+list[3])
        g.set_gas(2,#g.nearby(0,0,5,1))
        g.remove(1)
        g.set_gas(3,#g.nearby(0,0,0))
    "#,
    )
    .step_with_units(0, |_| 0, &units)
    .unwrap();
    assert_eq!(e.writes[&Counter::Gas(1)], 149);
    assert_eq!(e.writes[&Counter::Gas(2)], 2);
    assert_eq!(e.writes[&Counter::Gas(3)], 0);
    let err = script("for i=1,32 do g.units() end g.nearby(0,0,1)")
        .step(0, |_| 0)
        .unwrap_err();
    assert!(err.to_string().contains("scan limit"));
    let mut legacy = Script::load(br#"{"api":1,"source":"return function(f,g) if g.nearby or g.switch or g.location then g.set_gas(1,1) end end"}"#).unwrap();
    assert!(legacy.step(0, |_| 0).unwrap().writes.is_empty());
}

#[test]
fn profile_a_full_roster_and_include_failed_ticks_in_peak() {
    let units = (1..=3400)
        .map(|id| {
            (
                id,
                UnitState {
                    slot: 1,
                    x: id as i16,
                    ..Default::default()
                },
            )
        })
        .collect::<Units>();
    let mut s = script(
        "local ids=g.nearby(0,0,3400) local n=0 for i=1,#ids do n=n+ids[i] end g.set_gas(1,n)",
    );
    let start = std::time::Instant::now();
    for f in 0..100 {
        let e = s.step_with_units(f, |_| 0, &units).unwrap();
        assert_eq!(e.writes[&Counter::Gas(1)], 5_781_700);
    }
    println!(
        "100 full roster queries in {:?}, peak {:?}",
        start.elapsed(),
        s.instructions()
    );
    let mut bad = script("if f==7 then while true do end end");
    bad.step(0, |_| 0).unwrap();
    assert!(bad.step(7, |_| 0).is_err());
    assert_eq!(bad.instructions().peak_frame, Some(7));
    assert_eq!(bad.instructions().peak, 50000);
}

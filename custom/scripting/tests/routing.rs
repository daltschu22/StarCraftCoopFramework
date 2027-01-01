use scmod_script::{Battlefield, Context, Counter, Inputs, Script, Units};

fn execute(source: &str, size: u16, clear: &dyn Fn(i16, i16) -> bool) -> Result<Vec<u32>, String> {
    let doc = serde_json::json!({"api":1,"requires":["routing"],"source":format!("return function(f,g) {source} end")});
    let mut vm = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
    vm.context(
        Context {
            width: size,
            height: size,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    let map = Battlefield {
        walkable: clear,
        ..Default::default()
    };
    (0..2)
        .map(|frame| {
            let out = vm
                .step_on_map(frame, |_| 0, Inputs::new(&Units::new()), &map)
                .map_err(|e| e.to_string())?;
            Ok(out.writes.get(&Counter::Minerals(1)).copied().unwrap_or(0))
        })
        .collect()
}

#[test]
fn detours_follow_the_only_open_gap_then_reach_the_exact_goal() {
    let wall = |x: i16, y: i16| x / 8 != 6 || y / 8 >= 9;
    let values = execute(
        r#"
        local path = g.route(12,12,88,13,8)
        local far=0
        for i=1,#path do if path[i].y>far then far=path[i].y end end
        if far>=76 and path[#path].x==88 and path[#path].y==13 then
            g.set_minerals(1,#path)
        end"#,
        112,
        &wall,
    )
    .unwrap();
    assert_eq!(values[0], values[1]);
    assert!(values[0] >= 3);
}

#[test]
fn checks_corners_both_endpoints_and_footprint() {
    let narrow = |x: i16, y: i16| x / 8 != 6 || y / 8 == 6;
    let test = r#"
        local p,reason=g.route(20,52,100,52,8+f*8)
        if (f==0 and p and #p==1) or (f==1 and reason=="unreachable") then
            g.set_minerals(1,5)
        end"#;
    assert_eq!(execute(test, 128, &narrow).unwrap(), [5, 5]);
    let isolated = |x: i16, y: i16| (x / 8) == (y / 8);
    assert_eq!(
        execute(
            r#"
        local p,reason=g.route(4,4,12,12,8)
        if not p and reason=="unreachable" then g.set_minerals(1,3) end"#,
            16,
            &isolated
        )
        .unwrap(),
        [3, 3]
    );
    assert_eq!(
        execute(
            r#"
        local p,reason=g.route(1,1,40,40,16)
        if not p and reason=="blocked" then g.set_minerals(1,2) end"#,
            64,
            &|_, _| true
        )
        .unwrap(),
        [2, 2]
    );
}

#[test]
fn validates_before_routing_and_bounds_search() {
    for bad in [
        "g.route(0,0,64,32,8)",
        "g.route(20,20,22,22,13)",
        "g.route(20,20,22,22,16) g.route(20,20,22,22,16)",
    ] {
        assert!(execute(bad, 64, &|_, _| true).is_err());
    }
    let n = std::cell::Cell::new(0);
    let blocked = |x: i16, _: i16| {
        n.set(n.get() + 1);
        x / 8 != 1000
    };
    let result = execute(
        r#"
        local p, reason=g.route(128,128,16256,16256,32)
        if not p and reason=="limit" then g.set_minerals(1,1) end"#,
        16384,
        &blocked,
    )
    .unwrap();
    assert_eq!(result, [1, 1]);
    assert!(n.get() <= 2 * 65536)
}

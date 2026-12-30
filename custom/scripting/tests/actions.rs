use scmod_script::{Action, Counter, Document, Inputs, Script, Units};

fn script(source: &str) -> Script {
    let doc = Document {
        api: 1,
        source: source.into(),
        images: vec![],
        ..Default::default()
    };
    Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap()
}

fn click(slot: u8, id: u16, issued: u32) -> Action {
    Action {
        slot,
        id,
        issued,
        point: None,
    }
}

#[test]
fn turn_records_are_bounded_and_do_not_choose_their_own_sender() {
    let a = click(2, 65535, u32::MAX);
    let mut field = [0u8; 80];
    let text = a.message();
    field[..text.len()].copy_from_slice(text.as_bytes());
    assert_eq!(Action::parse(2, &field), Some(a));
    assert_eq!(Action::parse(1, &field), Some(click(1, 65535, u32::MAX)));
    assert_eq!(Action::parse(9, &field), None);
    assert_eq!(Action::parse(1, &field[..79]), None);
    field[78] = 10;
    assert_eq!(Action::parse(1, &field), None);
    for value in [
        "Hello",
        "SCMOD-ACTION/2 8 4",
        "SCMOD-ACTION/1 2 4 P1",
        "SCMOD-ACTION/1 02 4",
        "SCMOD-ACTION/1 0 4",
        "SCMOD-ACTION/1 65536 4",
    ] {
        let mut field = [0u8; 80];
        field[..value.len()].copy_from_slice(value.as_bytes());
        assert_eq!(Action::parse(1, &field), None);
    }
}
fn run(s: &mut Script, frame: u32, input: &[Action]) -> scmod_script::Effects {
    let units = Units::new();
    let mut inputs = Inputs::new(&units);
    inputs.actions = input;
    s.step_with_inputs(frame, |_| 0, inputs).unwrap()
}

#[test]
fn authenticates_owner_expires_old_clicks_and_orders_by_slot() {
    let mut s = script(
        r#"
return function(f,g,u)
    if f ~= 5 then u.button(1, "One", 20,20,100,40) end
    u.button(2, "", 120,20,100,40, 2)
    local a = g.actions()
    if #a > 0 then
        g.set_gas(1, a[1].slot)
        a[1].slot=8
        g.set_gas(2, g.actions()[1].slot)
    end
end"#,
    );
    assert!(run(&mut s, 1, &[click(1, 1, 0)]).accepted.is_empty());
    let batch = run(
        &mut s,
        2,
        &[
            click(2, 2, 1),
            click(1, 2, 1),
            click(1, 1, 1),
            click(2, 1, 1),
        ],
    );
    assert_eq!(batch.accepted, [click(1, 1, 1), click(2, 2, 1)]);
    assert_eq!(batch.writes[&Counter::Gas(1)], 1);
    assert_eq!(batch.writes[&Counter::Gas(2)], 1);
    assert!(
        run(
            &mut s,
            3,
            &[
                click(0, 1, 2),
                click(9, 1, 2),
                click(1, 1, 1),
                click(1, 2, 2),
                click(2, 2, 3)
            ]
        )
        .accepted
        .is_empty()
    );
    assert!(run(&mut s, 4, &[]).accepted.is_empty());
    run(&mut s, 5, &[]);
    assert!(run(&mut s, 6, &[click(1, 1, 4)]).accepted.is_empty());
    assert!(run(&mut s, 7, &[click(1, 1, 4)]).accepted.is_empty());
    assert!(run(&mut s, 250, &[click(1, 1, 9)]).accepted.is_empty());
    assert_eq!(
        run(&mut s, 251, &[click(1, 1, 11)]).accepted,
        [click(1, 1, 11)]
    );
}

#[test]
fn invalid_buttons_and_access_limits_stop_before_commit() {
    for call in [
        "u.button(1,'a',0,0,1,1) u.button(1,'b',0,0,1,1)",
        "u.button(0,'a',0,0,1,1)",
        "u.button(65536,'a',0,0,1,1)",
        "u.button(1,'a',0,0,1,1,9)",
        "u.button(1,99,0,0,1,1)",
        "u.button(1,'x\\ny',0,0,1,1)",
        "u.button(1,'a',1279,0,2,1)",
        "u.button(1,'a',0,0,2,0)",
        "u.button(1,'a',-1,0,2,1)",
        "for i=1,33 do u.button(i,'x',0,0,1,1) end",
        "for i=1,33 do g.actions() end",
    ] {
        let mut s = script(&format!(
            "return function(f,g,u) g.set_gas(1,100) {call} end"
        ));
        assert!(s.step(1, |_| 0).is_err(), "{call}");
        assert!(s.step(2, |_| 0).is_err());
    }
}

#[test]
fn real_example_checks_balance_and_handles_two_players_in_one_tick() {
    let mut s = script(include_str!("../examples/transfer.lua"));
    let units = Units::new();
    let mut input = Inputs::new(&units);
    let balance = |k| {
        if matches!(k, Counter::Minerals(_)) {
            100
        } else {
            0
        }
    };
    s.step(1, balance).unwrap();
    let actions = [click(1, 101, 1), click(2, 102, 1)];
    input.actions = &actions;
    let batch = s.step_with_inputs(2, balance, input).unwrap();
    assert_eq!(batch.accepted.len(), 2);
    for p in 1..=2 {
        assert_eq!(batch.writes[&Counter::Minerals(p)], 50);
        assert_eq!(batch.writes[&Counter::Gas(p)], 25);
    }
    assert!(
        run(&mut s, 3, &[click(1, 101, 2), click(2, 102, 2)])
            .accepted
            .is_empty()
    );
}

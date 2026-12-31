use egui::{Event, PointerButton, Rect, pos2, vec2};
use scmod_script::{
    Action, Battlefield, Context, Counter, Inputs, Script, Units,
    render::{Button, Pointer, View},
};

fn action(slot: u8, x: u16, y: u16) -> Action {
    Action {
        id: 54,
        slot,
        issued: 10,
        point: Some([x, y]),
    }
}
fn wire(a: Action) -> [u8; 80] {
    let mut record = [0; 80];
    let message = a.message();
    record[..message.len()].copy_from_slice(message.as_bytes());
    record
}
#[test]
fn accepts_a_single_authorized_map_position_in_the_next_turn() {
    let mut s=Script::load(br#"{"api":1,"requires":["targeting"],"source":"return function(f,g,u) u.target_button(54,'Move',1,1,90,24,2) u.button(55,'Pay',1,40,90,24) for i=1,#g.actions() do local a=g.actions()[i] g.set_minerals(a.slot,a.x*1000+a.y) end end"}"#).unwrap();
    s.context(
        Context {
            width: 768,
            height: 512,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    s.step(9, |_| 0).unwrap();
    let accepted = action(2, 477, 109);
    let field = wire(accepted);
    let invalid = [
        action(1, 477, 109),
        action(2, 768, 0),
        action(2, 1, 512),
        Action {
            point: None,
            ..accepted
        },
        Action { id: 55, ..accepted },
        Action {
            issued: 8,
            ..accepted
        },
        Action {
            issued: 12,
            ..accepted
        },
    ];
    let mut all = invalid.to_vec();
    all.extend([Action::parse(2, &field).unwrap(), action(2, 3, 1)]);
    let units = Units::new();
    let input = || Inputs {
        units: &units,
        hits: &[],
        dropped: 0,
        actions: &all,
    };
    let r = s.step_with_inputs(12, |_| 0, input()).unwrap();
    assert_eq!(r.accepted, [accepted]);
    assert_eq!(r.writes[&Counter::Minerals(2)], 477109);
    assert!(
        s.step_with_inputs(
            13,
            |_| 0,
            Inputs {
                actions: &[accepted],
                ..input()
            }
        )
        .unwrap()
        .accepted
        .is_empty()
    );
    assert!(Action::parse(2, &wire(action(2, 16384, 1))).is_none());
    assert!(Action::parse(2, &wire(action(2, 1, 16384))).is_none());
}

#[test]
fn large_512_map_coordinates_and_actions() {
    let mut s = Script::load(
        br#"{"api":1,"requires":["targeting","world","nearby","orders","sound"],"source":"return function(f,g,u) local m=g.map() u.target_button(54,'Go',1,1,90,24,2) u.world.circle(15000,15000,0,64,100,2,0xffffffff) if f==12 and m.width==16384 and m.height==16384 and g.walkable(12000,14000) and #g.nearby(12000,14000,20000)==0 then g.sound(165,12000,14000) local a=g.actions()[1] if a then g.set_minerals(2,a.x+a.y) end end end"}"#,
    )
    .unwrap();
    s.context(
        Context {
            mission: "C01".into(),
            difficulty: "regular".into(),
            humans: vec![1, 2],
            width: 16384,
            height: 16384,
        },
        None,
    )
    .unwrap();
    let far = action(2, 12000, 14000);
    assert_eq!(Action::parse(2, &wire(far)), Some(far));
    let units = Units::new();
    s.step_on_map(10, |_| 0, Inputs::new(&units), &Battlefield::default())
        .unwrap();
    let r = s
        .step_on_map(
            12,
            |_| 0,
            Inputs {
                units: &units,
                hits: &[],
                dropped: 0,
                actions: &[far],
            },
            &Battlefield::default(),
        )
        .unwrap();
    assert_eq!(r.accepted, [far]);
    assert_eq!(r.writes[&Counter::Minerals(2)], 26000);
    let mut bad = Script::load(br#"{"api":1,"source":"return function() end"}"#).unwrap();
    assert!(
        bad.context(
            Context {
                width: 16385,
                height: 16384,
                ..Context::default()
            },
            None
        )
        .is_err()
    );
}
#[test]
fn point_click_cancels_and_obeys_the_camera() {
    let screen = Rect::from_min_size(pos2(0., 0.), vec2(1280., 720.));
    let view = View::camera(screen, [80, 40, 640, 360], (2048, 2048), None);
    let b = Button {
        id: 54,
        target: true,
        rect: Rect::from_min_size(pos2(1., 1.), vec2(70., 30.)),
    };
    let click = |x, y, button| {
        [true, false].map(|pressed| Event::PointerButton {
            pos: pos2(x, y),
            button,
            pressed,
            modifiers: Default::default(),
        })
    };
    let mut p = Pointer::default();
    let hit = click(10., 10., PointerButton::Primary);
    let map = click(200., 300., PointerButton::Primary);
    for cancel in [
        click(40., 80., PointerButton::Secondary).to_vec(),
        vec![Event::WindowFocused(false)],
        vec![Event::Key {
            key: egui::Key::Escape,
            physical_key: None,
            pressed: true,
            repeat: false,
            modifiers: Default::default(),
        }],
        click(400., 710., PointerButton::Primary).to_vec(),
    ] {
        assert!(p.update(2, 5, &[b], view, &hit, |_| true).is_none());
        assert!(p.targeting());
        assert!(p.update(2, 6, &[b], view, &cancel, |_| true).is_none());
        assert!(!p.targeting());
        assert!(p.update(2, 7, &[b], view, &map, |_| true).is_none());
    }
    p.update(2, 9, &[b], view, &hit, |_| true);
    assert_eq!(
        p.update(2, 10, &[b], view, &map, |_| true),
        Some(action(2, 180, 190))
    );
    p.update(2, 12, &[b], view, &hit, |_| true);
    assert!(p.update(2, 14, &[], view, &map, |_| true).is_none());
}

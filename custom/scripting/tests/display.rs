use egui::{Rect, pos2, vec2};
use scmod_script::{Action, Anchor, Draw, Inputs, Point, Script, Units, render::View};
use serde_json::json;
fn script(text: &str) -> Script {
    let doc = json!({"api":1,"requires":["hud","world"],"source":format!("return function(f,g,u) {text} end")});
    Script::load(doc.to_string().as_bytes()).unwrap()
}
#[test]
fn owner_and_budget_apply_to_the_whole_display() {
    let mut s = script(
        "u.only(2) u.anchor('left') u.button(19,'Act',8,9,90,31) u.only(nil) for i=1,508 do u.world.circle(3,4,0,2,0,255) end",
    );
    let commands = s.step(0, |_| 0).unwrap().overlay;
    assert_eq!(commands.len(), 512);
    assert!(matches!(commands[2], Draw::Button { owner: Some(2), .. }));
    let units = Units::new();
    let mut input = Inputs::new(&units);
    let actions = [1, 2].map(|slot| Action {
        point: None,
        slot,
        id: 19,
        issued: 0,
    });
    input.actions = &actions;
    assert_eq!(
        s.step_with_inputs(1, |_| 0, input).unwrap().accepted,
        [actions[1]]
    );
    for invalid in [
        "u.only(2) u.button(1,'Go',1,1,90,20,1)",
        "u.only(false)",
        "u.anchor('side')",
        "u.text_box(1,1,100,12,0,'text','full')",
        "for i=1,513 do u.rect(1,1,10,20,0) end",
        "u.world.arc(1,2,0,10,101,1,255)",
        "u.world.fog('no')",
        "u.world.text(1,2,0,12,255,'bad\\ntext')",
    ] {
        assert!(script(invalid).step(0, |_| 0).is_err(), "{invalid}")
    }
}
#[test]
fn projection_tracks_zoom_pan_and_lift_but_cannot_target_console() {
    for (sw, sh) in [(960., 720.), (1280., 720.), (1680., 720.)] {
        assert_eq!(Anchor::Left.canvas(sw, sh).0, 0.);
        assert_eq!(Anchor::Top.canvas(sw, sh).1, 0.);
        let (x, y, s) = Anchor::Right.canvas(sw, sh);
        assert_eq!(x + 1280. * s, sw);
        assert_eq!(y, (sh - 720. * s) / 2.);
        for camera in [[0, 0, 1024, 768], [40, 30, 640, 480], [67, 18, 800, 600]] {
            let screen = Rect::from_min_size(pos2(6., 7.), vec2(sw, sh));
            let v = View::camera(screen, camera, (2048, 2048), None);
            let p = Point {
                x: 166,
                y: 120,
                up: 12,
            };
            let screen_point = v.project(p);
            assert_eq!(v.ground(screen_point + vec2(0.1, 0.1)), Some([166, 108]));
            assert_eq!(v.ground(pos2(400., 660.)), None);
            assert_eq!(v.ground(pos2(2., 3.)), None);
        }
    }
}
#[test]
fn world_visibility_is_local_and_hud_is_drawn_above() {
    let mut s = script(
        "u.rect(1,1,6,6,0xffffffff) u.world.line(0,0,0,120,120,10,2,255) u.only(2) u.world.fog(false) u.world.arc(30,60,0,10,40,2,255)",
    );
    let commands = s.step(0, |_| 0).unwrap().overlay;
    let count = |slot, see| {
        let ctx = egui::Context::default();
        let screen = Rect::from_min_size(pos2(0., 0.), vec2(1280., 720.));
        let view = View::camera(screen, [0, 0, 640, 360], (1024, 1024), None);
        let mut output = ctx.run_ui(
            egui::RawInput {
                screen_rect: Some(screen),
                ..Default::default()
            },
            |_| {
                scmod_script::render::paint(
                    &ctx,
                    &commands,
                    slot,
                    view,
                    |x, _| x == 0 || see,
                    |_| true,
                    |_, _, _, _, _| None,
                );
            },
        );
        output.textures_delta.clear();
        assert!(matches!(
            output.shapes.last().unwrap().shape,
            egui::Shape::Rect(_)
        ));
        output.shapes.len()
    };
    assert_eq!(count(1, true), count(1, false) + 1);
    assert_eq!(count(2, false), count(1, false) + 1);
}

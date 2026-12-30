use scmod_script::{Document, Draw, MAX_IMAGES, Script};

fn png(w: u32, h: u32, color: png::ColorType, pixels: &[u8]) -> Vec<u8> {
    let mut output = vec![];
    let mut encoder = png::Encoder::new(&mut output, w, h);
    encoder.set_color(color);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(pixels).unwrap();
    writer.finish().unwrap();
    output
}

fn document(images: &[&str], source: &str) -> Vec<u8> {
    serde_json::to_vec(&Document {
        api: 1,
        images: images.iter().map(|s| s.to_string()).collect(),
        source: source.to_owned(),
        ..Default::default()
    })
    .unwrap()
}

#[test]
fn preflight_limits_validates_and_decodes_only_declared_pngs() {
    let bytes = png(1, 1, png::ColorType::GrayscaleAlpha, &[17, 66]);
    let doc = document(&["pilot.png"], "return function() end");
    assert!(Script::load(&doc).is_err());
    let (_, images) = Script::load_with_assets(&doc, |path| {
        assert_eq!(path, "scmod/ui/pilot.png");
        Some(&bytes)
    })
    .unwrap();
    assert_eq!(images["pilot.png"].rgba, [17, 17, 17, 66]);
    assert!(Script::load_with_assets(&doc, |_| Some(&bytes[..bytes.len() - 12])).is_err());
    assert!(Script::load_with_assets(&doc, |_| Some(b"invalid png")).is_err());
    let wide = png(2049, 1, png::ColorType::Grayscale, &[0; 2049]);
    assert!(Script::load_with_assets(&doc, |_| Some(&wide)).is_err());
    for name in [
        "../pilot.png",
        "C:/pilot.png",
        "bad/name.png",
        "thing.dll",
        ".png",
        "x.PNG",
        "a.b.png",
    ] {
        let doc = document(&[name], "return function() end");
        assert!(
            Script::load_with_assets::<&[u8]>(&doc, |_| panic!("invalid name reached reader"))
                .is_err()
        );
    }
    let doc = document(&["a.png", "a.png"], "return function() end");
    assert!(Script::load_with_assets(&doc, |_| Some(&bytes)).is_err());
    let doc = document(&["p.png"; MAX_IMAGES + 1], "return function() end");
    assert!(
        Script::load_with_assets::<&[u8]>(&doc, |_| panic!("invalid count reached reader"))
            .is_err()
    );
}

#[test]
fn sheet_ticks_have_repeatable_order_and_dimensions() {
    let bytes = png(128, 32, png::ColorType::Rgba, &[255; 128 * 32 * 4]);
    let doc = document(&["operator.png"], include_str!("../examples/radio.lua"));
    let (mut script, _) = Script::load_with_assets(&doc, |_| Some(&bytes)).unwrap();
    for tick in 0..=240 {
        let batch = script.step(tick, |_| 0).unwrap();
        if tick == 240 {
            assert!(batch.overlay.is_empty());
            break;
        }
        assert_eq!(batch.overlay.len(), 9);
        assert!(
            matches!(batch.overlay[3],Draw::Image { columns:4,rows:1,frame,..} if frame == (tick/6)%4)
        );
    }
}

#[test]
fn static_images_are_bounded_by_the_draw_budget_and_invalid_frames_discard_writes() {
    let bytes = png(2, 2, png::ColorType::Rgb, &[0; 12]);
    let doc = document(
        &["face.png"],
        "return function(f,g,u) local w,h=u.image_size('face.png') u.image('face.png',0,0,w,h) end",
    );
    let (mut script, images) = Script::load_with_assets(&doc, |_| Some(&bytes)).unwrap();
    assert_eq!(images["face.png"].rgba, [0, 0, 0, 255].repeat(4));
    assert!(matches!(
        script.step(1, |_| 0).unwrap().overlay[0],
        Draw::Image {
            w: 2,
            h: 2,
            columns: 1,
            rows: 1,
            frame: 0,
            ..
        }
    ));
    for call in [
        "u.image('other.png',0,0,2,2)",
        "u.image_size('../face.png')",
        "u.image('face.png',0,0,0,2)",
        "u.image('face.png',0,0,1,1,2,2,4)",
        "u.image('face.png',0,0,1,1,2,2,-1)",
        "u.image('face.png',0,0,1,1,2)",
        "u.image('face.png',0,0,1,1,3,1,0)",
        "for i=1,129 do u.image('face.png',0,0,1,1) end",
    ] {
        let doc = document(
            &["face.png"],
            &format!("return function(f,g,u) g.set_gas(1,1) {call} end"),
        );
        let (mut script, _) = Script::load_with_assets(&doc, |_| Some(&bytes)).unwrap();
        assert!(script.step(1, |_| 0).is_err(), "{call}");
        assert!(script.step(2, |_| 0).is_err());
    }
}

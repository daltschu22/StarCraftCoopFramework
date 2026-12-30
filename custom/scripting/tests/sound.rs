use scmod_script::{Cue, Mixer, SOUND_PREFIX, Script};

fn wav(count: usize) -> Vec<u8> {
    // 8 kHz mono, constant signal for mix assertions. Never sent to a device.
    let len = (count * 2) as u32;
    let mut b = Vec::from(*b"RIFF");
    b.extend((36 + len).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(1u16.to_le_bytes());
    b.extend(8000u32.to_le_bytes());
    b.extend(16000u32.to_le_bytes());
    b.extend(2u16.to_le_bytes());
    b.extend(16u16.to_le_bytes());
    b.extend(b"data");
    b.extend(len.to_le_bytes());
    for _ in 0..count {
        b.extend(20000i16.to_le_bytes());
    }
    b
}

fn load(body: &str) -> Script {
    let doc = serde_json::json!({"api":1,"source":format!("return function(f,g,u) {body} end"),"requires":["hud","sound"],"sounds":["sample.wav","other.wav"]});
    Script::load_with_assets(&serde_json::to_vec(&doc).unwrap(), |k| {
        k.starts_with(SOUND_PREFIX).then(|| wav(337))
    })
    .unwrap()
    .0
}

#[test]
fn only_the_intended_player_hears_a_clip_and_skipping_clears_it() {
    let mut s = load(
        r#"
        u.only(2)
        if u.sound_frames("sample.wav")~=2 then bad() end
        if f==1 then
            g.sound(242,400,500)
            u.sound("sample.wav",50)
        else u.stop_sound("sample.wav") end
    "#,
    );
    let batch = s.step(1, |_| 0).unwrap();
    assert_eq!(
        batch.cues[0],
        Cue::Game {
            id: 242,
            point: Some([400, 500])
        }
    );
    let mut p1 = Mixer::default();
    let mut p2 = Mixer::default();
    p1.update(&s.sounds, &batch.cues, 1);
    p2.update(&s.sounds, &batch.cues, 2);
    assert!(!p1.playing());
    assert!(p2.playing());
    let mut output = [0; 40];
    p2.mix(&mut output, 50);
    assert_eq!(output, [5000; 40]);
    p2.mix(&mut output, 0);
    assert_eq!(output, [0; 40]);
    let next = s.step(2, |_| 0).unwrap();
    p2.update(&s.sounds, &next.cues, 2);
    p2.mix(&mut output, 100);
    assert_eq!(output, [0; 40]);
    assert!(!p2.playing());
}

#[test]
fn complete_playback_clamps_the_mix_restarts_by_name_and_releases_voices() {
    let mut s = load(r#"u.sound("sample.wav") u.sound("other.wav")"#);
    let commands = s.step(0, |_| 0).unwrap();
    let mut mix = Mixer::default();
    let mut short = [0; 20];
    mix.update(&s.sounds, &commands.cues, 1);
    mix.mix(&mut short, 100);
    assert_eq!(short, [i16::MAX; 20]);
    mix.update(&s.sounds, &commands.cues[..1], 1);
    mix.update(
        &s.sounds,
        &[Cue::Stop {
            name: "other.wav".to_owned(),
            owner: None,
        }],
        1,
    );
    let len = 337 * 6 * 2;
    let mut out = vec![0; len + 20];
    mix.mix(&mut out, 100);
    assert!(out[..len].iter().all(|v| *v == 20000));
    assert!(out[len..].iter().all(|v| *v == 0));
    assert!(!mix.playing());
}

#[test]
fn bad_sound_data_ids_levels_and_positions_never_publish() {
    for call in [
        "g.sound(0)",
        "g.sound(1144)",
        "g.sound(165,32)",
        "g.sound(165,8192,1)",
        "g.sound(2.0)",
        "u.sound('missing.wav')",
        "u.sound('sample.wav',101)",
        "u.sound_frames('../sample.wav')",
        "u.stop_sound('other')",
        "for i=1,17 do g.sound(1) end",
    ] {
        let mut vm = load(call);
        assert!(vm.step(1, |_| 0).is_err(), "{call}");
    }
    let doc =
        br#"{"api":1,"source":"return function() end","requires":["sound"],"sounds":["x.wav"]}"#;
    for bad in [
        vec![],
        b"RIFF".to_vec(),
        wav(0),
        wav(100)[..200].to_vec(),
        wav(120 * 8000 + 1),
    ] {
        assert!(Script::load_with_assets(doc, |_| Some(&bad)).is_err());
    }
    for names in [
        vec!["a.wav", "a.wav"],
        vec!["../a.wav"],
        vec!["a.ogg"],
        vec!["a.mp3"],
    ] {
        let doc = serde_json::json!({"api":1,"requires":["sound"],"sounds":names,"source":"return function() end"});
        assert!(
            Script::load_with_assets(&serde_json::to_vec(&doc).unwrap(), |_| Some(wav(20)))
                .is_err()
        );
    }
}

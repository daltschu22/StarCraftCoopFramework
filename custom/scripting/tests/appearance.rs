use scmod_script::{Animations, Cards, ISCRIPT, ISCRIPT_SD, Script, UnitState, Units};

fn table() -> Vec<u8> {
    let mut bytes = vec![0u8; 64];
    bytes[0] = 52;
    bytes[2] = 5;
    bytes[4] = 5;
    for (i, script) in [101u16, 710].into_iter().enumerate() {
        let at = 8 + 16 * i;
        bytes[at..at + 4].copy_from_slice(b"SCPE");
        bytes[at + 4] = 2;
        bytes[at + 8] = 2;
        bytes[at + 14] = if i == 0 { 2 } else { 4 };
        let start = 52 + i * 4;
        bytes[start..start + 2].copy_from_slice(&script.to_le_bytes());
        bytes[start + 2] = at as u8;
    }
    bytes[60..62].fill(255);
    bytes
}

#[test]
fn validate_animation_offsets_and_reject_mixed_resolution_tables() {
    let bytes = table();
    let t = Animations::parse(&bytes).unwrap();
    assert_eq!(t.entry(8), Some(101));
    assert_eq!(t.pose(101, None, 3).unwrap().pos, 2);
    assert_eq!(t.pose(101, Some(710), 3).unwrap().pos, 4);
    assert!(t.pose(101, None, 1).is_none());
    assert!(t.pose(101, None, 4).is_none());
    assert!(t.pose(101, Some(721), 0).is_none());
    for (i, b) in [
        (8, 0),
        (12, 255),
        (16, 8),
        (16, 24),
        (16, 255),
        (16, 52),
        (2, 0xff),
        (58, 8),
        (0, 255),
        (60, 0),
    ] {
        let mut bad = bytes.clone();
        bad[i] = b;
        assert!(Animations::parse(&bad).is_err(), "index {i}");
    }
    for n in 0..bytes.len() {
        assert!(Animations::parse(&bytes[..n]).is_err())
    }
    let doc = br#"{"api":1,"requires":["animations"],"source":"return function() end"}"#;
    assert!(
        Script::load_with_assets(doc, |k| match k {
            ISCRIPT => Some(&bytes[..]),
            ISCRIPT_SD => Some(&bytes[1..]),
            _ => None,
        })
        .is_err()
    );
}

#[test]
fn pack_skips_opaque_rows_without_making_them_addressable() {
    let mut bytes = table();
    bytes[24..28].copy_from_slice(b"DATA");
    // Add a third row with an unknown SCPE layout, out of ID order.
    bytes[40..44].copy_from_slice(b"SCPE");
    bytes[44] = 99;
    bytes.splice(60..60, [9, 0, 40, 0]);
    assert!(Animations::parse(&bytes).is_err());
    let doc = br#"{"api":1,"requires":["animations"],"source":"return function() end"}"#;
    let (vm, _) = Script::load_with_assets(doc, |_| Some(&bytes)).unwrap();
    let t = vm.animations.unwrap();
    assert_eq!(t.skipped().iter().copied().collect::<Vec<_>>(), [9, 710]);
    assert!(t.warning().unwrap().contains("9, 710"));
    assert_eq!(t.entry(24), None);
    assert_eq!(t.entry(40), None);
    assert_eq!(t.pose(101, None, 3).unwrap().pos, 2);
    for id in [9, 710] {
        assert!(t.pose(101, Some(id), 0).is_none());
        assert!(t.pose(id, Some(101), 0).is_none());
    }
    // A damaged directory, a start inside an opaque header, a bad opcode,
    // a duplicate ID or no usable tables must still stop the load.
    for (index, value) in [
        (0, 255),
        (8, 0),
        (16, 24),
        (16, 43),
        (16, 52),
        (2, 255),
        (58, 12),
        (58, 49),
        (58, 0),
        (62, 24),
        (60, 101),
        (64, 0),
    ] {
        let mut bad = bytes.clone();
        bad[index] = value;
        assert!(
            Animations::parse_pack(&bad).is_err(),
            "index {index}, value {value}"
        );
    }
    let mut bad = bytes.clone();
    bad[60..62].copy_from_slice(&710u16.to_le_bytes());
    assert!(Animations::parse_pack(&bad).is_err());
    assert!(Animations::parse_pack(&bytes[..bytes.len() - 1]).is_err());
}

#[test]
fn change_then_restore_a_units_own_script_without_exposing_offsets_to_lua() {
    let bytes = table();
    let doc=br#"{"api":1,"requires":["animations"],"source":"return function(f,g) if f==0 then if not g.play(1,3,710) or g.unit(1).animation~=3 or g.play(1,2) or g.play(40,0) then bad() end elseif f==1 then g.play(1,0) else g.play(1,28) end end"}"#;
    let (mut vm, _) = Script::load_with_assets(doc, |k| (k == ISCRIPT).then_some(&bytes)).unwrap();
    let mut units = Units::from([(
        1,
        UnitState {
            script: Some(101),
            ..Default::default()
        },
    )]);
    let first = vm.step_with_units(0, |_| 0, &units).unwrap();
    let edit = first.unit_writes[&1];
    assert_eq!(edit.pose.unwrap().script, 710);
    assert!(!serde_json::to_string(&edit).unwrap().contains("header"));
    edit.apply(units.get_mut(&1).unwrap());
    let next = vm.step_with_units(1, |_| 0, &units).unwrap();
    assert_eq!(next.unit_writes[&1].pose.unwrap().script, 101);
    assert!(vm.step_with_units(2, |_| 0, &units).is_err());
}

#[test]
fn cards_use_canonical_types_and_unique_icon_ids() {
    let ok=br#"{"api":1,"source":"return function() end","commands":{"106":{"keep":[7,286,236]}},"requires":["commands"]}"#;
    let vm = Script::load(ok).unwrap();
    assert_eq!(vm.commands.0[&106].keep, [7, 286, 236]);
    for row in [
        r#"{"228":{"keep":[]}}"#,
        r#"{"-1":{"keep":[7]}}"#,
        r#"{"010":{"keep":[]}}"#,
        r#"{"0":{"keep":[1,1]}}"#,
        r#"{"0":{"keep":[65536]}}"#,
        r#"{"0":{"keep":[true]}}"#,
        r#"{"0":{"keep":[]},"0":{"keep":[1]}}"#,
        r#"{"1":{"keep":[],"extra":1}}"#,
    ] {
        assert!(serde_json::from_str::<Cards>(row).is_err(), "{row}")
    }
    for doc in [
        r#"{"api":1,"source":"return function() end","commands":{"1":{"keep":[]}}}"#,
        r#"{"api":1,"source":"return function() end","requires":["commands"]}"#,
    ] {
        assert!(Script::load(doc.as_bytes()).is_err())
    }
}

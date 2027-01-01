use scmod_script::{Script, stock_vulture, vulture_slot};

#[test]
fn training_slot_preserves_conditional_rows_and_building_controls() {
    let factory = [(1, 2), (2, 5), (3, 3), (8, 238)];
    let barracks = [(1, 0), (2, 34), (3, 32), (4, 1), (8, 238), (8, 239)];
    assert_eq!(vulture_slot(&barracks, &factory), Some((0, 5)));
    let mut busy = barracks.to_vec();
    busy.push((5, 70));
    assert_eq!(vulture_slot(&busy, &factory), Some((0, 6)));
    busy.push((6, 71));
    assert_eq!(vulture_slot(&busy, &factory), None);
    assert_eq!(vulture_slot(&[(1, 0), (2, 2)], &factory), None);
    assert_eq!(vulture_slot(&barracks, &[(1, 2), (2, 2), (3, 3)]), None);
    assert_eq!(vulture_slot(&barracks, &[(1, 3), (2, 5)]), None);
    assert_eq!(vulture_slot(&barracks, &[(1, 2), (10, 3)]), None);
}

#[test]
fn only_the_intact_vulture_rule_is_accepted() {
    let expected = [2, 0xff02, 113, 0xff05, 0xff08, 0xffff];
    assert!(stock_vulture(&expected));
    for i in 0..expected.len() {
        let mut changed = expected;
        changed[i] ^= 1;
        assert!(!stock_vulture(&changed));
        assert!(!stock_vulture(&expected[..i]));
    }
}

#[test]
fn production_is_an_explicit_fixed_option_and_never_a_script_supplied_command() {
    let source = "return function() end";
    let load = |caps: &[&str], commands: serde_json::Value| {
        let document =
            serde_json::json!({"api":1, "source":source, "requires":caps, "commands":commands});
        Script::load(&serde_json::to_vec(&document).unwrap())
    };
    assert!(
        !load(&[], serde_json::json!({}))
            .unwrap()
            .needs("barracks-vulture")
    );
    assert!(
        load(&["barracks-vulture"], serde_json::json!({}))
            .unwrap()
            .needs("barracks-vulture")
    );
    assert!(
        load(
            &["barracks-vulture", "commands"],
            serde_json::json!({"111":{"keep":[0]}})
        )
        .is_err()
    );
    assert!(load(&["commands"], serde_json::json!({"111":{"train":2}})).is_err());
    assert!(
        load(
            &["barracks-vulture", "barracks-vulture"],
            serde_json::json!({})
        )
        .is_err()
    );
}

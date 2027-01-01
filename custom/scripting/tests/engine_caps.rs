use scmod_script::{CAPABILITIES, Script};

#[test]
fn native_experiments_require_the_matching_client_and_checker() {
    let named = CAPABILITIES.trim_end_matches(';').split_ascii_whitespace();
    assert!(CAPABILITIES.starts_with("SCMOD_CAPS/1 ") && CAPABILITIES.len() <= 512);
    assert!(CAPABILITIES.ends_with(';'));
    for name in ["engine-routes", "engine-pools"] {
        let doc = serde_json::json!({
            "api": 1, "source": "return function() end", "requires": [name]
        });
        let loaded = Script::load(&serde_json::to_vec(&doc).unwrap());
        assert_eq!(loaded.is_ok(), cfg!(feature = "engine"));
        assert_eq!(named.clone().any(|s| s == name), cfg!(feature = "engine"));
    }
    let doc = serde_json::json!({"api":1,"source":"return function() end"});
    let plain = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
    assert!(!plain.needs("engine-routes") && !plain.needs("engine-pools"));
}

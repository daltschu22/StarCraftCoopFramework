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
    assert!(
        !plain.needs("engine-routes") && !plain.needs("engine-pools") && !plain.needs("engine-dat")
    );
}

#[test]
fn extended_tables_require_opt_in_and_never_load_for_the_regular_client() {
    let doc = br#"{"api":1,"source":"return function() end","requires":["engine-dat"]}"#;
    let mut requested = Vec::new();
    let result = Script::load_with_assets(doc, |key| {
        requested.push(key.to_string());
        None::<Vec<u8>>
    });
    assert!(result.is_err());
    let named = CAPABILITIES.trim_end_matches(';').split_ascii_whitespace();
    assert_eq!(
        named.into_iter().any(|s| s == "engine-dat"),
        cfg!(feature = "engine")
    );
    if cfg!(feature = "engine") {
        assert_eq!(requested, ["scmod/data/engine.json"]);
    } else {
        assert!(requested.is_empty());
    }
}

#[cfg(feature = "engine")]
#[test]
fn placement_compiler_retains_selected_rules_and_excludes_native_high_ids() {
    use std::{fs, process::Command};
    let path = std::env::temp_dir().join(format!("scmod-placements-{}", std::process::id()));
    fs::create_dir(&path).unwrap();
    let run = |choice| {
        fs::write(
            path.join("engine.json"),
            format!(r#"{{"choices":[[-700,{choice}]]}}"#),
        )
        .unwrap();
        Command::new(env!("CARGO_BIN_EXE_scmod-script"))
            .arg("placements")
            .arg(&path)
            .args(["2048", "2048"])
            .output()
            .unwrap()
    };
    fs::write(path.join("briefing.bin"), format!(
        "[control:-700 choice:1]\nname = Wave\n{}spawn 109 128 256 2\ndeaths 261 1 = 7\ntech_availability 0 [1] = 1,1\n[control:-700 choice:2]\nname = Custom\nspawn 262 80 80 2\n[control:-700 choice:3]\nname = Huge\n{}",
        "spawn 38 512 512 1\n".repeat(12), "spawn 0 512 512 1\n".repeat(65)
    )).unwrap();
    let accepted = run(1);
    let high = run(2);
    let huge = run(3);
    fs::remove_dir_all(&path).unwrap();
    assert!(accepted.status.success());
    let out: serde_json::Value = serde_json::from_slice(&accepted.stdout).unwrap();
    let units = out["units"].as_array().unwrap();
    assert_eq!(units.len(), 13);
    assert_eq!(
        units[12],
        serde_json::json!({"type":109,"x":128,"y":256,"slot":2})
    );
    let rest = out["briefing"].as_str().unwrap();
    assert!(!rest.contains("spawn"));
    assert!(rest.contains("deaths 261 1 = 7"));
    assert!(rest.contains("tech_availability 0 [1] = 1,1"));
    assert!(!high.status.success() && !huge.status.success());
}

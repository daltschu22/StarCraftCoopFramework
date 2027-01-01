use super::*;
use crate::Script;
use serde_json::json;

const START: &str = "[players:1,2]\nupgrade0=1,3\nupgrade46=2,3\ntech3=1,1\ntech24=0,1\nupgrade74=4,4\ntech45=1,1\n";

fn load(source: &str, effects: &str, orders: bool) -> Result<Script> {
    let requires = if orders {
        vec!["engine-dat", "orders"]
    } else {
        vec!["engine-dat"]
    };
    let doc = json!({"api":1,"requires":requires,"source":format!("return function(frame,g) {source} end")});
    let config = json!({"tables":["units","upgrades","techdata"],"briefing":true,"availability":true,"choices":[[-700,1]]});
    let briefing = format!(
        "[control:-700 choice:1]\nname = First\n{effects}\n[control:-700 choice:2]\nname = Second\nspawn 262 45 55 2\n"
    );
    Script::load_with_assets(doc.to_string().as_bytes(), |key| {
        Some(match key {
            "scmod/data/engine.json" => config.to_string().into_bytes(),
            "scmod/data/briefing.bin" => briefing.as_bytes().to_vec(),
            "scmod/data/availability.bin" => START.as_bytes().to_vec(),
            "scmod/data/units.dat" => dat::tests::sample("units", 263),
            "scmod/data/upgrades.dat" => dat::tests::sample("upgrades", 77),
            "scmod/data/techdata.dat" => dat::tests::sample("techdata", 46),
            _ => panic!("unexpected asset {key}"),
        })
    })
    .map(|v| v.0)
}

#[test]
fn scoped_data_and_high_counters_apply_once_without_touching_classic_slots() {
    let mut script=load(r#"
        local function assert(v) if not v then g.set_minerals(0,0) end end
        assert(g.dat_count("units")==263)
        assert(g.dat("units",8,261)==30720 and g.dat("units",38,261,3)==18)
        assert(g.dat_rule("level",1,74)==4 and g.dat_rule("max",2,74)==4)
        assert(g.dat_rule("tech",2,45)==1 and g.dat_rule("researched",2,24)==0)
        assert(g.dat_rule("unit",1,261)==0 and g.dat_rule("unit",2,261)==nil)
        assert(g.deaths(1,5)==23 and g.deaths(2,261)==0)
        assert(g.deaths(1,261)==(frame==1 and 7 or 8))
        g.set_deaths(1,261,g.deaths(1,261)+1)
        g.set_minerals(1,g.deaths(1,261))
    "#,"deaths 261 1 = 7\ndeaths 189 2 = 15\nunit_availability 261 [1] = 0\nunit_availability 0 [2] = 1\nspawn 0 32 48 1",true).unwrap();
    script.context(Context::default(), None).unwrap();
    let read = |key| {
        assert_eq!(key, Counter::Deaths(1, 5));
        23
    };
    let a = script.step(1, read).unwrap();
    assert_eq!(
        a.writes,
        BTreeMap::from([(Counter::Minerals(1), 8), (Counter::Deaths(2, 189), 15)])
    );
    assert_eq!(
        a.spawns,
        [Spawn {
            slot: 1,
            kind: 0,
            x: 32,
            y: 48
        }]
    );
    assert_eq!(a.dat_setup.len(), 9);
    assert!(a.dat_setup.contains(&Action::Upgrade {
        player: 1,
        upgrade: 46,
        level: 2,
        max: 3
    }));
    assert!(a.dat_setup.contains(&Action::Tech {
        player: 0,
        tech: 24,
        researched: false,
        available: true
    }));
    assert!(a.dat_setup.contains(&Action::Unit {
        player: 1,
        unit: 0,
        available: true
    }));
    let b = script.step(2, read).unwrap();
    assert!(b.dat_setup.is_empty() && b.spawns.is_empty());
    assert_eq!(b.writes, BTreeMap::from([(Counter::Minerals(1), 9)]));
}

#[test]
fn briefing_and_script_share_the_tick_budget() {
    let counters = (0..MAX_WRITES)
        .map(|id| format!("deaths {id} 1 = 1\n"))
        .collect::<String>();
    let mut full = load("", &counters, false).unwrap();
    full.context(Context::default(), None).unwrap();
    assert_eq!(full.step(0, |_| 0).unwrap().writes.len(), MAX_WRITES);
    let mut extra = load("g.set_deaths(2,261,1)", &counters, false).unwrap();
    extra.context(Context::default(), None).unwrap();
    assert!(extra.step(0, |_| 0).is_err());
    let mut over = load("", &(counters + "deaths 261 2 = 1"), false).unwrap();
    assert!(over.context(Context::default(), None).is_err());
}

#[test]
fn invalid_spawns_and_counters_fail_before_the_first_frame() {
    for (action, orders) in [
        ("spawn 262 50 50 1", true),
        ("spawn 0 0 0 1", false),
        ("spawn 0 8192 0 1", true),
        ("spawn 0 0 0 9", true),
        ("upgrade_availability 78 [4] = 1,1", true),
    ] {
        let mut s = load("", action, orders).unwrap();
        assert!(s.context(Context::default(), None).is_err(), "{action}");
        assert!(s.step(1, |_| 0).is_err());
    }
}

#[test]
fn abort_does_not_commit_high_writes_or_lend_them_to_stock() {
    for bad in [
        "g.deaths(1,228)",
        "g.set_deaths(1,260,1)",
        "g.deaths(1,263)",
        "g.dat('units',8,263)",
        "g.dat('units',38,261,4)",
        "g.dat('images',0,0)",
        "g.dat_rule('level',1,77)",
        "error('abort')",
    ] {
        let mut s = load(
            &format!("g.set_deaths(1,261,333) {bad}"),
            "deaths 261 1 = 10",
            false,
        )
        .unwrap();
        s.context(Context::default(), None).unwrap();
        assert!(
            s.step(1, |_| panic!("unexpected stock access")).is_err(),
            "{bad}"
        );
        assert_eq!(
            s.extended
                .as_ref()
                .unwrap()
                .counter(Counter::Deaths(1, 261)),
            Some(0)
        );
    }
}

#[test]
fn loader_only_requests_named_members_and_rejects_malformed_manifests() {
    let doc = br#"{"api":1,"requires":["engine-dat"],"source":"return function() end"}"#;
    assert!(Script::load(doc).is_err());
    for config in [
        json!({}),
        json!({"tables":[]}),
        json!({"tables":["../units"]}),
        json!({"tables":["units","units"]}),
        json!({"tables":["units"],"plugin":"ignored"}),
    ] {
        assert!(
            Script::load_with_assets(doc, |key| Some(match key {
                "scmod/data/engine.json" => config.to_string().into_bytes(),
                "scmod/data/units.dat" => dat::tests::sample("units", 263),
                _ => panic!("unexpected asset {key}"),
            }))
            .is_err()
        );
    }
    let mut ordinary = Script::load(
        br#"{"api":1,"source":"return function(_,g) if g.dat==nil then g.deaths(1,261) end end"}"#,
    )
    .unwrap();
    assert!(ordinary.step(1, |_| 0).is_err());
}

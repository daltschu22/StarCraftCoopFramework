use super::*;
use std::path::Path;

const LIMITS: Limits = Limits {
    width: 2048,
    height: 1024,
    units: 275,
    upgrades: 77,
    techs: 45,
};
const MENU: &[u8] = b"\xef\xbb\xbf# Header\r\n[control:-801]\r\nname = Select units\r\n\
    [control:-800 choice:2]\nname = Reinforce\nspawn 262 2047 1023 12 # Center\n\
    deaths 1 12 = 4294967295\nunit_availability 0 [2, 12] = 0\n\
    upgrade_availability 66 [1] = 1,2\ntech_availability 9 [1] = 0,1\n\
    [control:-800 choice:7]\nname = Scout\nspawn 0 0 0 1\n";
const BASE: &[u8] = b"[players:12, 1] # one-based\nupgrade76 = 2, 4\ntech3 = 1,1\n";

#[test]
fn plan_preserves_ids_and_order_without_touching_other_choices() {
    let m = parse(Some(MENU), Some(BASE)).unwrap();
    assert_eq!(m.controls().len(), 3);
    assert_eq!(m.controls()[0].choice, None);
    assert_eq!(m.controls()[1].id, -800);
    assert_eq!(m.controls()[1].name, "Reinforce");
    let plan = m.plan(&[(-800, 2)], LIMITS).unwrap();
    assert_eq!(
        plan.actions(),
        [
            Action::Upgrade {
                player: 11,
                upgrade: 76,
                level: 2,
                max: 4
            },
            Action::Upgrade {
                player: 0,
                upgrade: 76,
                level: 2,
                max: 4
            },
            Action::Tech {
                player: 11,
                tech: 3,
                researched: true,
                available: true
            },
            Action::Tech {
                player: 0,
                tech: 3,
                researched: true,
                available: true
            },
            Action::Spawn {
                player: 11,
                unit: 262,
                x: 2047,
                y: 1023
            },
            Action::Deaths {
                player: 11,
                unit: 1,
                count: u32::MAX
            },
            Action::Unit {
                player: 1,
                unit: 0,
                available: false
            },
            Action::Unit {
                player: 11,
                unit: 0,
                available: false
            },
            Action::Upgrade {
                player: 0,
                upgrade: 66,
                level: 1,
                max: 2
            },
            Action::Tech {
                player: 0,
                tech: 9,
                researched: false,
                available: true
            },
        ]
    );
    let other = m.plan(&[(-800, 7)], LIMITS).unwrap();
    assert_eq!(other.actions().len(), 5);
    assert_ne!(plan.agreement_bytes(), other.agreement_bytes());
    assert_eq!(m.plan(&[(-800, 2)], LIMITS).unwrap(), plan);
    assert!(
        parse(None, None)
            .unwrap()
            .plan(&[], LIMITS)
            .unwrap()
            .actions()
            .is_empty()
    );
}

#[test]
fn exact_selection_required_for_each_menu() {
    let m = parse(Some(MENU), None).unwrap();
    for bad in [
        &[][..],
        &[(-800, 0)],
        &[(-800, 3)],
        &[(-800, 2), (-801, 1)],
        &[(-800, 7), (-800, 7)],
        &[(-800, 7), (-800, 2)],
        &[(-800, 2), (1, 1)],
    ] {
        assert!(m.plan(bad, LIMITS).is_err(), "{bad:?}");
    }
}

#[test]
fn agreement_is_versioned_little_endian_and_independent_of_ui_order() {
    let text = b"[control:8 choice:1]\nname=A\nspawn 261 512 257 2\n\
                 [control:8 choice:2]\nname=B\nspawn 261 512 257 2\n\
                 [control:-1 choice:1]\nname=C\ndeaths 42 3=256";
    let m = parse(Some(text), None).unwrap();
    let bytes = m
        .plan(&[(8, 1), (-1, 1)], LIMITS)
        .unwrap()
        .agreement_bytes();
    assert_eq!(
        bytes,
        m.plan(&[(-1, 1), (8, 1)], LIMITS)
            .unwrap()
            .agreement_bytes()
    );
    assert_ne!(
        bytes,
        m.plan(&[(8, 2), (-1, 1)], LIMITS)
            .unwrap()
            .agreement_bytes()
    );
    assert_eq!(&bytes[..5], b"SCMI\x01");
    assert_eq!(
        &bytes[5..],
        &[
            0, 8, 0, 0, 0, 4, 0, 0, 19, 1, 77, 0, 45, 0, 2, 0, 255, 255, 255, 255, 1, 0, 8, 0, 0,
            0, 1, 0, 2, 0, 0, 0, 1, 1, 5, 1, 0, 2, 1, 1, 2, 2, 42, 0, 0, 1, 0, 0,
        ]
    );
}

#[test]
fn reject_ambiguous_or_malformed_inputs_including_unselected_effects() {
    for body in [
        "",
        "name = no section",
        "[control:1]",
        "[control:1 choice:0]\nname=x",
        "[control:1 choice:1]\nname=one\nname=two",
        "[control:1]\nname=x\nspawn 0 0 0 1",
        "[control:1]\nname=x\n[control:1 choice:1]\nname=y",
        "[control:1 choice:1]\nname=x\n[control:1 choice:1]\nname=y",
    ] {
        assert!(parse(Some(body.as_bytes()), None).is_err(), "{body}");
    }
    for bad in [
        "spawn 1 2 3",
        "spawn 1 2 3 1 extra",
        "spawn 1 2 3 0",
        "spawn 228 2 3 1",
        "spawn 260 2 3 1",
        "spawn 1 -1 2 1",
        "spawn 1 2 3 13",
        "spawn 65536 2 3 4",
        "deaths 232 1=1",
        "deaths 0 1=-1",
        "deaths 0 12=4294967296",
        "unit_availability 0 [1,1]=0",
        "unit_availability 1 [1]=2",
        "tech_availability 9 [1]=1,0",
        "tech_availability 9 [1]=1,2",
        "upgrade_availability 3 [12]=0,256",
        "set_memory 0=1",
        "unknown 4 [1]=1,1",
        "name=other",
    ] {
        let input =
            format!("[control:1 choice:1]\nname=ok\n[control:1 choice:2]\nname=test\n{bad}");
        let err = parse(Some(input.as_bytes()), None).unwrap_err();
        assert!(err.contains("briefing.ini:5:"), "{bad} -> {err}");
    }
    for bad in [
        "",
        "[players:1]",
        "[players:1,1]\ntech1=1,1",
        "[players:0]\ntech1=1,1",
        "[players:1]\nupgrade61=1,1",
        "[players:1]\ntech44=1,1",
        "[players:2]\nupgrade3=3,2",
        "[players:2]\ntech3=1,1,1",
        "upgrade3=0,0",
        "[players:1]\ntech1=+1,1",
        "[players:1]\ntech1=0,0\0ignored",
        "[players:1]\nunknown3=1,1",
    ] {
        assert!(parse(None, Some(bad.as_bytes())).is_err(), "{bad}");
    }
    assert!(parse(Some(&[0xff]), None).is_err());
}

#[test]
fn only_selected_actions_must_fit_the_bound_map_and_loaded_tables() {
    let m = parse(Some(MENU), None).unwrap();
    for limits in [
        Limits {
            width: 1024,
            ..LIMITS
        },
        Limits {
            height: 512,
            ..LIMITS
        },
        Limits {
            units: 262,
            ..LIMITS
        },
        Limits {
            upgrades: 66,
            ..LIMITS
        },
        Limits { techs: 9, ..LIMITS },
    ] {
        assert!(m.plan(&[(-800, 2)], limits).is_err());
        assert!(m.plan(&[(-800, 7)], limits).is_ok());
    }
    let invalid = parse(None, Some(b"[players:2]\nupgrade77=0,0")).unwrap();
    assert!(
        invalid
            .plan(&[], LIMITS)
            .unwrap_err()
            .contains("availability.ini:2")
    );
    for dims in [0, 1, 2049, 513 * 32] {
        assert!(
            m.plan(
                &[(-800, 7)],
                Limits {
                    width: dims,
                    ..LIMITS
                }
            )
            .is_err()
        );
    }
}

#[test]
fn bound_expansion_and_reject_repeated_assignments() {
    assert!(parse(Some(&vec![b' '; MAX_BYTES + 1]), None).is_err());
    let too_many = format!(
        "[players:1,2,3,4,5,6,7,8,9,10,11,12]\n{}",
        "tech0=0,0\n".repeat(342)
    );
    assert!(
        parse(None, Some(too_many.as_bytes()))
            .unwrap_err()
            .contains("too many")
    );
    let duplicate = parse(Some(MENU), Some(b"[players:1]\ntech9=1,1")).unwrap();
    assert!(duplicate.plan(&[(-800, 2)], LIMITS).is_err());
    assert!(duplicate.plan(&[(-800, 7)], LIMITS).is_ok());
}

#[test]
fn boundary_ids_and_base_player_assignments() {
    let availability = b"[players:1,12]\nunit261=1\nupgrade62=0,1\ntech45=1,1";
    let plan = parse(None, Some(availability))
        .unwrap()
        .plan(
            &[],
            Limits {
                techs: 46,
                ..LIMITS
            },
        )
        .unwrap();
    assert_eq!(plan.actions().len(), 6);
    assert_eq!(
        plan.actions()[1],
        Action::Unit {
            player: 11,
            unit: 261,
            available: true
        }
    );
    assert_eq!(
        plan.actions()[5],
        Action::Tech {
            player: 11,
            tech: 45,
            researched: true,
            available: true
        }
    );
    let bad = b"[players:1,12]\nunit261=1\n[players:12]\nunit261=0";
    assert!(parse(None, Some(bad)).unwrap().plan(&[], LIMITS).is_err());
}

#[test]
fn malformed_byte_sequences_do_not_panic() {
    for source in [MENU, BASE] {
        let mut bytes = source.to_vec();
        for index in 0..bytes.len() {
            let original = bytes[index];
            for replacement in [0, b'=', b'#', b'[', b']', b'\n', b'\r', b'9', 0xff] {
                bytes[index] = replacement;
                for (b, a) in [(Some(&bytes[..]), None), (None, Some(&bytes[..]))] {
                    if let Ok(m) = parse(b, a) {
                        let _ = m.plan(&[], LIMITS);
                    }
                }
            }
            bytes[index] = original;
        }
    }
}

// Opt in with SCMOD_MISSION_CAMPAIGN pointing at the 28 original loose
// campaign directories. The adjacent arr tables provide the real bounds.
fn dimensions(chk: &[u8]) -> (u32, u32) {
    let mut rest = chk;
    while !rest.is_empty() {
        let size = u32::from_le_bytes(rest[4..8].try_into().unwrap()) as usize;
        let (section, next) = rest[8..].split_at(size);
        if &rest[..4] == b"DIM " {
            assert_eq!(size, 4);
            return (
                u32::from(u16::from_le_bytes([section[0], section[1]])) * 32,
                u32::from(u16::from_le_bytes([section[2], section[3]])) * 32,
            );
        }
        rest = next;
    }
    panic!("missing map dimensions");
}

fn dat_rows(path: &Path, file: &str) -> u16 {
    let data = std::fs::read(path.join(file)).unwrap();
    assert_eq!(&data[0..4], b"Dat+");
    u32::from_le_bytes(data[8..12].try_into().unwrap())
        .try_into()
        .unwrap()
}

fn optional(path: &Path, file: &str) -> Option<Vec<u8>> {
    match std::fs::read(path.join(file)) {
        Ok(data) => Some(data),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => panic!("{path:?}/{file}: {e}"),
    }
}

#[test]
fn campaign_when_configured() {
    let Some(root) = std::env::var_os("SCMOD_MISSION_CAMPAIGN") else {
        eprintln!("Set SCMOD_MISSION_CAMPAIGN to include the private campaign checks");
        return;
    };
    let root = Path::new(&root);
    let arr = root.parent().unwrap().join("arr");
    let units = dat_rows(&arr, "units.dat");
    let upgrades = dat_rows(&arr, "upgrades.dat");
    let techs = dat_rows(&arr, "techdata.dat");
    assert_eq!((units, upgrades, techs), (276, 77, 45));
    let mut files = [0; 3];
    let mut plans = 0;
    let mut failed = 0;
    let mut base = [0; 5];
    let mut effects = [0; 5];
    let mut choices = 0;
    let mut cases = Vec::new();
    for episode in ["EXPProtoss", "EXPTerran", "EXPZerg"] {
        for mission in std::fs::read_dir(root.join(episode)).unwrap() {
            let path = mission.unwrap().path();
            if path.is_dir() {
                cases.push(path);
            }
        }
    }
    cases.sort();
    for case in &cases {
        let path = case.join("staredit");
        let (width, height) = dimensions(&std::fs::read(path.join("scenario.chk")).unwrap());
        let limits = Limits {
            width,
            height,
            units,
            upgrades,
            techs,
        };
        let b = optional(&path, "briefing.ini");
        let a = optional(&path, "availability.ini");
        files[0] += 1;
        files[1] += usize::from(b.is_some());
        files[2] += usize::from(a.is_some());
        let m = parse(b.as_deref(), a.as_deref()).unwrap_or_else(|e| panic!("{case:?}: {e}"));
        for step in &m.base {
            base[step.action.record().0 as usize - 1] += 1;
        }
        let mut options = Vec::new();
        for control in m.controls() {
            if let Some(choice) = control.choice {
                choices += 1;
                for step in &control.steps {
                    effects[step.action.record().0 as usize - 1] += 1;
                }
                options.push(vec![(control.id, choice)]);
            }
        }
        if options.is_empty() {
            options.push(Vec::new());
        }
        for option in options {
            let result = m.plan(&option, limits);
            if case.ends_with("zerg08") && option == [(-700, 2)] {
                let error = result.unwrap_err();
                assert!(error.contains("upgrade 78 outside 77 rows"), "{error}");
                eprintln!("zerg08 choice 2 correctly refused: {error}");
                failed += 1;
                continue;
            }
            let plan = result.unwrap_or_else(|e| panic!("{case:?} {option:?}: {e}"));
            plans += 1;
            assert_eq!(
                plan.agreement_bytes(),
                m.plan(&option, limits).unwrap().agreement_bytes()
            );
            if case.ends_with("zerg03") && option == [(-700, 2)] {
                assert!(plan.actions().contains(&Action::Spawn {
                    player: 2,
                    unit: 262,
                    x: 468,
                    y: 3799
                }));
            }
        }
    }
    assert_eq!(files, [28, 10, 23]);
    assert_eq!(base, [0, 0, 0, 132, 7]);
    assert_eq!(effects, [187, 22, 35, 45, 17]);
    assert_eq!((choices, plans, failed), (29, 46, 1));
    eprintln!(
        "28 missions, 10 briefings, 23 availability files, 29 choices, {plans} valid plans, {failed} refused"
    );
}

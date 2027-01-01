use super::*;

fn state() -> StockState<'static> {
    StockState {
        available: &[[0; STOCK]; PLAYERS],
        all: &[[1; PLAYERS]; STOCK],
        completed: &[[2; PLAYERS]; STOCK],
        kills: &[[3; PLAYERS]; STOCK],
        deaths: &[[4; PLAYERS]; STOCK],
        strength: &[[0; STOCK]; 2],
        ai_limits: &[[0; STOCK]; AI_PLAYERS],
        trigger_all: &[[5; PLAYERS]; STOCK],
        trigger_completed: &[[6; PLAYERS]; STOCK],
    }
}

const FIGHTER: NewUnit = NewUnit {
    id: FIRST_NEW,
    template: 0,
    hit_points_256: 120 * 256,
    armor: 3,
};

// Synthetic only. Use independent classic file offsets rather than the decoder.
fn fixture() -> Vec<u8> {
    let mut data: Vec<_> = (0..19_876).map(|i| ((i * 17 + 31) % 256) as u8).collect();
    data[0] = 4;
    data[228..230].copy_from_slice(&228u16.to_le_bytes());
    data[684..686].copy_from_slice(&228u16.to_le_bytes());
    data[3156..3160].copy_from_slice(&(40u32 * 256).to_le_bytes());
    data[7032..7036].copy_from_slice(&0x10000u32.to_le_bytes());
    data[8856] = 0;
    for (i, order) in [1, 2, 3, 10, 14].into_iter().enumerate() {
        data[4752 + i * 228] = order;
    }
    data[5892] = 4;
    data[6348] = 130;
    data
}

#[test]
fn full_classic_round_trip_and_sparse_fields() {
    let src = fixture();
    let t = expand(&src, state(), &[FIGHTER]).unwrap();
    assert_eq!(t.stock_bytes(), src);
    assert_eq!(t.rows(), 262);
    for field in 0..54 {
        if field != 8 && field != 27 {
            assert_eq!(t.value(261, field), t.value(0, field), "field {field}");
        }
    }
    for (field, offset, width, id) in [
        (3, 1140, 2, 106),
        (3, 1330, 2, 201),
        (29, 9522, 2, 105),
        (32, 10436, 2, 0),
        (35, 11282, 2, 105),
        (37, 12196, 4, 106),
        (37, 12576, 4, 201),
        (38, 12580, 8, 0),
        (53, 19874, 2, 227),
    ] {
        let mut bytes = [0; 8];
        bytes[..width].copy_from_slice(&src[offset..offset + width]);
        assert_eq!(t.value(id, field), Some(u64::from_le_bytes(bytes)));
    }
    for field in [3, 37] {
        assert_eq!(t.value(0, field), Some(0));
        assert_eq!(t.value(202, field), Some(0));
    }
    assert_eq!(t.value(106, 29), Some(0));
}

#[test]
fn ids_are_distinct_and_keep_commands_weapons_and_geometry() {
    let src = fixture();
    let second = NewUnit {
        id: 262,
        hit_points_256: 90 * 256,
        armor: 5,
        ..FIGHTER
    };
    let t = expand(&src, state(), &[FIGHTER, second]).unwrap();
    for (id, hp, armor) in [(0, 40, 0), (261, 120, 3), (262, 90, 5)] {
        assert_eq!(t.value(id, 8), Some(hp * 256));
        assert_eq!(t.value(id, 27), Some(armor));
        assert_eq!(t.value(id, 15), Some(10));
        assert_eq!(t.value(id, 17), Some(4));
        assert_eq!(t.value(id, 19), Some(130));
        assert_eq!(t.value(id, 38), t.value(0, 38));
    }
    assert_ne!(t.value(261, 8), t.value(261u16 & 255, 8));
    for id in 228..=260 {
        assert_eq!(t.value(id, 0), None);
        assert!(expand(&src, state(), &[NewUnit { id, ..FIGHTER }]).is_err());
    }
    assert_eq!(t.value(263, 0), None);
    assert_eq!(t.value(u16::MAX, 0), None);
    assert_eq!(t.value(0, 54), None);
}

#[test]
fn stock_side_tables_transpose_and_new_rows_start_empty() {
    let mut available = [[0; STOCK]; PLAYERS];
    available[11][227] = 1;
    let mut strength = [[0; STOCK]; 2];
    strength[1][227] = 777;
    let mut ai_limits = [[0; STOCK]; AI_PLAYERS];
    ai_limits[7][227] = 9;
    let input = StockState {
        available: &available,
        strength: &strength,
        ai_limits: &ai_limits,
        ..state()
    };
    let mut side = expand(&fixture(), input, &[FIGHTER]).unwrap().side;
    assert_eq!(side.available[227][11], 1);
    assert_eq!(side.strength[227], [0, 777]);
    assert_eq!(side.ai_limits[227][7], 9);
    assert_eq!(side.ai_limits[227][8..], [0; 4]);
    let tables = [
        &side.all,
        &side.completed,
        &side.kills,
        &side.deaths,
        &side.trigger_all,
        &side.trigger_completed,
    ];
    for (i, table) in tables.into_iter().enumerate() {
        assert_eq!(table[227][11], i as u32 + 1);
        assert!(table[STOCK..].iter().all(|v| *v == [0; PLAYERS]));
    }
    assert_eq!(side.strength[261], [0; 2]);
    assert_eq!(side.ai_limits[261], [0; PLAYERS]);
    assert_eq!(side.available[261], [0; PLAYERS]);
    side.all[261][1] = 42;
    assert_eq!(side.all[0][1], 1);
    assert_eq!(side.all[261][0], 0);
    assert_eq!(side.completed[261][1], 0);
}

#[test]
fn rejects_invalid_ids_stats_and_unsupported_templates() {
    let src = fixture();
    for unit in [
        NewUnit { id: 262, ..FIGHTER },
        NewUnit {
            id: u16::MAX,
            ..FIGHTER
        },
        NewUnit {
            template: 106,
            ..FIGHTER
        },
        NewUnit {
            hit_points_256: 0,
            ..FIGHTER
        },
        NewUnit {
            hit_points_256: 1 << 31,
            ..FIGHTER
        },
    ] {
        assert!(expand(&src, state(), &[unit]).is_err());
    }
    assert!(expand(&src[..19875], state(), &[FIGHTER]).is_err());
    assert!(expand(&src, state(), &[FIGHTER, FIGHTER]).is_err());
    assert!(expand(&src, state(), &[]).is_err());
    for (index, value) in [
        (0, 209),
        (228, 3),
        (5436, 189),
        (5892, 130),
        (6348, 131),
        (7032, 1),
    ] {
        let mut bad = src.clone();
        bad[index] = value;
        assert!(expand(&bad, state(), &[FIGHTER]).is_err());
    }
}

// The exact path used after a validated read of mission columns.
#[test]
fn two_private_rows_verify_on_stock_data_and_reject_bad_sources() {
    let mut src = fixture();
    let empty = |_, _| (false, 0, 0, 0, 0);
    assert_eq!(verify_copy(&src, empty), Ok(()));
    assert!(verify_copy(&src[..19875], empty).is_err());
    src[5436] = 189;
    assert_eq!(verify_copy(&src, empty), Err("Missing stock order"));
}

#[test]
fn private_rows_preserve_every_live_side_slot_and_detect_late_drift() {
    let mut visits = [[0; PLAYERS]; STOCK];
    let src = fixture();
    let read = |p: u8, id: u16| {
        visits[usize::from(id)][usize::from(p)] += 1;
        let k = 1 + u32::from(id) * 12 + u32::from(p);
        (k % 3 == 1, k, k + 8, k * 2, u32::MAX - k)
    };
    assert_eq!(verify_copy(&src, read), Ok(()));
    assert_eq!(visits, [[2; PLAYERS]; STOCK]);
    for field in 0..5 {
        let mut end = 0;
        let result = verify_copy(&src, |p, id| {
            if (p, id) == (11, 227) {
                end += 1;
            }
            let mut x = [0; 5];
            if end == 2 {
                x[field] = 1;
            }
            (x[0] != 0, x[1], x[2], x[3], x[4])
        });
        assert_eq!(result, Err("stock-side-changed"));
    }
}

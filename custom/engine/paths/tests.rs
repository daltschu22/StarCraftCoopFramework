use super::*;

const MARINE: Footprint = Footprint {
    left: 8,
    top: 9,
    right: 8,
    bottom: 10,
};

#[test]
#[ignore = "manual release-build timing"]
fn benchmark() {
    use std::hint::black_box;
    use std::time::Instant;
    let mut map = vec![true; 2048 * 2048];
    for (name, from, goal, wall, passes) in [
        ("direct", (128, 128), (16133, 16157), 0, 500),
        ("local detour", (7800, 7800), (8601, 7800), 1000, 100),
        ("long detour", (128, 128), (16133, 16157), 1040, 100),
        ("impassable", (7800, 7800), (8601, 7800), 2048, 50),
    ] {
        for row in 0..wall {
            map[row * 2048 + 1024] = false;
        }
        for count in [1, 12] {
            let start = Instant::now();
            let mut calls = 0;
            let mut points = 0;
            let mut cost = 0;
            let mut accepted = 0;
            for _ in 0..passes {
                let field = black_box(&map);
                let mut budget = BATCH_BUDGET;
                points = 0;
                accepted = 0;
                for _ in 0..count {
                    let result = route_limited(
                        16384,
                        16384,
                        MARINE,
                        black_box(from),
                        black_box(goal),
                        &mut budget,
                        |x, y| {
                            calls += 1;
                            field[(y as usize / 8) * 2048 + (x as usize / 8)]
                        },
                    );
                    if let Some(path) = black_box(result) {
                        accepted += 1;
                        points += path.len();
                    }
                }
                cost = BATCH_BUDGET - budget;
            }
            println!(
                "{name} × {count}: {:?} per batch, {} probes, {accepted} accepted, {points} waypoints {cost} charged",
                start.elapsed() / passes,
                calls / passes
            );
        }
    }
}

fn checked(
    side: u32,
    body: Footprint,
    from: Point,
    to: Point,
    open: impl Copy + Fn(i16, i16) -> bool,
) -> Vec<Point> {
    let path = route(side, side, body, from, to, open).expect("expected a route");
    assert_eq!(path.last(), Some(&to));
    assert!(path.len() <= MAX_POINTS);
    let mut prev = from;
    for &point in &path {
        assert_ne!(prev, point);
        assert!(clear_segment(side, side, body, prev, point, open));
        prev = point;
    }
    path
}

#[test]
fn exact_pixels_and_large_map() {
    let from = (8, 9);
    let to = (16_375, 16_373);
    let direct = checked(16384, MARINE, from, to, |x, y| {
        assert!(x >= 4 && x <= 16380 && x % 8 == 4);
        assert!(y >= 4 && y <= 16380 && y % 8 == 4);
        true
    });
    assert_eq!(direct, [to]);
    assert_eq!(
        route(16384, 16384, MARINE, to, to, |_, _| true),
        Some(vec![to])
    );
    let max = Footprint {
        left: 32,
        top: 32,
        right: 31,
        bottom: 31,
    };
    assert!(clear_segment(
        16384,
        16384,
        max,
        (32, 16352),
        (16352, 32),
        |_, _| true
    ));
    let detour = checked(16384, MARINE, (128, 128), (16133, 16157), |x, y| {
        x != 8196 || y >= 8320
    });
    assert!(detour.len() >= 2 && detour.len() <= 6);
}

#[test]
fn bounds_and_occupied_endpoints_fall_back() {
    let huge = Footprint {
        bottom: u16::MAX,
        ..MARINE
    };
    let fail = |_: i16, _: i16| panic!("invalid grid or origin was probed");
    for (width, height, size, start) in [
        (0, 64, MARINE, (16, 16)),
        (64, 513 * 32, MARINE, (16, 16)),
        (63, 64, MARINE, (16, 16)),
        (64, 64, huge, (16, 16)),
        (64, 64, MARINE, (-1, 32)),
        (64, 64, MARINE, (7, 9)),
        (64, 64, MARINE, (8, 8)),
        (64, 64, MARINE, (8, 54)),
        (64, 64, MARINE, (56, 9)),
    ] {
        assert!(route(width, height, size, start, (32, 32), fail).is_none());
    }
    assert!(clear_segment(64, 64, MARINE, (8, 9), (55, 53), |_, _| true));
    // Only the bottom-right pixel of the requested footprint touches a blocker.
    assert!(route(64, 64, MARINE, (8, 9), (40, 38), |x, y| (x, y) != (52, 52)).is_none());
    assert!(route(64, 64, MARINE, (16, 16), (40, 38), |_, _| false).is_none());
    assert!(route(64, 64, MARINE, (16, 16), (i16::MAX, i16::MIN), |_, _| true).is_none());
}

#[test]
fn cannot_cut_a_diagonal_corner() {
    let body = Footprint::default();
    let open = |x, y| x == y;
    assert!(!clear_segment(16, 16, body, (4, 4), (12, 12), open));
    assert!(route(16, 16, body, (4, 4), (12, 12), open).is_none());
    // Blocking only one shoulder still requires a detour.
    assert_eq!(
        checked(16, body, (4, 4), (12, 12), |x, y| (x, y) != (12, 4)),
        [(4, 12), (12, 12)]
    );
}

#[test]
fn coarse_steps_check_thin_walls_and_fine_steps_fit_an_exact_gate() {
    let body = Footprint {
        left: 3,
        right: 4,
        top: 3,
        bottom: 4,
    };
    // Reaching this 8px gate from an unaligned origin requires the fine grid.
    let gate = |x, y| x != 364 || y == 108;
    let (from, to) = ((29, 43), (704, 36));
    let route_ok = checked(768, body, from, to, gate);
    assert!(route_ok.len() > 1);
    let larger = Footprint { bottom: 5, ..body };
    assert!(route(768, 768, larger, from, to, gate).is_none());
    assert!(route(768, 768, body, from, to, |x, _| x != 364).is_none());
}

#[test]
fn recheck_shortcuts_and_new_blockers() {
    let body = Footprint::default();
    let start = (4, 4);
    let remaining = [(4, 36), (68, 36), (68, 4)];
    assert_eq!(
        next_visible(80, 80, body, start, &remaining, |_, _| true),
        Some(2)
    );
    assert_eq!(
        next_visible(80, 80, body, start, &remaining, |x, y| x != 36 || y >= 12),
        Some(1)
    );
    assert_eq!(
        next_visible(80, 80, body, start, &remaining, |x, y| x != 36 || y >= 36),
        Some(0)
    );
    assert_eq!(
        next_visible(80, 80, body, start, &remaining, |_, _| false),
        None
    );
    assert_eq!(next_visible(80, 80, body, start, &[], |_, _| true), None);
    assert_eq!(
        next_visible(80, 80, body, start, &[start; MAX_POINTS + 1], |_, _| true),
        None
    );
}

#[test]
fn repeatable_symmetric_detour_and_shared_budget() {
    let mut expected = None;
    for _ in 0..8 {
        let mut budget = BATCH_BUDGET;
        let mut calls = 0;
        let path = route_limited(
            256,
            256,
            MARINE,
            (32, 128),
            (224, 128),
            &mut budget,
            |x, y| {
                calls += 1;
                x != 132 || !(80..176).contains(&y)
            },
        )
        .unwrap();
        assert!(path.len() >= 2 && path.len() <= 4);
        assert!(calls < BATCH_BUDGET - budget);
        let result = (path, calls, budget);
        assert_eq!(&result, expected.get_or_insert(result.clone()));
    }
    let mut budget = BATCH_BUDGET;
    let mut probes = 0;
    for _ in 0..12 {
        assert!(
            route_limited(
                16384,
                16384,
                MARINE,
                (7800, 7800),
                (8601, 7800),
                &mut budget,
                |x, _| {
                    probes += 1;
                    x != 8196
                }
            )
            .is_none()
        );
    }
    assert_eq!(budget, 0);
    assert!(probes < BATCH_BUDGET);
    assert!(
        route_limited(
            64,
            64,
            MARINE,
            (16, 16),
            (48, 48),
            &mut budget,
            |_, _| panic!("spent budget was reused")
        )
        .is_none()
    );
    let mut tiny = 1;
    assert!(route_limited(64, 64, MARINE, (16, 16), (48, 48), &mut tiny, |_, _| true).is_none());
    assert_eq!(tiny, 0);
}

// Independent reference rasterizer for small swept rectangles. All tile-crossing
// events occur at multiples of 1/dx or 1/dy. Twice their product also samples
// the interior of every intervening interval, including subpixel slivers.
fn reference(a: Point, b: Point, body: Footprint) -> u16 {
    let dx = (b.0 - a.0) as i32;
    let dy = (b.1 - a.1) as i32;
    let steps = 2 * dx.abs().max(1) * dy.abs().max(1);
    let mut tiles = 0;
    for t in 0..=steps {
        let x = a.0 as i32 * steps + t * dx;
        let y = a.1 as i32 * steps + t * dy;
        let left = x - i32::from(body.left) * steps;
        let right = x + (i32::from(body.right) + 1) * steps;
        let top = y - i32::from(body.top) * steps;
        let bottom = y + (i32::from(body.bottom) + 1) * steps;
        for row in 0..4 {
            for col in 0..4 {
                if left < (col + 1) * 8 * steps
                    && right > col * 8 * steps
                    && top < (row + 1) * 8 * steps
                    && bottom > row * 8 * steps
                {
                    tiles |= 1 << (4 * row + col);
                }
            }
        }
    }
    tiles
}

#[test]
fn swept_tiles_match_fractional_reference_in_both_directions() {
    let mut seed = 120312u32;
    let mut sample = |n: u32| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        ((seed >> 8) % n) as u16
    };
    for _ in 0..500 {
        let body = Footprint {
            left: sample(6),
            top: sample(6),
            right: sample(6),
            bottom: sample(6),
        };
        let mut point = || {
            (
                (body.left + sample(u32::from(32 - body.left - body.right))) as i16,
                (body.top + sample(u32::from(32 - body.top - body.bottom))) as i16,
            )
        };
        let (a, b) = (point(), point());
        let expected = reference(a, b, body);
        for (from, to) in [(a, b), (b, a)] {
            let mut mask = 0u16;
            assert!(clear_segment(32, 32, body, from, to, |x, y| {
                mask |= 1 << (4 * (y / 8) + x / 8);
                true
            }));
            assert_eq!(mask, expected, "{body:?}: {from:?} -> {to:?}");
        }
    }
}

#[test]
fn full_selection_shares_one_allowance() {
    for (from, to, wall, expected) in [
        ((128, 128), (16133, 16157), 0, 1),
        ((7800, 7800), (8601, 7800), 1000, 3),
    ] {
        let mut budget = BATCH_BUDGET;
        for _ in 0..12 {
            let before = budget;
            let points = route_limited(16384, 16384, MARINE, from, to, &mut budget, |x, y| {
                x != 8196 || y / 8 >= wall
            })
            .expect("full batch should fit");
            assert_eq!(points.len(), expected);
            assert_eq!(points.last(), Some(&to));
            assert!(budget < before);
        }
    }
}

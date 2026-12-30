use scmod_script::{Battlefield, Context, Counter, Inputs, Order, Script, UnitState, Units};
use std::time::Instant;

fn load(body: &str) -> Script {
    let doc = serde_json::json!({
        "api":1, "requires":["orders","appearance","soft-edits","helpers","selection","world"],
        "source":format!("return function(f,g,ui) {body} end")
    });
    let mut s = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
    s.context(
        Context {
            width: 2048,
            height: 2048,
            ..Default::default()
        },
        None,
    )
    .unwrap();
    s
}
fn units(span: i16) -> Units {
    (1..=100)
        .map(|i| {
            (
                i,
                UnitState {
                    kind: 0,
                    slot: if i <= 50 { 1 } else { 6 },
                    hp: 40,
                    max_hp: 40,
                    hp256: 40 * 256,
                    x: 64 + ((i - 1) % 10) as i16 * span,
                    y: 64 + ((i - 1) / 10) as i16 * span,
                    ..Default::default()
                },
            )
        })
        .collect()
}
#[test]
fn stage_disjoint_orders_endings_creation_and_appearance_from_a_valid_snapshot() {
    let mut units = units(128);
    units.get_mut(&10).unwrap().disabled = true;
    units.get_mut(&11).unwrap().invincible = true;
    units.get_mut(&12).unwrap().building = true;
    let mut map = Battlefield {
        fits: &|_, x, _| x > 12,
        walkable: &|x, _| x != 200,
        removable: &|id| id != 6,
        ..Default::default()
    };
    map.selected[0] = vec![1, 3];
    let mut vm = load(
        r#"
        if not g.walkable(2,4) or g.walkable(200,4) or g.map().width~=2048 then bad() end
        if not g.allied(1,1) or g.allied(1,2) or #g.selected(1)~=2 or g.selected(1)[2]~=3 then bad() end
        if g.order(10,"move",10,10) or g.order(11,"stop") or g.order(12,"patrol",8,8)
            or g.order(99,"attack",99) or g.move_to(11,52,52) or g.move_to(7,10,7)
            or g.remove(6) or g.kill(101) or g.create(1,4,22,22) then bad() end
        if not g.order(1,"hold") or not g.order(2,"attack_move",5)
            or not g.order(3,"move",256,288) or not g.order(4,"attack",51)
            or not g.order(5,"patrol",400,400) or not g.order(6,"stop") then bad() end
        g.order(7,"attack",56)
        g.move_to(56,65,65)
        g.set_energy(56,73)
        if not g.remove(56) or g.unit(56) or g.order(56,"stop") or g.set_energy(56,0) then bad() end
        if not g.kill(52,4) or g.kill(4) or g.kill(52,5) or g.remove(4) or g.kill(3,52) then bad() end
        if not g.move_to(8,2032,65) or not g.create(1,0,450,450) then bad() end
        g.set_facing(8,255)
        g.set_lift(8,127)
        g.set_layer(8,31)
        g.set_energy(8,255)
        local a=g.unit(8)
        if a.facing~=255 or a.lift~=127 or a.layer~=31 or a.energy~=255 then bad() end
    "#,
    );
    let batch = vm.step_on_map(1, |_| 0, Inputs::new(&units), &map).unwrap();
    assert_eq!(
        batch.orders.values().map(|v| v.order).collect::<Vec<_>>(),
        [
            Order::Hold,
            Order::AttackMove,
            Order::Move,
            Order::Attack(51),
            Order::Patrol,
            Order::Stop
        ]
    );
    assert_eq!(batch.orders[&2].x, units[&5].x);
    assert_eq!(batch.spawns.len(), 1);
    assert_eq!(batch.moves.len(), 1);
    assert_eq!(batch.endings.len(), 2);
    assert_eq!(batch.unit_writes.len(), 1);
    assert_eq!(units[&8].lift, 0);
}

#[test]
fn reject_malformed_requests_and_cap_every_queue() {
    let units = units(48);
    for code in [
        "g.walkable(-1,1)",
        "g.walkable(1,2048)",
        "g.selected(9)",
        "g.allied(1,0)",
        "g.order(1,'run')",
        "g.order(1,'stop',2)",
        "g.order(1,'attack',0)",
        "g.order(1,'attack',5,5)",
        "g.set_lift(1,128)",
        "g.set_layer(1,32)",
        "g.set_facing(1,256)",
        "g.set_energy(1,256)",
        "g.move_to(1,2048,1)",
        "g.create(1,228,5,5)",
        "g.remove(2,3)",
        "for i=1,65 do g.order(i,'move',5,6) end",
        "for i=1,65 do g.move_to(i,128,128) end",
        "for i=1,65 do g.set_lift(i,4) end",
        "for i=1,9 do g.create(1,1,128,128) end",
        "for i=1,17 do g.kill(i) end",
        "for i=1,17 do g.remove(i) end",
    ] {
        let mut s = load(code);
        assert!(s.step_with_units(0, |_| 0, &units).is_err(), "{code}");
    }
}

#[test]
fn bounded_nearby_search_and_markers_fit_the_default_budget_for_a_hundred_units() {
    // One sorted snapshot and four rolled comparisons per unit. Avoid a
    // quadratic scan if every unit is inside a single small region.
    let body = r#"
        local ids, rows = g.units(), {}
        for i=1,#ids do rows[i]=g.unit(ids[i]) end
        local count=0
        for i=1,#ids do
            local a=rows[i]
            for j=0,3 do
                local b=rows[1+(i+f*4+j)%#ids]
                if distance(a.x,a.y,b.x,b.y)<=96 then count=count+1 end
            end
            ui.world.circle(a.x,a.y,6,5,1,0xffd988ff)
        end
        g.set_minerals(1,count)
    "#;
    for span in [180, 3] {
        let units = units(span);
        let mut a = load(body);
        let mut b = load(body);
        let start = Instant::now();
        for frame in 0..120 {
            let left = a.step_with_units(frame, |_| 0, &units).unwrap();
            let right = b.step_with_units(frame, |_| 0, &units).unwrap();
            assert_eq!(left, right);
            assert_eq!(left.overlay.len(), 100);
            if span == 3 {
                assert_eq!(left.writes[&Counter::Minerals(1)], 400)
            } else {
                assert!(left.writes[&Counter::Minerals(1)] <= 100)
            }
        }
        eprintln!(
            "spacing={span} mean elapsed per tick across two VMs: {:?}",
            start.elapsed() / 240
        );
    }
    let mut all = load(
        "local t=g.units() local n=0 for i=1,#t do for j=1,#t do if t[i]~=t[j] then n=n+1 end end end",
    );
    assert!(all.step_with_units(0, |_| 0, &units(3)).is_err());
}

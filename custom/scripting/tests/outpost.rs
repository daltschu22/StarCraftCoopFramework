//! Drive the shipped Lua with two different map slots. Positions here
//! represent engine observations, independent of the live movement test.
use scmod_script::{
    Action, Context, Counter, Effects, Inputs, Script, UnitState, Units, values::Values,
};
use serde_json::json;

fn courier(slot: u8) -> UnitState {
    UnitState {
        slot,
        kind: 2,
        x: 1024,
        y: 1024,
        hp: 80,
        max_hp: 80,
        ..Default::default()
    }
}

struct Mission {
    vm: Script,
    units: Units,
    frame: u32,
}

impl Mission {
    fn start(resume: Option<Values>) -> Self {
        let mut doc: serde_json::Value =
            serde_json::from_str(include_str!("../examples/outpost.json")).unwrap();
        doc["api"] = json!(1);
        doc["source"] = json!(include_str!("../examples/outpost.lua"));
        let mut vm = Script::load(&serde_json::to_vec(&doc).unwrap()).unwrap();
        vm.context(
            Context {
                humans: vec![3, 7],
                width: 2048,
                height: 2048,
                ..Default::default()
            },
            None,
        )
        .unwrap();
        let resumed = resume.is_some();
        vm.start_snapshot(resume.unwrap_or_default(), resumed)
            .unwrap();
        Self {
            vm,
            units: [(1, courier(3)), (2, courier(7))].into(),
            frame: 0,
        }
    }
    fn tick(&mut self, clicks: &[(u8, u16)]) -> Effects {
        let actions: Vec<_> = clicks
            .iter()
            .map(|&(slot, id)| Action {
                slot,
                id,
                issued: self.frame - 1,
                point: None,
            })
            .collect();
        let inputs = Inputs {
            actions: &actions,
            ..Inputs::new(&self.units)
        };
        let e = self.vm.step_with_inputs(self.frame, |_| 0, inputs).unwrap();
        self.frame += 1;
        e
    }
    fn at(&mut self, id: u32, x: i16, y: i16) {
        let u = self.units.get_mut(&id).unwrap();
        u.x = x;
        u.y = y;
    }
    fn wait(&mut self, n: u32) {
        for _ in 0..n {
            self.tick(&[]);
        }
    }
}

#[test]
fn simultaneous_departures_separate_turn_ins_and_shared_extraction() {
    let mut game = Mission::start(None);
    game.tick(&[]);
    assert!(game.tick(&[(7, 101), (3, 202)]).accepted.is_empty());
    let start = game.tick(&[(3, 101), (7, 202)]);
    assert_eq!(start.accepted.len(), 2);
    assert_eq!(start.orders[&1].x, 256);
    assert_eq!(start.orders[&2].y, 272);
    assert!(start.checkpoint);
    game.at(1, 256, 1024);
    game.at(2, 1024, 272);
    assert!(game.tick(&[(3, 105), (7, 205)]).accepted.is_empty());
    game.at(1, 1024, 1024);
    game.tick(&[]);
    let pay = game.tick(&[(3, 105), (7, 205)]);
    assert_eq!(pay.writes[&Counter::Minerals(3)], 50);
    assert!(!pay.writes.contains_key(&Counter::Minerals(7)));
    assert!(game.tick(&[(3, 105)]).accepted.is_empty());
    assert!(game.tick(&[(3, 101)]).accepted.is_empty());
    // A partial hold must reset on leaving the objective.
    game.at(2, 1024, 1024);
    game.tick(&[(3, 103)]);
    game.at(1, 1632, 704);
    game.at(2, 1024, 272);
    game.wait(24);
    game.at(1, 1776, 1344);
    game.wait(24);
    game.at(1, 1024, 1024);
    game.tick(&[]);
    let pay = game.tick(&[(3, 105)]);
    assert_eq!(pay.writes[&Counter::Minerals(3)], 150);
    assert_eq!(pay.writes[&Counter::Gas(3)], 2);
    game.wait(21);
    assert!(game.tick(&[]).notes.iter().any(|s| s == "P7 cargo ready"));
    game.at(2, 1024, 1024);
    game.tick(&[]);
    assert_eq!(game.tick(&[(7, 205)]).writes[&Counter::Minerals(7)], 75);
    assert!(game.tick(&[(3, 107)]).accepted.is_empty());
    game.tick(&[(7, 201)]);
    game.at(2, 256, 1024);
    game.tick(&[]);
    game.at(2, 1024, 1024);
    game.tick(&[]);
    assert_eq!(game.tick(&[(7, 205)]).writes[&Counter::Minerals(7)], 125);
    game.at(1, 1024, 1744);
    game.wait(96);
    game.at(2, 1024, 1744);
    game.wait(48);
    game.at(1, 1024, 1024);
    game.tick(&[]);
    game.at(1, 1024, 1744);
    game.wait(95);
    let mut bits = [0; 32];
    game.tick(&[]).apply_switches(&mut bits);
    assert_eq!(bits[0], 1);
}

#[test]
fn same_job_is_personal_and_recovery_keeps_each_stage() {
    let mut game = Mission::start(None);
    game.tick(&[]);
    game.tick(&[(3, 103), (7, 203)]);
    game.at(1, 1632, 704);
    game.wait(24);
    game.frame = 721;
    assert!(game.tick(&[]).checkpoint);
    let mut restored = Mission::start(Some(game.vm.proposal().unwrap().clone()));
    restored.tick(&[]);
    let e = restored.tick(&[(3, 104), (7, 204)]);
    assert_eq!(e.orders[&1].x, 1776);
    assert_eq!(e.orders[&2].x, 1632);
    restored.units.remove(&1);
    restored.wait(120);
    let e = restored.tick(&[]);
    assert!(e.spawns.iter().any(|s| s.slot == 3 && s.kind == 2));
    assert!(e.switches.is_empty());
    restored.units.remove(&2);
    let mut bits = [0; 32];
    restored.tick(&[]).apply_switches(&mut bits);
    assert_eq!(bits[0], 2);
}

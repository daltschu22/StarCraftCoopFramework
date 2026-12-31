//! Deterministic rehearsal of requests, not an engine simulation. Commands
//! update targets but do not trace paths. Spawn stats use a fixture template.
use scmod_script::{Counter, Effects, Ending, Order, UnitState, Units};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct Simulation {
    next: u32,
    pub events: Vec<Value>,
    pub count: usize,
    pub first: Option<u32>,
    templates: BTreeMap<u16, UnitState>,
}
impl Simulation {
    pub fn new(units: &Units) -> Self {
        let mut templates = BTreeMap::new();
        for &unit in units.values() {
            templates.entry(unit.kind).or_insert(unit);
        }
        Self {
            next: units.keys().next_back().copied().unwrap_or_default(),
            templates,
            ..Default::default()
        }
    }
    fn record(&mut self, frame: u32, key: &str, id: u32, entry: impl serde::Serialize) {
        self.count += 1;
        self.first.get_or_insert(frame);
        if self.events.len() < 256 {
            self.events
                .push(json!({"frame":frame,"operation":key,"id":id,"value":entry}));
        }
    }
    pub fn apply(
        &mut self,
        frame: u32,
        e: &Effects,
        units: &mut Units,
        counters: &mut BTreeMap<Counter, u32>,
    ) -> Result<(), &'static str> {
        for (&id, change) in &e.unit_writes {
            change.apply(units.get_mut(&id).ok_or("Inactive handle")?);
            self.record(frame, "edit", id, change);
        }
        for (&id, &(x, y)) in &e.moves {
            let u = units.get_mut(&id).ok_or("Inactive move")?;
            u.x = x;
            u.y = y;
            self.record(frame, "move", id, (x, y));
        }
        for (&id, c) in &e.orders {
            let u = units.get_mut(&id).ok_or("Inactive order")?;
            u.order = c.order.code();
            u.target = match c.order {
                Order::Attack(t) => Some(t),
                _ => None,
            };
            u.target_x = c.x;
            u.target_y = c.y;
            self.record(frame, "order", id, c);
        }
        for (&id, end) in &e.endings {
            if let Ending::Kill(Some(killer)) = end
                && let Some(u) = units.get_mut(killer)
            {
                u.kills = u.kills.saturating_add(1);
            }
            self.record(frame, "end", id, end);
        }
        for (&id, end) in &e.endings {
            let u = units.remove(&id).ok_or("Inactive death")?;
            if matches!(end, Ending::Kill(_)) {
                let count = counters.entry(Counter::Deaths(u.slot, u.kind)).or_default();
                *count = count.wrapping_add(1);
            }
        }
        for unit in units.values_mut() {
            if unit.target.is_some_and(|v| e.endings.contains_key(&v)) {
                unit.target = None
            }
        }
        for s in &e.spawns {
            if units.len() >= super::MAX_UNITS {
                self.record(frame, "full", 0, s);
                continue;
            }
            self.next += 1;
            let t = self.templates.get(&s.kind).copied().unwrap_or_default();
            let hp = t.max_hp.max(1);
            units.insert(
                self.next,
                UnitState {
                    x: s.x,
                    y: s.y,
                    slot: s.slot,
                    kind: s.kind,
                    hp,
                    hp256: hp * 256,
                    max_hp: hp,
                    shields: t.max_shields,
                    max_shields: t.max_shields,
                    air: t.air,
                    building: t.building,
                    ..Default::default()
                },
            );
            self.record(frame, "create", self.next, s);
        }
        Ok(())
    }
}

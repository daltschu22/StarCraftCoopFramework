//! Observations from the game's synchronized weapon resolver. Only the
//! engine sees pointers. Capture tags and values before and after the call.
use crate::bw;
use bw_dat::{Unit, UnitArray, order};
use parking_lot::Mutex;
use scmod_script::{DamageRules, Handles, Hit, MAX_HITS};
use std::cell::{Cell, RefCell};
use std::mem::{size_of, take};

static PENDING: Mutex<Vec<Impact>> = Mutex::new(Vec::new());

#[derive(Clone, Copy)]
struct Strike {
    tag: u32,
    weapon: u8,
    raw: Option<u32>,
}
thread_local! {
    static CURRENT: Cell<Option<Strike>> = const { Cell::new(None) };
    static RULES: RefCell<DamageRules> = RefCell::new(DamageRules::default());
}
pub(super) fn publish(rules: DamageRules) {
    RULES.replace(rules);
}

pub(crate) struct Impact {
    source_tag: Option<u32>,
    target_tag: u32,
    hit: Hit,
}

// Validate membership before reading a callback argument. The attacker can
// legitimately be absent, for example when a projectile outlives its owner.
fn unit(array: UnitArray, ptr: *mut bw::Unit) -> Option<Unit> {
    let offset = (ptr as usize).checked_sub(array.ptr() as usize)?;
    if !offset.is_multiple_of(size_of::<bw::Unit>())
        || offset / size_of::<bw::Unit>() >= array.len()
    {
        return None;
    }
    // SAFETY: This is an aligned element of the active engine array, and
    // we use it only in the current synchronous combat callback.
    let u = unsafe { Unit::from_ptr(ptr)? };
    if u.id().0 >= 228 || u.sprite().is_none() {
        return None;
    }
    Some(u)
}

impl Impact {
    // A nested impact temporarily hides its parent. An untracked weapon
    // must also establish its own scope. Never hold a lock across BW.
    pub(crate) fn resolve_weapon(
        array: Option<UnitArray>,
        mut hit: Option<Self>,
        resolve: impl FnOnce() -> usize,
    ) -> usize {
        let outer = CURRENT.replace(hit.as_ref().map(|v| Strike {
            tag: v.target_tag,
            weapon: v.hit.weapon,
            raw: None,
        }));
        let result = resolve();
        let strike = CURRENT.replace(outer);
        if let Some(ref mut h) = hit {
            h.hit.raw_hp256 = strike.and_then(|v| v.raw).unwrap_or(0);
        }
        if let Some(h) = hit {
            h.finish(array);
        }
        result
    }

    // The nested HP call is after armor and shields. Direct kills and
    // unrelated damage outside the tracked weapon call pass through.
    pub(crate) fn adjust(array: Option<UnitArray>, target: *mut bw::Unit, damage: usize) -> usize {
        let Some(mut strike) = CURRENT.get() else {
            return damage;
        };
        let Some(a) = array else { return damage };
        let Some(u) = unit(a, target) else {
            return damage;
        };
        let raw = damage as u32;
        if raw > i32::MAX as u32 || u.hitpoints() <= 0 || a.to_unique_id(u) != strike.tag {
            return damage;
        }
        strike.raw = Some(strike.raw.unwrap_or(0).saturating_add(raw));
        CURRENT.set(Some(strike));
        RULES.with_borrow(|rules| {
            rules.adjust(
                u.id().0,
                strike.weapon,
                strike.tag,
                u.hitpoints() as u32,
                raw,
            ) as usize
        })
    }

    pub(crate) fn begin(
        array: Option<UnitArray>,
        target: *mut bw::Unit,
        source: *mut bw::Unit,
        player: u8,
        weapon: u8,
    ) -> Option<Self> {
        let array = array?;
        let target = unit(array, target)?;
        if weapon >= 130
            || target.player() >= 8
            || target.hitpoints() <= 0
            || target.order() == order::DIE
        {
            return None;
        }
        let source = unit(array, source).and_then(|u| {
            if u.id().is_subunit() {
                u.subunit_linked().and_then(|parent| unit(array, *parent))
            } else {
                Some(u)
            }
        });
        Some(Self {
            source_tag: source.map(|u| array.to_unique_id(u)),
            target_tag: array.to_unique_id(target),
            hit: Hit {
                weapon,
                source: None,
                source_slot: if player < 12 { player + 1 } else { 0 },
                source_type: source.map(|u| u.id().0),
                target: None,
                target_slot: target.player() + 1,
                target_type: target.id().0,
                raw_hp256: 0,
                hp256: target.hitpoints() as u32,
                shields256: target.shields().max(0) as u32,
                fatal: false,
            },
        })
    }

    pub(crate) fn finish(mut self, array: Option<UnitArray>) {
        if let Some(u) = array.and_then(|a| a.get_by_unique_id(self.target_tag)) {
            self.hit.hp256 = self.hit.hp256.saturating_sub(u.hitpoints().max(0) as u32);
            self.hit.shields256 = self
                .hit
                .shields256
                .saturating_sub(u.shields().max(0) as u32);
            self.hit.fatal = u.hitpoints() <= 0 || u.order() == order::DIE;
        } else {
            self.hit.fatal = true;
        }
        if self.hit.raw_hp256 == 0 {
            self.hit.raw_hp256 = self.hit.hp256;
        }
        if self.hit.raw_hp256 != 0 || self.hit.shields256 != 0 {
            let mut queue = PENDING.lock();
            // The extra entry marks an overflow. Stop the script on the
            // next tick instead of returning a truncated set of hits.
            if queue.len() <= MAX_HITS {
                queue.push(self);
            }
        }
    }

    fn resolve(&mut self, handles: &Handles) {
        self.hit.source = self
            .hit
            .source
            .or_else(|| self.source_tag.and_then(|tag| handles.lookup(tag)));
        self.hit.target = self.hit.target.or_else(|| handles.lookup(self.target_tag));
    }
}

pub(super) fn drain(handles: &Handles) -> Vec<Impact> {
    let mut events = take(&mut *PENDING.lock());
    // Resolve any units about to retire before refreshing the roster.
    for event in &mut events {
        event.resolve(handles);
    }
    events
}

pub(super) fn resolved(events: Vec<Impact>, handles: &Handles) -> Vec<Hit> {
    events
        .into_iter()
        .map(|mut event| {
            // Also allow participants newly visible in this snapshot.
            event.resolve(handles);
            event.hit
        })
        .collect()
}

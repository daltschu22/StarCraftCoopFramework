//! Pure checks for the five-slot circular Barracks queue.
#![forbid(unsafe_code)]
use super::columns::Production;

pub const EMPTY: u16 = 228;

// A Terran trainee starts with a fraction of its final HP. Match the
// remaining work to the remaining timer in the engine's 1/256 HP units.
pub fn construction_gain(current: i32, maximum: i32, remaining: u16) -> Option<u16> {
    if remaining == 0 || !(1..=maximum).contains(&current) {
        return None;
    }
    let missing = (maximum - current) as u32;
    u16::try_from(missing.div_ceil(u32::from(remaining))).ok()
}

pub struct Budget {
    pub minerals: u32,
    pub gas: u32,
    pub free_half: u32,
}

/// Return an append position only for a contiguous queue. The engine
/// reserves supply on starting a unit. Do not reserve it a second time.
pub fn append_slot(
    queue: [u16; 5],
    head: usize,
    budget: Budget,
    cost: Production,
) -> Option<usize> {
    if head >= 5
        || budget.minerals < cost.minerals
        || budget.gas < cost.gas
        || budget.free_half < cost.supply_half
    {
        return None;
    }
    let mut slot = None;
    for offset in 0..5 {
        let i = (head + offset) % 5;
        if queue[i] == EMPTY {
            slot.get_or_insert(i);
        } else if slot.is_some() {
            return None;
        }
    }
    slot
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trainee_finishes_at_full_health_without_overflow() {
        assert_eq!(construction_gain(2176, 85 * 256, 143), Some(137));
        for (hp, ticks) in [(1, 1199), (125, 191), (9999, 47)] {
            let start = hp * 256 / 10;
            let gain = i32::from(construction_gain(start, hp * 256, ticks).unwrap());
            assert!(start + i32::from(ticks) * gain >= hp * 256);
        }
        assert_eq!(construction_gain(0, 100, 5), None);
        assert_eq!(construction_gain(100, 99, 5), None);
        assert_eq!(construction_gain(1, 100, 0), None);
        assert_eq!(construction_gain(1, 9999 * 256, 1), None);
    }
    fn slot(q: [u16; 5], head: usize, minerals: u32, gas: u32, free_half: u32) -> Option<usize> {
        append_slot(
            q,
            head,
            Budget {
                minerals,
                gas,
                free_half,
            },
            Production::new(75, 25, 144, 4).unwrap(),
        )
    }
    #[test]
    fn append_wraps_and_never_overwrites() {
        assert_eq!(slot([EMPTY; 5], 3, 75, 25, 4), Some(3));
        assert_eq!(slot([EMPTY, EMPTY, EMPTY, 261, 0], 3, 75, 25, 4), Some(0));
        assert_eq!(slot([262, EMPTY, EMPTY, 261, 0], 3, 75, 25, 4), Some(1));
        for (q, h) in [
            ([0; 5], 0),
            ([EMPTY; 5], 5),
            ([0, EMPTY, 261, EMPTY, EMPTY], 0),
        ] {
            assert_eq!(slot(q, h, 75, 25, 4), None);
        }
    }
    #[test]
    fn reject_each_shortfall() {
        for (m, g, s) in [(74, 25, 4), (75, 24, 4), (75, 25, 3)] {
            assert_eq!(slot([EMPTY; 5], 0, m, g, s), None);
        }
    }
}

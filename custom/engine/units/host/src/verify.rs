//! Native verification invariants, shared with the simulator tests.
//! Check the 8-bit truncations (5 and 6) independently of the template.
pub type Counts = [[u32; 2]; 5];
pub const TYPES: [(usize, u32, u32); 3] = [(0, 40, 0), (261, 120, 3), (262, 90, 5)];
pub const START: [(i16, i16); 3] = [(992, 1040), (1088, 1040), (1184, 1040)];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Soldier {
    pub id: u16,
    pub hp256: i32,
    pub x: i16,
    pub y: i16,
}

pub fn counts_ok(counts: Counts, created: usize) -> bool {
    created <= 2
        && counts
            == [
                [1, 1],
                [0, 0],
                [0, 0],
                [u32::from(created >= 1); 2],
                [u32::from(created == 2); 2],
            ]
}

pub fn soldier_ok(s: Soldier, index: usize) -> bool {
    let Some(&(id, hp, _)) = TYPES.get(index) else {
        return false;
    };
    s.id as usize == id && s.hp256 == (hp as i32) * 256 && (s.x, s.y) == START[index]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn require_raw_id_exact_hp_and_position() {
        let expected = Soldier {
            id: 261,
            hp256: 30720,
            x: 1088,
            y: 1040,
        };
        assert!(soldier_ok(expected, 1));
        for id in [0, 5, 6, 227, 228, 260, 262] {
            assert!(!soldier_ok(Soldier { id, ..expected }, 1));
        }
        assert!(!soldier_ok(
            Soldier {
                hp256: 10240,
                ..expected
            },
            1
        ));
        assert!(!soldier_ok(Soldier { x: 992, ..expected }, 1));
        assert!(!soldier_ok(expected, 3));
    }

    #[test]
    fn no_aliases_even_when_both_new_ids_exist() {
        let mut v = [[0; 2]; 5];
        v[0] = [1; 2];
        assert!(counts_ok(v, 0));
        for (i, slot) in [3, 4].into_iter().enumerate() {
            v[slot] = [1, 0];
            assert!(!counts_ok(v, i + 1));
            v[slot] = [1, 1];
            assert!(counts_ok(v, i + 1));
            for alias in 0..5 {
                for kind in 0..2 {
                    let mut changed = v;
                    changed[alias][kind] += 1;
                    assert!(!counts_ok(changed, i + 1));
                }
            }
        }
        assert!(!counts_ok(v, 3));
    }
}

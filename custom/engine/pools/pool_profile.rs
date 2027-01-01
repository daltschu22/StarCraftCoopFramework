//! Seven u32 counts, in the order of the engine's LMTS record.
//! This module has no game dependencies. Run its tests with rustc --test.

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    pub images: u32,
    pub sprites: u32,
    pub lone_sprites: u32,
    pub units: u32,
    pub bullets: u32,
    pub orders: u32,
    pub fog_sprites: u32,
}

pub const STANDARD: Limits = Limits {
    images: 10_000,
    sprites: 5_000,
    lone_sprites: 1_000,
    units: 3_400,
    bullets: 400,
    orders: 4_000,
    fog_sprites: 1_000,
};

pub const EXPANDED: Limits = Limits {
    images: 11_520,
    sprites: 5_760,
    bullets: 800,
    ..STANDARD
};

const _: () = assert!(size_of::<Limits>() == 7 * size_of::<u32>());
const _: () = assert!(std::mem::offset_of!(Limits, bullets) == 4 * size_of::<u32>());

impl Limits {
    /// Require the whole known extended profile, not just the unit count.
    pub fn expanded(self) -> Option<Limits> {
        (self == STANDARD).then_some(EXPANDED)
    }
}

// Check both native lists at map load. Never follow a link outside the
// vector, a misaligned pointer, or the same entry twice. Callers supply
// addresses as integers only for validation, and read links by checked index.
pub fn bullet_counts(
    base: usize,
    stride: usize,
    heads: [usize; 2],
    mut next: impl FnMut(usize) -> usize,
) -> Option<[usize; 2]> {
    if base == 0 || stride == 0 {
        return None;
    }
    let mut seen = [false; EXPANDED.bullets as usize];
    let mut counts = [0; 2];
    for (list, mut address) in heads.into_iter().enumerate() {
        while address != 0 {
            let offset = address.checked_sub(base)?;
            if !offset.is_multiple_of(stride) {
                return None;
            }
            let index = offset / stride;
            let entry = seen.get_mut(index)?;
            if *entry {
                return None;
            }
            *entry = true;
            counts[list] += 1;
            address = next(index);
        }
    }
    (counts[0] + counts[1] == seen.len()).then_some(counts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_known_extended_profile_changes() {
        assert_eq!(STANDARD.expanded(), Some(EXPANDED));
        assert_eq!(EXPANDED.expanded(), None);
        let mut input = STANDARD;
        for field in [
            &mut input.images,
            &mut input.sprites,
            &mut input.lone_sprites,
            &mut input.units,
            &mut input.bullets,
            &mut input.orders,
            &mut input.fog_sprites,
        ] {
            *field /= 2;
        }
        assert_eq!(input.expanded(), None);
        assert_eq!(
            Limits {
                units: 1700,
                ..STANDARD
            }
            .expanded(),
            None
        );
        assert_eq!(
            Limits {
                bullets: 0,
                ..STANDARD
            }
            .expanded(),
            None
        );
        assert_eq!(
            Limits {
                orders: 3999,
                ..STANDARD
            }
            .expanded(),
            None
        );
        assert_eq!(EXPANDED.units, STANDARD.units);
        assert_eq!(EXPANDED.orders, STANDARD.orders);
        assert_eq!(EXPANDED.lone_sprites, STANDARD.lone_sprites);
        assert_eq!(EXPANDED.fog_sprites, STANDARD.fog_sprites);
    }

    #[test]
    fn active_and_free_lists_cover_every_record_once() {
        let address = |i| 0x1000 + 128 * i;
        let counts = bullet_counts(address(0), 128, [address(0), address(480)], |i| {
            if i == 479 || i == 799 {
                0
            } else {
                address(i + 1)
            }
        });
        assert_eq!(counts, Some([480, 320]));
        let full = bullet_counts(address(0), 128, [0, address(0)], |i| {
            if i == 799 { 0 } else { address(i + 1) }
        });
        assert_eq!(full, Some([0, 800]));
    }

    #[test]
    fn malformed_or_partial_lists_cannot_confirm_a_pool() {
        for bad in [1, 999, 1001, 1000 + 800 * 128, usize::MAX] {
            assert_eq!(bullet_counts(1000, 128, [bad, 0], |_| panic!()), None);
        }
        assert_eq!(bullet_counts(1000, 128, [1000, 0], |_| 1000), None);
        assert_eq!(bullet_counts(1000, 128, [1000, 1000], |_| 0), None);
        assert_eq!(bullet_counts(1000, 128, [1000, 0], |_| 0), None);
        assert_eq!(bullet_counts(1000, 128, [0, 0], |_| 0), None);
    }
}

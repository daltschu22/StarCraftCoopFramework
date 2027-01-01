//! Exercise the real DLL's callback logic against a small in-process host.
//! The loaded DAT and bw_dat reader are real. Game objects and orders here
//! are test doubles and never constitute a live mission result.
use super::*;
use bw_dat::UnitId;
use std::cell::RefCell;

fn table() -> Vec<DatTable> {
    let bytes = match std::env::var_os("SCMOD_TEST_UNITS_DAT") {
        Some(path) => std::fs::read(path).unwrap(),
        None => {
            let out = std::process::Command::new("node")
                .args(["--input-type=module", "-e", r#"
                    import { expandUnits } from '../author/units.mjs'
                    import { readFileSync } from 'node:fs'
                    const base = Buffer.alloc(19876)
                    base.writeUInt32LE(40*256, 3156)
                    process.stdout.write(expandUnits(base, JSON.parse(readFileSync('../author/example.json'))))
                "#]).output().unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            out.stdout
        }
    };
    let word = |off: usize| u16::from_le_bytes(bytes[off..off + 2].try_into().unwrap()) as usize;
    let dword = |off: usize| u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap()) as usize;
    assert_eq!(&bytes[..4], b"Dat+");
    assert_eq!((word(4), word(6), dword(8), dword(12)), (1, 4, 263, 57));
    (0..54)
        .map(|id| {
            let off = 16 + id * 12;
            assert_eq!(word(off), id);
            let width = 1usize.checked_shl(word(off + 2) as u32).unwrap();
            assert!(matches!(width, 1 | 2 | 4));
            let (start, len) = (dword(off + 4), dword(off + 8));
            let components = match id {
                36 | 37 => 2,
                38 => 4,
                _ => 1,
            };
            assert_eq!(len, width * components * 263);
            let src = &bytes[start..start + len];
            // bw_dat stores globals for the life of this test process. Give
            // the imported arrays matching alignment and lifetime.
            let storage = Box::leak(vec![0u32; len.div_ceil(4)].into_boxed_slice());
            let data = storage.as_mut_ptr().cast::<u8>();
            unsafe {
                std::ptr::copy_nonoverlapping(src.as_ptr(), data, len);
            }
            DatTable {
                data: data.cast(),
                entry_size: width as u32,
                entries: (len / width) as u32,
            }
        })
        .collect()
}

struct Sim {
    game: Box<bw::Game>,
    units: Box<[bw::Unit; 8]>,
    fields: &'static mut [DatTable],
    counters: Vec<Box<[u32]>>,
    arrays: Vec<ExtendedArray>,
    creations: Vec<u32>,
    orders: Vec<(u16, u32)>,
    truncate: bool,
    failed: bool,
}

impl Sim {
    fn new() -> Self {
        // These pinned C structs contain plain scalars, arrays and raw pointers.
        let mut game = unsafe { Box::<bw::Game>::new_zeroed().assume_init() };
        let mut units = unsafe { Box::<[bw::Unit; 8]>::new_zeroed().assume_init() };
        game.map_width_tiles = 64;
        game.map_height_tiles = 64;
        game.frame_count = 2;
        for (i, (x, y)) in [
            (1024, 1024),
            (1088, 1040),
            (1184, 1040),
            (1088, 960),
            (1184, 960),
            (1616, 1024),
        ]
        .into_iter()
        .enumerate()
        {
            game.locations[i].area = bw::Rect32 {
                left: x - 16,
                top: y - 16,
                right: x + 16,
                bottom: y + 16,
            };
        }
        units[0].flags = 1;
        units[0].flingy.hitpoints = 40 * 256;
        units[0].flingy.position = bw::Point { x: 992, y: 1040 };
        units[0].flingy.next = std::ptr::addr_of_mut!(units[1].flingy);
        units[1].flags = 1;
        units[1].player = 5;
        units[1].unit_id = 109;
        units[1].flingy.hitpoints = 500 * 256;
        let mut counters = vec![vec![0u32; 263 * 12].into_boxed_slice(); 15];
        counters[7][0] = 1;
        counters[8][0] = 1;
        let arrays = counters
            .iter_mut()
            .map(|c| {
                let pointer = c.as_mut_ptr().cast::<u8>();
                ExtendedArray {
                    pointer,
                    end: pointer.wrapping_add(size_of_val(&**c)),
                    unused: 0,
                    unused2: 0,
                }
            })
            .collect();
        let fields = Box::leak(table().into_boxed_slice());
        Self {
            game,
            units,
            fields,
            counters,
            arrays,
            creations: vec![],
            orders: vec![],
            truncate: false,
            failed: false,
        }
    }
}

thread_local! { static SIM:RefCell<Sim> = RefCell::new(Sim::new()); }

unsafe extern "C" fn off() -> u32 {
    0
}
unsafe extern "C" fn on() -> u32 {
    1
}
unsafe extern "C" fn game() -> Object {
    SIM.with_borrow_mut(|s| std::ptr::addr_of_mut!(*s.game).cast())
}
unsafe extern "C" fn first() -> Object {
    SIM.with_borrow_mut(|s| s.units.as_mut_ptr().cast())
}
unsafe extern "C" fn units(out: *mut Object, len: *mut usize) {
    unsafe {
        *out = first();
        *len = 8;
    }
}
unsafe extern "C" fn dat(len: *mut usize) -> Object {
    SIM.with_borrow_mut(|s| unsafe {
        *len = s.fields.len();
        s.fields.as_mut_ptr().cast()
    })
}
unsafe extern "C" fn arrays(out: *mut *mut ExtendedArray) -> usize {
    SIM.with_borrow_mut(|s| unsafe {
        *out = s.arrays.as_mut_ptr();
        s.arrays.len()
    })
}
unsafe extern "C" fn create(id: u32, x: i32, y: i32, player: u32, _: *const u8) -> Object {
    SIM.with_borrow_mut(|s| {
        s.creations.push(id);
        if s.failed || !(261..=262).contains(&id) {
            return null_mut();
        }
        let i = id as usize - 259;
        let u = &mut s.units[i];
        u.unit_id = if s.truncate {
            id as u8 as u16
        } else {
            id as u16
        };
        u.player = player as u8;
        u.flingy.position = bw::Point {
            x: x as i16,
            y: y as i16,
        };
        u.flingy.hitpoints = (if id == 261 { 120 } else { 90 }) * 256;
        s.counters[7][id as usize * 12] += 1;
        std::ptr::from_mut(u).cast()
    })
}
unsafe extern "C" fn pre(p: Object) {
    unsafe { (*p.cast::<bw::Unit>()).flags = 1 }
}
unsafe extern "C" fn post(p: Object) {
    let id = unsafe { (*p.cast::<bw::Unit>()).unit_id as usize };
    SIM.with_borrow_mut(|s| {
        s.counters[8][id * 12] += 1;
        s.units[id - 260].flingy.next = p.cast();
    })
}
unsafe extern "C" fn issue(p: Object, order: u32, _: u32, _: u32, _: Object, _: u32) {
    SIM.with_borrow_mut(|s| {
        s.orders
            .push((unsafe { (*p.cast::<bw::Unit>()).unit_id }, order))
    });
}

fn host() -> Api {
    Api {
        game,
        replay: off,
        multi: off,
        dat,
        arrays,
        first,
        units,
        create,
        pre,
        post,
        issue,
        auto: true,
    }
}

#[test]
fn typed_dat_and_host_sequence() {
    let api = host();
    let mut trial = Trial::Waiting;
    unsafe {
        let mut n = 0;
        let cols = dat(&mut n);
        bw_dat::init_units(cols.cast(), n);
        assert_eq!(UnitId::entry_amount(), 263);
        for n in 228..261 {
            assert!(UnitId::optional(n).is_none());
        }
        assert!(UnitId::optional(263).is_none());
        for &(id, hp, armor) in &TYPES {
            let loaded = UnitId::optional(id as u32).unwrap();
            assert_eq!(loaded.0, id as u16);
            assert_eq!(loaded.hitpoints(), hp as i32 * 256);
            assert_eq!(loaded.armor(), armor);
        }
        api.run(&mut trial).unwrap();
        SIM.with_borrow(|s| assert_eq!(s.creations, [261, 262]));
        for frame in [24, 168] {
            SIM.with_borrow_mut(|s| s.game.frame_count = frame);
            api.run(&mut trial).unwrap();
        }
        SIM.with_borrow(|s| assert_eq!(s.orders, [(261, 6), (262, 6), (261, 10), (262, 10)]));
        assert_eq!(api.run(&mut trial), Err("nonmonotone frames"));
    }
}

#[test]
fn refuse_other_games_and_short_data_before_creating() {
    let mut api = host();
    api.multi = on;
    assert_eq!(unsafe { api.run(&mut Trial::Waiting) }, Err("solo only"));
    api.multi = off;
    api.replay = on;
    assert_eq!(unsafe { api.run(&mut Trial::Waiting) }, Err("solo only"));
    api.replay = off;
    SIM.with_borrow_mut(|s| s.game.locations[2].area.left += 1);
    assert!(unsafe { api.run(&mut Trial::Waiting) }.is_err());
    SIM.with_borrow_mut(|s| {
        s.game.locations[2].area.left -= 1;
        s.fields[0].entries = 228;
    });
    assert_eq!(
        unsafe { api.run(&mut Trial::Waiting) },
        Err("expected 263 native rows")
    );
    SIM.with_borrow_mut(|s| {
        s.fields[0].entries = 263;
        s.arrays[8].end = s.arrays[8].pointer;
    });
    assert_eq!(
        unsafe { api.run(&mut Trial::Waiting) },
        Err("short counter array")
    );
    SIM.with_borrow(|s| assert!(s.creations.is_empty()));
}

#[test]
fn reject_byte_truncation_and_report_failed_creation() {
    let api = host();
    SIM.with_borrow_mut(|s| s.truncate = true);
    assert_eq!(
        unsafe { api.run(&mut Trial::Waiting) },
        Err("wrong native type")
    );
    SIM.with_borrow(|s| assert_eq!(s.creations, [261]));
    SIM.with_borrow_mut(|s| {
        *s = Sim::new();
        s.failed = true;
    });
    assert_eq!(
        unsafe { api.run(&mut Trial::Waiting) },
        Err("create failed")
    );
}

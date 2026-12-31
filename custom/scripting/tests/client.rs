//! Exercise the same dispatch code compiled into the Windows Lua client.
#[path = "../client/dispatch.rs"]
mod dispatch;
#[cfg(windows)]
#[path = "../client/output.rs"]
mod output;

use dispatch::{Call, dispatch};
use scmod_script::{Command, Effects, Ending, Order};
use std::{cell::Cell, collections::BTreeMap};

#[test]
fn removing_a_parent_invalidates_linked_units_in_the_same_batch() {
    let mut batch = Effects::default();
    batch.endings.insert(1, Ending::Remove);
    batch.endings.insert(2, Ending::Remove);
    batch.moves.insert(3, (10, 20));
    batch.orders.insert(
        4,
        Command {
            order: Order::Attack(5),
            x: 0,
            y: 0,
        },
    );
    batch.endings.insert(6, Ending::Kill(Some(5)));
    batch.endings.insert(7, Ending::Kill(None));
    batch.endings.insert(8, Ending::Kill(Some(4)));
    let tags = (1..=8).map(|i| (i, i + 2048)).collect::<BTreeMap<_, _>>();
    for replaced in [false, true] {
        let removed = Cell::new(false);
        let mut calls = vec![];
        dispatch(
            &batch,
            &tags,
            |tag| {
                let index = tag & 2047;
                let linked = matches!(index, 2 | 3 | 5);
                let current = if removed.get() && linked {
                    // Either a free slot or a different unit at the same address.
                    if !replaced {
                        return None;
                    }
                    index + 4096
                } else {
                    index + 2048
                };
                (tag == current).then_some(index)
            },
            |call| {
                if call == Call::Remove(1) {
                    removed.set(true)
                }
                calls.push(call)
            },
        );
        assert_eq!(
            calls,
            [Call::Remove(1), Call::Kill(7, None), Call::Kill(8, Some(4))]
        );
    }
}

#[test]
fn each_order_and_credited_kill_rechecks_both_participants() {
    let mut batch = Effects::default();
    let cmd = Command {
        order: Order::Attack(2),
        x: 11,
        y: 22,
    };
    batch.orders.insert(1, cmd);
    batch.endings.insert(3, Ending::Kill(Some(2)));
    batch.endings.insert(4, Ending::Kill(Some(2)));
    let removed = Cell::new(None);
    let mut calls = vec![];
    dispatch(
        &batch,
        &[(1, 21), (2, 22), (3, 23), (4, 24)].into(),
        |tag| (removed.get() != Some(tag)).then_some(tag),
        |call| {
            if call == Call::Kill(23, Some(22)) {
                removed.set(Some(22))
            }
            calls.push(call)
        },
    );
    assert_eq!(
        calls,
        [Call::Order(21, cmd, Some(22)), Call::Kill(23, Some(22))]
    );
}

#[cfg(windows)]
#[test]
#[ignore = "requires a Windows audio output device"]
fn windows_completes_resets_and_reopens_queued_audio() {
    use scmod_script::{Clip, Cue, MIX_RATE, Mixer, Sounds};
    use std::{
        sync::Arc,
        thread,
        time::{Duration, Instant},
    };
    let mut sounds = Sounds::new();
    let mut cues = vec![];
    for name in ["line.wav", "background.wav"] {
        // Exercise the real output device with silent PCM.
        sounds.insert(
            name.into(),
            Arc::new(Clip {
                samples: vec![0; MIX_RATE as usize],
                rate: MIX_RATE,
                channels: 1,
                frames: 24,
            }),
        );
        cues.push(Cue::Play {
            name: name.into(),
            owner: None,
            volume: 80,
        });
    }
    for _ in 0..4 {
        let mut device = output::Output::open().expect("Windows playback device");
        let mut voices = Mixer::default();
        voices.update(&sounds, &cues, 1);
        device.write(|samples| voices.mix(samples, 80)).unwrap();
        voices.update(
            &sounds,
            &[Cue::Stop {
                name: "line.wav".into(),
                owner: None,
            }],
            1,
        );
        assert!(voices.playing());
        device.write(|samples| voices.mix(samples, 80)).unwrap();
        assert_eq!(device.in_flight(), 2);
        assert!(device.write(|_| panic!("third block")).is_none());
        let start = Instant::now();
        while device.in_flight() > 0 {
            assert!(start.elapsed() < Duration::from_secs(3), "missing WOM_DONE");
            thread::sleep(Duration::from_millis(2));
            device.reap().unwrap();
        }
        // Interrupt a fresh pair while still queued, then retry playback.
        for _ in 0..2 {
            device.write(|samples| voices.mix(samples, 80)).unwrap();
            device.write(|samples| voices.mix(samples, 80)).unwrap();
            device.reset().unwrap();
            assert_eq!(device.in_flight(), 0);
        }
        device.write(|samples| voices.mix(samples, 80)).unwrap();
        // Drop with audio still in flight.
    }
}

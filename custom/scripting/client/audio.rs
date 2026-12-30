//! Private sound effects. The mixer and its device are local to this
//! process. Driver calls never run inside a simulation tick.
use parking_lot::Mutex;
use scmod_script::{Cue, MIX_RATE, Mixer, Sounds};
use std::{
    collections::VecDeque,
    sync::{
        Arc,
        mpsc::{self, Receiver, RecvTimeoutError, SyncSender},
    },
    time::Duration,
};
use winapi::{
    shared::mmreg::{WAVE_FORMAT_PCM, WAVEFORMATEX},
    um::{
        mmeapi::*,
        mmsystem::{HWAVEOUT, WAVE_MAPPER, WAVEHDR, WAVERR_STILLPLAYING},
    },
};

#[derive(Default)]
struct Local {
    volume: u8,
    voices: Mixer,
}
pub(super) struct Player {
    state: Arc<Mutex<Local>>,
    wake: SyncSender<()>,
    receipts: usize,
}

impl Player {
    pub(super) fn new() -> Self {
        let (wake, rx) = mpsc::sync_channel(1);
        let state = Arc::new(Mutex::new(Local::default()));
        let thread_state = state.clone();
        if std::thread::Builder::new()
            .name("Scenario audio".into())
            .spawn(move || {
                if play(thread_state, rx).is_none() {
                    warn!("SCMOD_AUDIO output unavailable");
                }
            })
            .is_err()
        {
            warn!("SCMOD_AUDIO unable to start playback thread");
        }
        Self {
            state,
            wake,
            receipts: 0,
        }
    }
    pub(super) fn publish(&mut self, sounds: &Sounds, cues: &[Cue]) {
        let (slot, volume) = unsafe { crate::bw::get_bw().script_audio() };
        let mut state = self.state.lock();
        state.volume = volume;
        if cues.is_empty() {
            return;
        }
        state.voices.update(sounds, cues, slot);
        for c in cues {
            if self.receipts >= 64 {
                break;
            }
            match c {
                Cue::Play { owner, .. } if owner.is_none_or(|p| p == slot) => {
                    info!("SCMOD_SCRIPT cue play")
                }
                Cue::Stop { owner, .. } if owner.is_none_or(|p| p == slot) => {
                    info!("SCMOD_SCRIPT cue stop")
                }
                _ => continue,
            }
            self.receipts += 1;
        }
        drop(state);
        // One wake is sufficient. A saturated channel never loses a stop.
        let _ = self.wake.try_send(());
    }
}

const SIZE: u32 = size_of::<WAVEHDR>() as u32;
const SAMPLES: usize = MIX_RATE as usize / 50 * 2;
struct Block {
    header: WAVEHDR,
    samples: [i16; SAMPLES],
}
struct Output {
    device: HWAVEOUT,
    // Buffers stay pinned until the driver releases their headers.
    queued: VecDeque<Box<Block>>,
    reported: bool,
}
impl Output {
    fn open() -> Option<Self> {
        let fmt = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM,
            nChannels: 2,
            nSamplesPerSec: MIX_RATE,
            nAvgBytesPerSec: MIX_RATE * 4,
            nBlockAlign: 4,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        let mut device = std::ptr::null_mut();
        // SAFETY: no callback or driver-owned pointers are passed to Rust.
        if unsafe { waveOutOpen(&mut device, WAVE_MAPPER, &fmt, 0, 0, 0) } != 0 {
            return None;
        }
        Some(Self {
            device,
            queued: VecDeque::with_capacity(2),
            reported: false,
        })
    }
    fn write(&mut self, state: &Mutex<Local>) -> Option<()> {
        let mut block = Box::new(Block {
            header: unsafe { std::mem::zeroed() },
            samples: [0; SAMPLES],
        });
        {
            let mut s = state.lock();
            let level = s.volume;
            s.voices.mix(&mut block.samples, level);
        }
        block.header.lpData = block.samples.as_mut_ptr().cast();
        block.header.dwBufferLength = (SAMPLES * 2) as u32;
        // SAFETY: header and data share the same stable heap allocation.
        // Only the worker touches the queue or the device.
        let h = &raw mut block.header;
        unsafe {
            if waveOutPrepareHeader(self.device, h, SIZE) != 0 {
                return None;
            }
            self.queued.push_back(block);
            if waveOutWrite(self.device, h, SIZE) != 0 {
                return None;
            }
        }
        if !self.reported {
            info!("SCMOD_SCRIPT cue output");
            self.reported = true;
        }
        Some(())
    }
    fn reap(&mut self) -> Option<()> {
        while let Some(block) = self.queued.front_mut() {
            // Do not inspect the driver's flags while it owns the buffer.
            match unsafe { waveOutUnprepareHeader(self.device, &raw mut block.header, SIZE) } {
                0 => {
                    self.queued.pop_front();
                }
                WAVERR_STILLPLAYING => break,
                _ => return None,
            }
        }
        Some(())
    }
}
impl Drop for Output {
    fn drop(&mut self) {
        unsafe {
            waveOutReset(self.device);
            while let Some(mut block) = self.queued.pop_front() {
                if waveOutUnprepareHeader(self.device, &raw mut block.header, SIZE) != 0 {
                    // A failed driver still owns these bytes. There are at
                    // most two 20 ms blocks for this one process.
                    Box::leak(block);
                }
            }
            waveOutClose(self.device);
        }
    }
}

fn play(state: Arc<Mutex<Local>>, rx: Receiver<()>) -> Option<()> {
    if rx.recv().is_err() {
        return Some(());
    }
    let mut out = Output::open()?;
    loop {
        out.reap()?;
        while out.queued.len() < 2 && state.lock().voices.playing() {
            out.write(&state)?;
        }
        if out.queued.is_empty() {
            if rx.recv().is_err() {
                return Some(());
            }
        } else if matches!(
            rx.recv_timeout(Duration::from_millis(5)),
            Err(RecvTimeoutError::Disconnected)
        ) {
            return Some(());
        }
    }
}

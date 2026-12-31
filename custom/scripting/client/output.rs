//! Only the audio worker owns this device. A WinMM callback signals a
//! completed block without calling the driver, acquiring a lock or logging.
use scmod_script::MIX_RATE;
use std::{
    collections::VecDeque,
    ptr::NonNull,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use winapi::{
    shared::mmreg::{WAVE_FORMAT_PCM, WAVEFORMATEX},
    um::{
        mmeapi::*,
        mmsystem::{CALLBACK_FUNCTION, HWAVEOUT, WAVE_MAPPER, WAVEHDR, WOM_DONE},
    },
};

const SIZE: u32 = size_of::<WAVEHDR>() as u32;
const SAMPLES: usize = MIX_RATE as usize / 50 * 2;

// The WOM_DONE parameter is the address of the first field. The atomic
// lives outside the header and samples the driver is allowed to modify.
#[repr(C)]
struct Block {
    header: WAVEHDR,
    done: AtomicBool,
    samples: [i16; SAMPLES],
}

unsafe extern "system" fn completed(_: HWAVEOUT, msg: u32, _: usize, header: usize, _: usize) {
    if msg == WOM_DONE && header != 0 {
        // SAFETY: Only Block headers are submitted to this device. This
        // store is the callback's last access to the returned allocation.
        unsafe {
            (*(header as *mut Block))
                .done
                .store(true, Ordering::Release)
        };
    }
}

pub(super) struct Output {
    device: HWAVEOUT,
    // Raw ownership from Box::into_raw until successful unprepare. Moving
    // an entry never creates an exclusive reference to a driver's buffer.
    queued: VecDeque<NonNull<Block>>,
}

impl Output {
    pub(super) fn open() -> Option<Self> {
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
        let callback = completed as *const () as usize;
        if unsafe {
            waveOutOpen(
                &mut device,
                WAVE_MAPPER,
                &fmt,
                callback,
                0,
                CALLBACK_FUNCTION,
            )
        } != 0
        {
            return None;
        }
        Some(Self {
            device,
            queued: VecDeque::with_capacity(2),
        })
    }

    pub(super) fn in_flight(&self) -> usize {
        self.queued.len()
    }

    pub(super) fn write(&mut self, fill: impl FnOnce(&mut [i16])) -> Option<()> {
        if self.in_flight() >= 2 {
            return None;
        }
        let mut block = Box::new(Block {
            header: unsafe { std::mem::zeroed() },
            done: AtomicBool::new(false),
            samples: [0; SAMPLES],
        });
        fill(&mut block.samples);
        let ptr = Box::into_raw(block);
        // SAFETY: Set up both addresses after relinquishing Box ownership.
        // WinMM may complete synchronously inside waveOutWrite.
        unsafe {
            let h = &raw mut (*ptr).header;
            (*h).lpData = (&raw mut (*ptr).samples).cast();
            (*h).dwBufferLength = (SAMPLES * size_of::<i16>()) as u32;
            if waveOutPrepareHeader(self.device, h, SIZE) != 0 {
                drop(Box::from_raw(ptr));
                return None;
            }
            self.queued.push_back(NonNull::new_unchecked(ptr));
            if waveOutWrite(self.device, h, SIZE) != 0 {
                // Prepared but never submitted. No completion is coming.
                (*ptr).done.store(true, Ordering::Release);
                return None;
            }
        }
        Some(())
    }

    pub(super) fn reap(&mut self) -> Option<()> {
        while let Some(&block) = self.queued.front() {
            let ptr = block.as_ptr();
            // SAFETY: Only the completion flag is shared. Don't touch the
            // header or samples until WinMM has returned the block.
            unsafe {
                if !(*ptr).done.load(Ordering::Acquire) {
                    break;
                }
                if waveOutUnprepareHeader(self.device, &raw mut (*ptr).header, SIZE) != 0 {
                    return None;
                }
                self.queued.pop_front();
                drop(Box::from_raw(ptr));
            }
        }
        Some(())
    }

    pub(super) fn reset(&mut self) -> Option<()> {
        if unsafe { waveOutReset(self.device) } != 0 {
            return None;
        }
        // Give callbacks already in transit time to return. This never
        // stalls simulation, including when an audio device disappears.
        let start = Instant::now();
        loop {
            self.reap()?;
            if self.queued.is_empty() {
                return Some(());
            }
            if start.elapsed() >= Duration::from_millis(100) {
                return None;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        // If a broken driver still owns any buffers, leave their raw
        // allocations intact until process exit (at most two blocks).
        let _ = self.reset();
        unsafe {
            waveOutClose(self.device);
        }
    }
}

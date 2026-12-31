//! Private sound effects. The mixer and its device are local to this
//! process. Driver calls never run inside a simulation tick.
use super::output::Output;
use parking_lot::Mutex;
use scmod_script::{Cue, Mixer, Sounds};
use std::{
    sync::{
        Arc,
        mpsc::{self, Receiver, RecvTimeoutError, SyncSender},
    },
    time::Duration,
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

fn play(state: Arc<Mutex<Local>>, rx: Receiver<()>) -> Option<()> {
    if rx.recv().is_err() {
        return Some(());
    }
    let mut out = Output::open()?;
    let mut reported = false;
    loop {
        out.reap()?;
        while out.in_flight() < 2 && state.lock().voices.playing() {
            out.write(|samples| {
                let mut s = state.lock();
                let level = s.volume;
                s.voices.mix(samples, level);
            })?;
            if !reported {
                info!("SCMOD_SCRIPT cue output");
                reported = true;
            }
        }
        if out.in_flight() == 0 {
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

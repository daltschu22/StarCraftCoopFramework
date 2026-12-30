//! Local-only mixer for the shared client. Playback is deliberately
//! separate from the model that chooses the timing of the next cue.
use super::{Clip, Cue, Sounds};
use std::sync::Arc;

pub const MIX_RATE: u32 = 48000;
const VOICES: usize = 8;

struct Voice {
    name: String,
    clip: Arc<Clip>,
    gain: i32,
    phase: u64,
}
#[derive(Default)]
pub struct Mixer {
    voices: Vec<Voice>,
}
impl Mixer {
    pub fn playing(&self) -> bool {
        !self.voices.is_empty()
    }
    pub fn update(&mut self, sounds: &Sounds, cues: &[Cue], slot: u8) {
        for cue in cues {
            let (name, owner, gain) = match cue {
                Cue::Game { .. } => continue,
                Cue::Play {
                    name,
                    owner,
                    volume,
                } => (name, owner, *volume),
                Cue::Stop { name, owner } => (name, owner, 0),
            };
            if owner.is_some_and(|p| p != slot) {
                continue;
            }
            self.voices.retain(|v| &v.name != name);
            if gain == 0 {
                continue;
            }
            if let Some(clip) = sounds.get(name) {
                if self.voices.len() == VOICES {
                    self.voices.remove(0);
                }
                self.voices.push(Voice {
                    name: name.clone(),
                    clip: clip.clone(),
                    gain: i32::from(gain.min(100)),
                    phase: 0,
                })
            }
        }
    }

    /// Stereo i16 at 48 kHz. Resample each file using its channel layout
    /// and clock. Clamp the mix once, without changing any device settings.
    pub fn mix(&mut self, out: &mut [i16], volume: u8) {
        out.fill(0);
        for frame in out.as_chunks_mut::<2>().0 {
            let mut pair = [0i32; 2];
            for v in &mut self.voices {
                let clip = &v.clip;
                let rate = u64::from(MIX_RATE);
                let index = (v.phase / rate) as usize * clip.channels;
                if index >= clip.samples.len() {
                    continue;
                }
                let t = (v.phase % rate) as i32;
                for (ch, dest) in pair.iter_mut().enumerate() {
                    let i = index + ch.min(clip.channels - 1);
                    let a = i32::from(clip.samples[i]);
                    let b = clip
                        .samples
                        .get(i + clip.channels)
                        .copied()
                        .map(i32::from)
                        .unwrap_or(a);
                    *dest += ((a * (MIX_RATE as i32 - t) + b * t) / MIX_RATE as i32) * v.gain / 100;
                }
                v.phase += u64::from(clip.rate);
            }
            for (dest, s) in frame.iter_mut().zip(pair) {
                *dest = (s * i32::from(volume.min(100)) / 100)
                    .clamp(i16::MIN.into(), i16::MAX.into()) as i16;
            }
        }
        self.voices.retain(|v| {
            (v.phase / u64::from(MIX_RATE)) as usize * v.clip.channels < v.clip.samples.len()
        });
    }
}

//! Audio is presentation only. Both players decode the same declared files
//! before the first tick. The Lua API returns a deterministic length and
//! cannot observe device, mixer, player volume or playback state.
use super::{Context, Effects, asset_name, number};
use mlua::{Error, Result, Scope, Table, Value};
use serde::Serialize;
use std::{cell::RefCell, collections::BTreeMap, io::Cursor, sync::Arc};
use symphonia::core::{
    audio::SampleBuffer,
    codecs::{CODEC_TYPE_VORBIS, DecoderOptions},
    errors::Error as DecodeError,
    formats::FormatOptions,
    io::MediaSourceStream,
    meta::MetadataOptions,
    probe::Hint,
};

pub const SOUND_PREFIX: &str = "scmod/sound/";
pub const MAX_SOUND_BYTES: usize = 16 * 1024 * 1024;
const MAX_SAMPLES: usize = 64 * 1024 * 1024;

#[derive(Debug)]
pub struct Clip {
    pub samples: Vec<i16>,
    pub rate: u32,
    pub channels: usize,
    pub frames: u32,
}
pub type Sounds = BTreeMap<String, Arc<Clip>>;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub enum Cue {
    Game {
        id: u16,
        point: Option<[i32; 2]>,
    },
    Play {
        name: String,
        volume: u8,
        owner: Option<u8>,
    },
    Stop {
        name: String,
        owner: Option<u8>,
    },
}

fn stream_length(bytes: &[u8]) -> Option<usize> {
    // One complete Ogg logical stream. Its final granule is the exact
    // sample count. Never derive a duration from the file's byte size.
    let mut p = 0;
    let mut index = 0;
    let mut serial = None;
    while p < bytes.len() {
        let h = bytes.get(p..p + 27)?;
        if &h[..5] != b"OggS\0" || (h[5] & 2 != 0) != (index == 0) {
            return None;
        }
        if *serial.get_or_insert(&h[14..18]) != &h[14..18]
            || u32::from_le_bytes(h[18..22].try_into().ok()?) != index
        {
            return None;
        }
        index += 1;
        let count = usize::from(h[26]);
        let lacing = bytes.get(p + 27..p + 27 + count)?;
        p += 27 + count + lacing.iter().map(|v| usize::from(*v)).sum::<usize>();
        if h[5] & 4 != 0 && p == bytes.len() {
            return usize::try_from(u64::from_le_bytes(h[6..14].try_into().ok()?)).ok();
        }
    }
    None
}

fn decode(bytes: &[u8], ogg: bool, remaining: usize) -> Option<Clip> {
    if bytes.is_empty() || bytes.len() > MAX_SOUND_BYTES {
        return None;
    }
    let granule = if ogg {
        Some(stream_length(bytes)?)
    } else {
        if bytes.get(..4)? != b"RIFF"
            || bytes.get(8..12)? != b"WAVE"
            || u32::from_le_bytes(bytes.get(4..8)?.try_into().ok()?) as usize + 8 != bytes.len()
        {
            return None;
        }
        None
    };
    let source = MediaSourceStream::new(Box::new(Cursor::new(bytes.to_vec())), Default::default());
    let mut hint = Hint::new();
    hint.with_extension(if ogg { "ogg" } else { "wav" });
    let opts = FormatOptions {
        enable_gapless: true,
        ..Default::default()
    };
    let mut format = symphonia::default::get_probe()
        .format(&hint, source, &opts, &MetadataOptions::default())
        .ok()?
        .format;
    if format.tracks().len() != 1 {
        return None;
    }
    let track = format.default_track()?;
    let id = track.id;
    let params = &track.codec_params;
    if (params.codec == CODEC_TYPE_VORBIS) != ogg {
        return None;
    }
    let channels = params.channels?.count();
    let rate = params.sample_rate?;
    if !(1..=2).contains(&channels) || !(8000..=48000).contains(&rate) {
        return None;
    }
    let limit = remaining.min(rate as usize * channels * 120);
    let count = granule
        .or_else(|| params.n_frames.and_then(|v| usize::try_from(v).ok()))?
        .checked_mul(channels)?;
    if count == 0 || count > limit {
        return None;
    }
    let mut decoder = symphonia::default::get_codecs()
        .make(params, &DecoderOptions::default())
        .ok()?;
    let mut samples = Vec::with_capacity(count);
    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(DecodeError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            _ => return None,
        };
        if packet.track_id() != id {
            return None;
        }
        let buf = decoder.decode(&packet).ok()?;
        let spec = *buf.spec();
        if spec.rate != rate || spec.channels.count() != channels || buf.capacity() > 65536 {
            return None;
        }
        let mut interleaved = SampleBuffer::<i16>::new(buf.capacity() as u64, spec);
        interleaved.copy_interleaved_ref(buf);
        if samples.len() + interleaved.len() > count + if ogg { 8192 * channels } else { 0 } {
            return None;
        }
        samples.extend_from_slice(interleaved.samples());
    }
    if samples.len() < count {
        return None;
    }
    samples.truncate(count);
    let frames = (count as u64 * 1000).div_ceil(u64::from(rate) * channels as u64 * 42) as u32;
    Some(Clip {
        samples,
        rate,
        channels,
        frames,
    })
}
pub(super) fn load<B: AsRef<[u8]>>(
    names: Vec<String>,
    mut lookup: impl FnMut(&str) -> Option<B>,
) -> Result<Sounds> {
    let mut out = Sounds::new();
    let mut remaining = MAX_SAMPLES;
    let mut encoded = 128 * 1024 * 1024usize;
    if names.len() > 128 {
        return Err(Error::runtime("Declare at most 128 sound files"));
    }
    for name in names {
        if !(asset_name(&name, ".wav") || asset_name(&name, ".ogg")) || out.contains_key(&name) {
            return Err(Error::runtime(
                "Use distinct lowercase .wav or .ogg sound names",
            ));
        }
        let bytes = lookup(&format!("{SOUND_PREFIX}{name}"))
            .ok_or_else(|| Error::runtime(format!("Missing sound assets/{SOUND_PREFIX}{name}")))?;
        let data = bytes.as_ref();
        encoded = encoded
            .checked_sub(data.len())
            .ok_or_else(|| Error::runtime("Sound data limit exceeded"))?;
        let clip = std::panic::catch_unwind(|| decode(data, name.ends_with(".ogg"), remaining))
            .ok()
            .flatten()
            .ok_or_else(|| {
                Error::runtime(format!("Invalid, unsupported or oversized sound {name}"))
            })?;
        remaining -= clip.samples.len();
        out.insert(name, Arc::new(clip));
    }
    Ok(out)
}

fn declared(value: Value, sounds: &Sounds) -> Result<String> {
    if let Value::String(s) = value
        && s.as_bytes().len() <= 68
        && sounds.contains_key(&*s.to_str()?)
    {
        return Ok(s.to_str()?.to_string());
    }
    Err(Error::runtime("Expected a declared sound filename"))
}
fn request(e: &mut Effects, cue: Cue) -> Result<()> {
    if e.cues.len() >= 16 {
        return Err(Error::runtime("Too many sounds in one frame"));
    }
    e.cues.push(cue);
    Ok(())
}

pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    game: &Table,
    ui: &Table,
    info: &'s Context,
    sounds: &'s Sounds,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    game.set(
        "sound",
        scope.create_function(|_, (id, x, y): (Value, Value, Value)| {
            let id = number(id, 1, 1143, "original sound ID")? as u16;
            let point = if x.is_nil() && y.is_nil() {
                None
            } else {
                Some([
                    number(x, 0, i64::from(info.width) - 1, "map x")? as i32,
                    number(y, 0, i64::from(info.height) - 1, "map y")? as i32,
                ])
            };
            request(&mut effects.borrow_mut(), Cue::Game { id, point })
        })?,
    )?;
    ui.set(
        "sound_frames",
        scope.create_function(|_, name| Ok(sounds[&declared(name, sounds)?].frames))?,
    )?;
    ui.set(
        "sound",
        scope.create_function(|_, (v, level): (Value, Value)| {
            let name = declared(v, sounds)?;
            let volume = if level.is_nil() {
                100
            } else {
                number(level, 0, 100, "volume")? as u8
            };
            let mut e = effects.borrow_mut();
            let owner = e.owner;
            request(
                &mut e,
                Cue::Play {
                    name,
                    volume,
                    owner,
                },
            )
        })?,
    )?;
    ui.set(
        "stop_sound",
        scope.create_function(|_, value| {
            let name = declared(value, sounds)?;
            let mut e = effects.borrow_mut();
            let owner = e.owner;
            request(&mut e, Cue::Stop { name, owner })
        })?,
    )
}

//! Image names come from a closed list in the script document. Lua has
//! no I/O and cannot add new files to the list at runtime.
use super::{Draw, Effects, coord, number};
use mlua::{Error, Result, Scope, Table, Value};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::io::Cursor;

pub const MAX_IMAGES: usize = 64;
pub const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;
pub const IMAGE_PREFIX: &str = "scmod/ui/";
const MAX_PIXELS: usize = 16 * 1024 * 1024;

pub type Images = BTreeMap<String, Pixels>;
pub(super) type Sizes = BTreeMap<String, [u32; 2]>;

pub struct Pixels {
    pub size: [u32; 2],
    pub rgba: Vec<u8>,
}

pub fn image_name(name: &str) -> bool {
    name.len() <= 80
        && name.strip_suffix(".png").is_some_and(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-')
        })
}

fn decode(data: &[u8], remaining: &mut usize) -> Result<Pixels> {
    if data.is_empty() || data.len() > MAX_IMAGE_BYTES {
        return Err(Error::runtime("Expected a PNG up to 16 MiB"));
    }
    let mut decoder = png::Decoder::new_with_limits(
        Cursor::new(data),
        png::Limits {
            bytes: 32 * 1024 * 1024,
        },
    );
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let header = decoder.read_header_info().map_err(Error::external)?;
    let (w, h) = (header.width, header.height);
    if !(1..=2048).contains(&w) || !(1..=2048).contains(&h) {
        return Err(Error::runtime(
            "Expected image dimensions from 1 to 2048 pixels",
        ));
    }
    let pixels = (w * h) as usize;
    *remaining = remaining
        .checked_sub(pixels)
        .ok_or_else(|| Error::runtime("Image pixel budget exceeded"))?;
    let mut reader = decoder.read_info().map_err(Error::external)?;
    if reader.info().animation_control.is_some() {
        return Err(Error::runtime("Use a single PNG or a sprite sheet"));
    }
    let len = reader
        .output_buffer_size()
        .filter(|n| *n <= pixels * 4)
        .ok_or_else(|| Error::runtime("Invalid image buffer size"))?;
    let mut data = vec![0; len];
    let frame = reader.next_frame(&mut data).map_err(Error::external)?;
    reader.finish().map_err(Error::external)?;
    if frame.width != w
        || frame.height != h
        || frame.bit_depth != png::BitDepth::Eight
        || frame.buffer_size() != len
        || len != pixels * frame.color_type.samples()
    {
        return Err(Error::runtime("Invalid image layout"));
    }
    use png::ColorType::*;
    let rgba = match frame.color_type {
        Rgba => data,
        Rgb => data
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        Grayscale => data.iter().flat_map(|&p| [p, p, p, 255]).collect(),
        GrayscaleAlpha => data
            .as_chunks::<2>()
            .0
            .iter()
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        Indexed => return Err(Error::runtime("Unexpanded PNG palette")),
    };
    Ok(Pixels { size: [w, h], rgba })
}

pub(super) fn load<B: AsRef<[u8]>>(
    names: Vec<String>,
    mut lookup: impl FnMut(&str) -> Option<B>,
) -> Result<Images> {
    if names.len() > MAX_IMAGES {
        return Err(Error::runtime("Use at most 64 images"));
    }
    let mut result = Images::new();
    let mut remaining = MAX_PIXELS;
    let mut bytes = 64 * 1024 * 1024usize;
    for name in names {
        if !image_name(&name) || result.contains_key(&name) {
            return Err(Error::runtime("Invalid or duplicate image name"));
        }
        let key = format!("{IMAGE_PREFIX}{name}");
        let data = lookup(&key).ok_or_else(|| Error::runtime(format!("Missing image {key}")))?;
        bytes = bytes
            .checked_sub(data.as_ref().len())
            .ok_or_else(|| Error::runtime("Use at most 64 MiB of PNG files"))?;
        let image = decode(data.as_ref(), &mut remaining)
            .map_err(|e| Error::runtime(format!("{key}: {e}")))?;
        result.insert(name, image);
    }
    Ok(result)
}

fn lookup(value: Value, sizes: &Sizes) -> Result<(String, [u32; 2])> {
    if let Value::String(s) = value
        && s.as_bytes().len() <= 80
    {
        let key = s.to_str()?;
        if let Some((name, size)) = sizes.get_key_value(&*key) {
            return Ok((name.clone(), *size));
        }
        if image_name(&key) {
            return Err(Error::runtime(format!(
                "Expected a declared PNG name from scmod/ui/. Missing assets/{IMAGE_PREFIX}{key}"
            )));
        }
    }
    Err(Error::runtime(
        "Expected a declared PNG name from scmod/ui/",
    ))
}

pub(super) fn cell(
    name: Value,
    sizes: &Sizes,
    cols: Value,
    rows: Value,
    frame: Value,
) -> Result<(String, u32, u32, u32)> {
    let (name, [width, height]) = lookup(name, sizes)?;
    let (columns, rows, frame) = if cols.is_nil() && rows.is_nil() && frame.is_nil() {
        (1, 1, 0)
    } else {
        let c = number(cols, 1, width.into(), "sheet columns")? as u32;
        let r = number(rows, 1, height.into(), "sheet rows")? as u32;
        if width % c != 0 || height % r != 0 {
            return Err(Error::runtime("The sheet must divide into whole pixels"));
        }
        (
            c,
            r,
            number(frame, 0, (c * r - 1).into(), "sheet frame")? as u32,
        )
    };
    Ok((name, columns, rows, frame))
}
pub(super) fn bind<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    ui: &Table,
    sizes: &'s Sizes,
    effects: &'s RefCell<Effects>,
    hud: bool,
) -> Result<()> {
    ui.set(
        "image_size",
        scope.create_function(|_, name: Value| {
            let (_, [w, h]) = lookup(name, sizes)?;
            Ok((w, h))
        })?,
    )?;
    ui.set(
        "image",
        scope.create_function(
            move |_,
                  (name, x, y, w, h, cols, rows, frame, tint): (
                Value,
                Value,
                Value,
                Value,
                Value,
                Value,
                Value,
                Value,
                Value,
            )| {
                let (name, columns, rows, frame) = cell(name, sizes, cols, rows, frame)?;
                let rgba = if tint.is_nil() {
                    u32::MAX
                } else if hud {
                    super::color(tint)?
                } else {
                    return Err(Error::runtime("Image tint needs the hud capability"));
                };
                effects.borrow_mut().draw(Draw::Image {
                    name,
                    x: coord(x)?,
                    y: coord(y)?,
                    w: number(w, 1, 4096, "width")? as i32,
                    h: number(h, 1, 4096, "height")? as i32,
                    columns,
                    rows,
                    frame,
                    rgba,
                })
            },
        )?,
    )?;
    Ok(())
}

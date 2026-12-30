//! Only the drawing thread uploads textures. Lua and simulation state
//! never see a graphics handle, a viewport or the local display settings.
use egui::{ColorImage, Context, Rect, TextureHandle, TextureId, TextureOptions, pos2};
use parking_lot::Mutex;
use scmod_script::{Images, Pixels};
use std::collections::BTreeMap;

enum Picture {
    Pending(Pixels),
    Loaded {
        texture: TextureHandle,
        first: Option<u32>,
    },
}

static IMAGES: Mutex<BTreeMap<String, Picture>> = Mutex::new(BTreeMap::new());

pub(super) fn prepare(images: Images) {
    *IMAGES.lock() = images
        .into_iter()
        .map(|(k, v)| (k, Picture::Pending(v)))
        .collect();
}

pub(super) fn texture(
    ctx: &Context,
    name: &str,
    columns: u32,
    rows: u32,
    frame: u32,
) -> Option<(TextureId, Rect)> {
    let mut images = IMAGES.lock();
    let picture = images.get_mut(name)?;
    if let Picture::Pending(p) = picture {
        let size = p.size.map(|v| v as usize);
        let image = ColorImage::from_rgba_unmultiplied(size, &p.rgba);
        let texture = ctx.load_texture(format!("scmod/ui/{name}"), image, TextureOptions::LINEAR);
        info!("SCMOD_SCRIPT texture {}x{} cell={frame}", size[0], size[1]);
        *picture = Picture::Loaded {
            texture,
            first: Some(frame),
        };
    }
    let Picture::Loaded { texture, first } = picture else {
        return None;
    };
    if first.is_some_and(|f| f != frame) {
        info!("SCMOD_SCRIPT animated cell={frame}");
        *first = None;
    }
    // Keep the bilinear sample inside this cell at the edges of an atlas.
    let [width, height] = texture.size();
    let cell = |index: u32, count: u32, extent: usize| {
        let span = (extent as u32 / count) as f32;
        let start = span * index as f32;
        (
            (start + 0.5) / extent as f32,
            (start + span - 0.5) / extent as f32,
        )
    };
    let (x, x2) = cell(frame % columns, columns, width);
    let (y, y2) = cell(frame / columns, rows, height);
    Some((texture.id(), Rect::from_min_max(pos2(x, y), pos2(x2, y2))))
}

//! Offline PNG output. Run the same egui layout, projection, clip and atlas
//! sampling as the client, then composite its triangles on a transparent canvas.
use egui::{
    ColorImage, Context, ImageData, Pos2, RawInput, Rect, TextureOptions,
    epaint::{Primitive, Vertex},
    pos2, vec2,
};
use scmod_script::{
    Draw, Images,
    render::{self, View},
};
use std::{collections::BTreeMap, fs::OpenOptions, io::Write, path::Path};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Default)]
pub struct Preview<'a> {
    pub path: Option<&'a str>,
    pub slot: Option<u8>,
    pub size: Option<[u32; 2]>,
    pub camera: Option<[u32; 3]>,
}
pub fn parse<const N: usize>(s: &str, sep: char) -> Result<[u32; N]> {
    let list = s
        .split(sep)
        .map(str::parse)
        .collect::<std::result::Result<Vec<u32>, _>>()?;
    list.try_into()
        .map_err(|_| "Unexpected number of dimensions".into())
}
impl Preview<'_> {
    pub fn render(
        &self,
        info: &scmod_script::Context,
        images: &Images,
        commands: &[Draw],
    ) -> Result<()> {
        let Some(file) = self.path else { return Ok(()) };
        let [w, h] = self.size.unwrap_or([1280, 720]);
        let slot = self.slot.unwrap_or(info.humans[0]);
        if !(320..=4096).contains(&w) || !(180..=2160).contains(&h) || !(1..=8).contains(&slot) {
            return Err("Use a 320x180 to 4096x2160 preview and a player from 1 to 8".into());
        }
        let file = Path::new(file);
        if file.exists()
            || file
                .extension()
                .is_none_or(|e| !e.eq_ignore_ascii_case("png"))
        {
            return Err("Choose a new PNG for --draw".into());
        }
        let [left, top, width] = self.camera.unwrap_or([0, 0, 960]);
        if !(128..=16384).contains(&width) || left >= info.width.into() || top >= info.height.into()
        {
            return Err("Invalid --camera LEFT,TOP,WIDTH in map pixels".into());
        }
        let screen = Rect::from_min_size(Pos2::ZERO, vec2(w as f32, h as f32));
        let view = View::camera(
            screen,
            [left, top, width, width * h / w],
            (info.width.into(), info.height.into()),
            None,
        );
        let ctx = Context::default();
        let mut textures = BTreeMap::new();
        let mut output = ctx.run_ui(
            RawInput {
                screen_rect: Some(screen),
                time: Some(0.),
                ..Default::default()
            },
            |_| {
                render::paint(
                    &ctx,
                    commands,
                    slot,
                    view,
                    |_, _| true,
                    |_| true,
                    |ctx, name, columns, rows, frame| {
                        let pixels = images.get(name)?;
                        let handle = textures.entry(name.to_owned()).or_insert_with(|| {
                            ctx.load_texture(
                                name,
                                ColorImage::from_rgba_unmultiplied(
                                    pixels.size.map(|v| v as usize),
                                    &pixels.rgba,
                                ),
                                TextureOptions::LINEAR,
                            )
                        });
                        Some((
                            handle.id(),
                            render::cell_uv(handle.size(), columns, rows, frame),
                        ))
                    },
                );
            },
        );
        let mut atlas = BTreeMap::new();
        let updates = std::mem::take(&mut output.textures_delta.set);
        output.textures_delta.clear();
        for (id, changes) in updates {
            for delta in changes {
                let ImageData::Color(data) = delta.image;
                if let Some([x, y]) = delta.pos {
                    let image: &mut ColorImage =
                        atlas.get_mut(&id).ok_or("Missing texture for update")?;
                    for (i, row) in data.pixels.chunks_exact(data.width()).enumerate() {
                        let start = (y + i) * image.width() + x;
                        image.pixels[start..start + row.len()].copy_from_slice(row);
                    }
                } else {
                    atlas.insert(id, (*data).clone());
                }
            }
        }
        let mut canvas = Canvas {
            pixels: vec![[0; 4]; (w * h) as usize],
            width: w as usize,
            budget: 160_000_000,
        };
        for item in ctx.tessellate(output.shapes, output.pixels_per_point) {
            let Primitive::Mesh(mesh) = item.primitive else {
                continue;
            };
            let image = atlas.get(&mesh.texture_id).ok_or("Missing texture")?;
            for tri in mesh.indices.as_chunks::<3>().0 {
                canvas.triangle(
                    tri.map(|i| mesh.vertices[i as usize]),
                    image,
                    item.clip_rect.intersect(screen),
                )?;
            }
        }
        let mut bytes = vec![];
        let mut encoder = png::Encoder::new(&mut bytes, w, h);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header()?;
        for p in &mut canvas.pixels {
            let a = u32::from(p[3]);
            if a > 0 && a < 255 {
                for v in &mut p[..3] {
                    *v = ((u32::from(*v) * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }
        writer.write_image_data(canvas.pixels.as_flattened())?;
        writer.finish()?;
        OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(file)?
            .write_all(&bytes)?;
        Ok(())
    }
}

struct Canvas {
    pixels: Vec<[u8; 4]>,
    width: usize,
    budget: usize,
}
fn edge(a: Pos2, b: Pos2, p: Pos2) -> f32 {
    (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
}
fn covered(a: Pos2, b: Pos2, d: f32) -> bool {
    d > 0. || (d == 0. && (a.y > b.y || (a.y == b.y && a.x < b.x)))
}
impl Canvas {
    fn triangle(
        &mut self,
        [a, mut b, mut c]: [Vertex; 3],
        image: &ColorImage,
        clip: Rect,
    ) -> Result<()> {
        let area = edge(a.pos, b.pos, c.pos);
        if area.abs() < 0.000001 {
            return Ok(());
        }
        if area < 0. {
            std::mem::swap(&mut b, &mut c)
        }
        let bounds = Rect::from_min_max(a.pos.min(b.pos).min(c.pos), a.pos.max(b.pos).max(c.pos))
            .intersect(clip);
        if !bounds.is_positive() {
            return Ok(());
        }
        let xs = bounds.min.x.floor() as usize..bounds.max.x.ceil() as usize;
        let ys = bounds.min.y.floor() as usize..bounds.max.y.ceil() as usize;
        self.budget = self
            .budget
            .checked_sub(xs.len() * ys.len())
            .ok_or("PNG overdraw limit reached")?;
        let colors = [a, b, c].map(|v| v.color.to_array().map(f32::from));
        for y in ys {
            for x in xs.clone() {
                let p = pos2(x as f32 + 0.5, y as f32 + 0.5);
                let da = edge(b.pos, c.pos, p);
                let db = edge(c.pos, a.pos, p);
                let dc = edge(a.pos, b.pos, p);
                if !(covered(b.pos, c.pos, da)
                    && covered(c.pos, a.pos, db)
                    && covered(a.pos, b.pos, dc))
                {
                    continue;
                }
                let [u, v, w] = [da, db, dc].map(|d| d / area.abs());
                let tex = sample(
                    image,
                    a.uv.x * u + b.uv.x * v + c.uv.x * w,
                    a.uv.y * u + b.uv.y * v + c.uv.y * w,
                );
                let tint = |k: usize| {
                    (u * colors[0][k] + v * colors[1][k] + w * colors[2][k]) * tex[k] / 255.
                };
                let dst = &mut self.pixels[y * self.width + x];
                let keep = 1. - tint(3) / 255.;
                for (k, d) in dst.iter_mut().enumerate() {
                    *d = (tint(k) + f32::from(*d) * keep).round() as u8;
                }
            }
        }
        Ok(())
    }
}
fn sample(img: &ColorImage, u: f32, v: f32) -> [f32; 4] {
    let x = (u * img.width() as f32 - 0.5).clamp(0., (img.width() - 1) as f32);
    let y = (v * img.height() as f32 - 0.5).clamp(0., (img.height() - 1) as f32);
    let row = |r: usize| {
        let a = img[(x as usize, r)].to_array();
        let b = img[(x.ceil() as usize, r)].to_array();
        std::array::from_fn::<_, 4, _>(|k| {
            f32::from(a[k]) * (1. - x.fract()) + f32::from(b[k]) * x.fract()
        })
    };
    let a = row(y as usize);
    let b = row(y.ceil() as usize);
    std::array::from_fn(|k| a[k] * (1. - y.fract()) + b[k] * y.fract())
}

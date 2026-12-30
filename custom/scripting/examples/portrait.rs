//! Generate the original four-frame radio operator used in the HUD example.
//! This file runs only in the author tool. A pack can use any suitable PNG.
use std::fs::OpenOptions;

fn pixel(x: i32, y: i32, frame: i32) -> u32 {
    // A small service robot with an amber shell, a dark visor and a headset.
    let r = |l, t, h, b| (l..=h).contains(&x) && (t..=b).contains(&y);
    const INK: u32 = 0x091721ff;
    const DARK: u32 = 0x1d3243ff;
    const STEEL: u32 = 0x415e70ff;
    const LIGHT: u32 = 0x8fb4c6ff;
    const AMBER: u32 = 0xf49a35ff;
    const SUN: u32 = 0xffd477ff;
    const RUST: u32 = 0x9a4c27ff;
    const TEAL: u32 = 0x67f5d6ff;
    if r(24, 0, 26, 2) {
        return if frame == 2 { SUN } else { TEAL };
    }
    if r(25, 3, 25, 8) {
        return LIGHT;
    }
    if r(12, 4, 19, 6) && x + y >= 17 && x - y <= 14 {
        return STEEL;
    }
    let d = (x - 16).abs();
    if (5..=24).contains(&y) && d <= 10 && d - y <= 2 && d + y <= 31 {
        if r(9, 11, 24, 19) && !([9, 24].contains(&x) && [11, 19].contains(&y)) {
            if (r(12, 13, 14, 17) || r(20, 13, 22, 17)) && (frame != 3 || y == 16) {
                return if y == 13 { 0xe0fffaff } else { TEAL };
            }
            if r(10, 12, 23, 12) || r(10, 13, 10, 16) {
                return DARK;
            }
            return INK;
        }
        if r(13, 21, 20, 22) {
            if x % 2 == 0 && x <= [14, 16, 20, 18][frame as usize] {
                return TEAL;
            }
            return DARK;
        }
        if d == 10 || y == 24 || d + y == 31 || d - y == 2 {
            return INK;
        }
        if d == 9 || y == 23 || x <= 9 {
            return RUST;
        }
        if y <= 7 || r(11, 8, 14, 8) || r(22, 9, 23, 9) {
            return SUN;
        }
        return AMBER;
    }
    if r(3, 11, 5, 19) || r(27, 11, 29, 19) {
        return if y == 11 { LIGHT } else { STEEL };
    }
    if r(2, 13, 2, 17) || r(30, 13, 30, 17) {
        return AMBER;
    }
    if r(4, 20, 4, 22) || r(5, 23, 9, 23) {
        return LIGHT;
    }
    if r(8, 22, 11, 23) {
        return TEAL;
    }
    if r(12, 25, 20, 26) {
        return STEEL;
    }
    if y >= 27 && d <= 10 + (y - 27) {
        if d < 6 {
            return if y == 27 { INK } else { DARK };
        }
        if y <= 28 {
            return SUN;
        }
        if d > 10 {
            return STEEL;
        }
        return AMBER;
    }
    0
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args_os()
        .nth(1)
        .ok_or("Pass a new operator.png path")?;
    let mut bytes = Vec::new();
    for y in 0..32 {
        for x in 0..128 {
            bytes.extend_from_slice(&pixel(x % 32, y, x / 32).to_be_bytes());
        }
    }
    let file = OpenOptions::new().write(true).create_new(true).open(path)?;
    let mut png = png::Encoder::new(file, 128, 32);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    let mut writer = png.write_header()?;
    writer.write_image_data(&bytes)?;
    writer.finish()?;
    Ok(())
}

//! HUD commands are laid out at display time. Map primitives contain only
//! simulation coordinates. Neither the viewport nor local visibility enters Lua.
use super::{Draw, Effects, color, coord, images, number, slot};
use mlua::{Error, Result, Scope, Table, Value};
use serde::Serialize;
use std::cell::{Cell, RefCell};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Serialize)]
pub enum Anchor {
    Left,
    Right,
    Top,
    Bottom,
    #[default]
    Center,
}
impl Anchor {
    // Returns x/y and a uniform scale for a fixed 1280 by 720 canvas.
    pub fn canvas(self, w: f32, h: f32) -> (f32, f32, f32) {
        let s = (w / 1280.).min(h / 720.);
        let dx = (w - 1280. * s).max(0.);
        let dy = (h - 720. * s).max(0.);
        (
            match self {
                Self::Left => 0.,
                Self::Right => dx,
                _ => dx / 2.,
            },
            match self {
                Self::Top => 0.,
                Self::Bottom => dy,
                _ => dy / 2.,
            },
            s,
        )
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Align {
    Left,
    Center,
    Right,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
    pub up: i32,
}
impl Point {
    fn new(x: Value, y: Value, up: Value) -> Result<Self> {
        Ok(Self {
            x: number(x, -4096, 20480, "map x")? as i32,
            y: number(y, -4096, 20480, "map y")? as i32,
            up: number(up, -1024, 1024, "height above ground")? as i32,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub enum Mark {
    Line {
        end: Point,
        width: i32,
        rgba: u32,
    },
    Image {
        name: String,
        w: i32,
        h: i32,
        columns: u32,
        rows: u32,
        frame: u32,
        rgba: u32,
    },
    Text {
        text: String,
        size: i32,
        rgba: u32,
    },
    Circle {
        radius: i32,
        share: u8,
        width: i32,
        rgba: u32,
    },
}

fn string(v: Value, limit: usize, wrap: bool) -> Result<String> {
    if let Value::String(s) = v
        && s.as_bytes().len() <= limit
        && !s
            .to_str()?
            .chars()
            .any(|c| c.is_control() && !(wrap && c == '\n'))
    {
        return Ok(s.to_str()?.to_owned());
    }
    Err(Error::runtime("Expected bounded UTF-8 text"))
}

pub(super) fn hud<'s, 'e: 's>(
    scope: &'s Scope<'s, 'e>,
    ui: &Table,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    ui.set(
        "only",
        scope.create_function(|_, v: Value| {
            let p = if v.is_nil() { None } else { Some(slot(v)?) };
            let mut e = effects.borrow_mut();
            e.owner = p;
            e.draw(Draw::Only(p))
        })?,
    )?;
    ui.set(
        "anchor",
        scope.create_function(|_, v: Value| {
            let side = match string(v, 8, false)?.as_str() {
                "left" => Anchor::Left,
                "right" => Anchor::Right,
                "top" => Anchor::Top,
                "bottom" => Anchor::Bottom,
                "center" => Anchor::Center,
                _ => {
                    return Err(Error::runtime(
                        "Expected left, right, top, bottom or center",
                    ));
                }
            };
            effects.borrow_mut().draw(Draw::Anchor(side))
        })?,
    )?;
    ui.set("text_box",scope.create_function(|_,(x,y,w,size,c,text,align):(Value,Value,Value,Value,Value,Value,Value)|{
        let align=if align.is_nil(){Align::Left}else{match string(align,8,false)?.as_str(){
            "left"=>Align::Left,"center"=>Align::Center,"right"=>Align::Right,
            _=>return Err(Error::runtime("Expected left, center or right"))
        }};
        effects.borrow_mut().draw(Draw::TextBox{x:coord(x)?,y:coord(y)?,w:number(w,1,4096,"text width")? as i32,
            size:number(size,6,96,"text size")? as i32,rgba:color(c)?,text:string(text,2048,true)?,align})
    })?)?;
    Ok(())
}
pub(super) fn world<'s, 'e: 's>(
    lua: &mlua::Lua,
    scope: &'s Scope<'s, 'e>,
    ui: &Table,
    sizes: &'s images::Sizes,
    effects: &'s RefCell<Effects>,
) -> Result<()> {
    let world = lua.create_table()?;
    let fog = std::rc::Rc::new(Cell::new(true));
    let f = fog.clone();
    world.set(
        "fog",
        scope.create_function(move |_, v: Value| {
            let Value::Boolean(value) = v else {
                return Err(Error::runtime("Expected true or false for world fog"));
            };
            f.set(value);
            Ok(())
        })?,
    )?;
    let draw = move |p, mark| {
        effects.borrow_mut().draw(Draw::World {
            p,
            mark,
            fog: fog.get(),
        })
    };
    let draw = std::rc::Rc::new(draw);
    let line = draw.clone();
    world.set(
        "line",
        scope.create_function(move |_, (x, y, z, x2, y2, z2, width, c)| {
            line(
                Point::new(x, y, z)?,
                Mark::Line {
                    end: Point::new(x2, y2, z2)?,
                    width: number(width, 1, 128, "line width")? as i32,
                    rgba: color(c)?,
                },
            )
        })?,
    )?;
    let text = draw.clone();
    world.set(
        "text",
        scope.create_function(move |_, (x, y, z, size, c, s)| {
            text(
                Point::new(x, y, z)?,
                Mark::Text {
                    text: string(s, 512, false)?,
                    size: number(size, 4, 192, "map text size")? as i32,
                    rgba: color(c)?,
                },
            )
        })?,
    )?;
    let circle = draw.clone();
    world.set(
        "circle",
        scope.create_function(move |_, (x, y, z, r, width, c)| {
            circle(
                Point::new(x, y, z)?,
                Mark::Circle {
                    radius: number(r, 1, 4096, "radius")? as i32,
                    share: 100,
                    width: number(width, 0, 128, "circle width")? as i32,
                    rgba: color(c)?,
                },
            )
        })?,
    )?;
    let arc = draw.clone();
    world.set(
        "arc",
        scope.create_function(move |_, (x, y, z, r, share, width, c)| {
            arc(
                Point::new(x, y, z)?,
                Mark::Circle {
                    radius: number(r, 1, 4096, "radius")? as i32,
                    share: number(share, 0, 100, "arc percent")? as u8,
                    width: number(width, 1, 128, "arc width")? as i32,
                    rgba: color(c)?,
                },
            )
        })?,
    )?;
    world.set(
        "image",
        scope.create_function(
            move |_,
                  (name, x, y, z, w, h, cols, rows, frame, c): (
                Value,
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
                let (name, columns, rows, frame) = images::cell(name, sizes, cols, rows, frame)?;
                draw(
                    Point::new(x, y, z)?,
                    Mark::Image {
                        name,
                        columns,
                        rows,
                        frame,
                        w: number(w, 1, 4096, "image width")? as i32,
                        h: number(h, 1, 4096, "image height")? as i32,
                        rgba: if c.is_nil() { u32::MAX } else { color(c)? },
                    },
                )
            },
        )?,
    )?;
    ui.set("world", world)
}

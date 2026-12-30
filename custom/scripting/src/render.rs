//! Shared renderer for the game and PNG rehearsal. Simulation publishes
//! commands once, the viewer supplies camera and visibility on every draw.
use super::{Align, Anchor, Draw, Mark, Point};
use egui::{
    Align2, Color32, Context, FontId, LayerId, Order, Pos2, Rect, Stroke, TextureId, pos2, vec2,
};

pub fn cell_uv([width, height]: [usize; 2], columns: u32, rows: u32, frame: u32) -> Rect {
    // Keep bilinear samples inside a single atlas cell.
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
    Rect::from_min_max(pos2(x, y), pos2(x2, y2))
}

#[derive(Clone, Copy, Debug)]
pub struct View {
    pub screen: Rect,
    pub clip: Rect,
    pub scale: f32,
    left: f32,
    top: f32,
    map: (u32, u32),
}
impl View {
    pub fn camera(
        screen: Rect,
        [left, top, width, height]: [u32; 4],
        map: (u32, u32),
        console_top: Option<f32>,
    ) -> Self {
        let scale = screen.width() / width.max(1) as f32;
        let mut clip = screen;
        let fallback = screen.top() + screen.height() * 0.785;
        let bottom = console_top
            .filter(|&y| y > screen.center().y && y <= screen.bottom())
            .unwrap_or(fallback);
        clip.max.y = (screen.top() + height as f32 * scale)
            .min(bottom)
            .min(fallback);
        if width == 0 || height == 0 {
            clip = Rect::NOTHING
        }
        Self {
            screen,
            clip,
            scale,
            left: left as f32,
            top: top as f32,
            map,
        }
    }
    pub fn project(&self, p: Point) -> Pos2 {
        self.screen.min
            + vec2(p.x as f32 - self.left, p.y as f32 - p.up as f32 - self.top) * self.scale
    }
    pub fn ground(&self, pos: Pos2) -> Option<[u16; 2]> {
        if !self.clip.contains(pos) || self.scale <= 0. {
            return None;
        }
        let x = (pos.x - self.screen.left()) / self.scale + self.left;
        let y = (pos.y - self.screen.top()) / self.scale + self.top;
        (x >= 0. && y >= 0. && x < self.map.0 as f32 && y < self.map.1 as f32)
            .then_some([x as u16, y as u16])
    }
}

fn color(rgba: u32) -> Color32 {
    let [r, g, b, a] = rgba.to_be_bytes();
    Color32::from_rgba_unmultiplied(r, g, b, a)
}

pub fn paint(
    ctx: &Context,
    commands: &[Draw],
    slot: u8,
    view: View,
    visible: impl Fn(i32, i32) -> bool,
    available: impl Fn(Rect) -> bool,
    mut texture: impl FnMut(&Context, &str, u32, u32, u32) -> Option<(TextureId, Rect)>,
) -> Vec<Button> {
    let mut targets = vec![];
    let screen = view.screen;
    let hover = ctx.input(|i| i.pointer.hover_pos());
    if !screen.is_finite() || !screen.is_positive() {
        return targets;
    }
    let paint = ctx.layer_painter(LayerId::new(Order::Foreground, "scmod-script".into()));
    let map = paint.with_clip_rect(view.clip);
    let mut owner = None;
    // The world always sits below the HUD, independent of API call order.
    for command in commands {
        if let Draw::Only(p) = command {
            owner = *p;
            continue;
        }
        let Draw::World { p, mark, fog } = command else {
            continue;
        };
        if owner.is_some_and(|v| v != slot)
            || !view.clip.is_positive()
            || (*fog && !visible(p.x, p.y))
        {
            continue;
        }
        let a = view.project(*p);
        let s = view.scale;
        match mark {
            Mark::Line { end, width, rgba } => {
                if *fog && !visible(end.x, end.y) {
                    continue;
                }
                map.line_segment(
                    [a, view.project(*end)],
                    Stroke::new(*width as f32 * s, color(*rgba)),
                );
            }
            Mark::Text { size, rgba, text } => {
                map.text(
                    a,
                    Align2::CENTER_CENTER,
                    text,
                    FontId::proportional((*size as f32 * s).clamp(1., 256.)),
                    color(*rgba),
                );
            }
            Mark::Image {
                name,
                w,
                h,
                columns,
                rows,
                frame,
                rgba,
            } => {
                let rect = Rect::from_center_size(a, vec2(*w as f32, *h as f32) * s);
                if rect.intersects(view.clip)
                    && let Some((id, uv)) = texture(ctx, name, *columns, *rows, *frame)
                {
                    map.image(id, rect, uv, color(*rgba));
                }
            }
            Mark::Circle {
                radius,
                width,
                share,
                rgba,
            } => {
                let r = *radius as f32 * s;
                if *share == 0 {
                    continue;
                }
                if *width == 0 {
                    map.circle_filled(a, r, color(*rgba));
                } else if *share == 100 {
                    map.circle_stroke(a, r, Stroke::new(*width as f32 * s, color(*rgba)));
                } else {
                    let n = (usize::from(*share) * 64).div_ceil(100);
                    let points = (0..=n)
                        .map(|j| {
                            let t = std::f32::consts::TAU
                                * (*share as f32 / 100.)
                                * (j as f32 / n as f32);
                            a + vec2(t.sin(), -t.cos()) * r
                        })
                        .collect();
                    map.add(egui::Shape::line(
                        points,
                        Stroke::new(*width as f32 * s, color(*rgba)),
                    ));
                }
            }
        }
    }
    let mut anchor = Anchor::Center;
    owner = None;
    for command in commands {
        let (ox, oy, scale) = anchor.canvas(screen.width(), screen.height());
        let point =
            |x: i32, y: i32| screen.min + vec2(ox + x as f32 * scale, oy + y as f32 * scale);
        match *command {
            Draw::Only(p) => owner = p,
            Draw::Anchor(side) => anchor = side,
            Draw::World { .. } => {}
            _ if owner.is_some_and(|v| v != slot) => {}
            Draw::TextBox {
                x,
                y,
                w,
                size,
                rgba,
                ref text,
                align,
            } => {
                let width = w as f32 * scale;
                let mut job = egui::text::LayoutJob::simple(
                    text.clone(),
                    FontId::proportional(size as f32 * scale),
                    color(rgba),
                    width,
                );
                job.halign = match align {
                    Align::Left => egui::Align::LEFT,
                    Align::Center => egui::Align::Center,
                    Align::Right => egui::Align::RIGHT,
                };
                job.wrap.max_rows = 64;
                let pos = point(x, y) + vec2(job.halign.to_factor() * width, 0.);
                let galley = paint.layout_job(job);
                paint.galley(pos, galley, color(rgba));
            }
            Draw::Button {
                id,
                target,
                ref label,
                x,
                y,
                w,
                h,
                owner,
            } => {
                let rect = Rect::from_min_max(point(x, y), point(x + w, y + h));
                if owner.is_some_and(|p| p != slot) || !available(rect) {
                    continue;
                }
                let over = hover.is_some_and(|p| rect.contains(p));
                if !label.is_empty() {
                    let border = if over { 0xfbd186ff } else { 0x67ebceff };
                    paint.rect_filled(rect, 3., color(if over { 0x334a56ff } else { 0x102b39fa }));
                    paint.rect_stroke(
                        rect,
                        3.,
                        Stroke::new(1.0, color(border)),
                        egui::StrokeKind::Inside,
                    );
                    paint.with_clip_rect(rect.shrink(1.)).text(
                        rect.center(),
                        Align2::CENTER_CENTER,
                        label,
                        FontId::proportional((h as f32 * 0.46).clamp(8., 22.) * scale),
                        color(0xf6fafaff),
                    );
                } else if over {
                    paint.rect_stroke(
                        rect,
                        1.,
                        Stroke::new(1., color(0xfbd186ff)),
                        egui::StrokeKind::Inside,
                    );
                }
                targets.push(Button { id, rect, target });
            }
            Draw::Image {
                ref name,
                x,
                y,
                w,
                h,
                columns,
                rows,
                frame,
                rgba,
            } => {
                if let Some((texture, uv)) = texture(ctx, name, columns, rows, frame) {
                    paint.image(
                        texture,
                        Rect::from_min_max(point(x, y), point(x + w, y + h)),
                        uv,
                        color(rgba),
                    );
                }
            }
            Draw::Rect { x, y, w, h, rgba } => {
                paint.rect_filled(
                    Rect::from_min_max(point(x, y), point(x + w, y + h)),
                    0.,
                    color(rgba),
                );
            }
            Draw::Line {
                x,
                y,
                x2,
                y2,
                width,
                rgba,
            } => {
                paint.line_segment(
                    [point(x, y), point(x2, y2)],
                    Stroke::new(width as f32 * scale, color(rgba)),
                );
            }
            Draw::Text {
                x,
                y,
                size,
                rgba,
                ref text,
            } => {
                paint.text(
                    point(x, y),
                    Align2::LEFT_TOP,
                    text,
                    FontId::proportional(size as f32 * scale),
                    color(rgba),
                );
            }
        }
    }
    targets
}

#[derive(Clone, Copy, Debug)]
pub struct Button {
    pub id: u16,
    pub rect: Rect,
    pub target: bool,
}

/// Local input mode. A cancelled click emits no turn command. The receiver
/// still checks ownership, age, coordinates and the last committed buttons.
#[derive(Default)]
pub struct Pointer {
    down: Option<(crate::Action, bool)>,
    aiming: Option<crate::Action>,
}
impl Pointer {
    pub const fn new() -> Self {
        Self {
            down: None,
            aiming: None,
        }
    }
    pub fn targeting(&self) -> bool {
        self.aiming.is_some()
    }
    pub fn cancel(&mut self) {
        *self = Self::new()
    }
    pub fn update(
        &mut self,
        slot: u8,
        frame: u32,
        buttons: &[Button],
        view: View,
        events: &[egui::Event],
        available: impl Fn(Rect) -> bool,
    ) -> Option<crate::Action> {
        let active = |a: crate::Action, target: bool| {
            a.slot == slot
                && frame.saturating_sub(a.issued) <= 240
                && buttons.iter().any(|b| b.id == a.id && b.target == target)
        };
        if self.down.is_some_and(|(a, t)| !active(a, t))
            || self.aiming.is_some_and(|a| !active(a, true))
        {
            self.cancel();
        }
        for event in events {
            use egui::{Event, PointerButton};
            match *event {
                Event::PointerButton {
                    pos,
                    button: PointerButton::Primary,
                    pressed,
                    ..
                } => {
                    let button = buttons.iter().rev().find(|b| b.rect.contains(pos));
                    if pressed {
                        if let Some(b) = button {
                            self.aiming = None;
                            self.down = Some((
                                crate::Action {
                                    id: b.id,
                                    slot,
                                    issued: frame,
                                    point: None,
                                },
                                b.target,
                            ));
                        } else if let Some(mut a) = self.aiming {
                            if let Some(point) = view.ground(pos)
                                && available(Rect::from_center_size(pos, vec2(1., 1.)))
                            {
                                a.point = Some(point);
                                a.issued = frame;
                                self.down = Some((a, true));
                            } else {
                                self.cancel()
                            }
                        }
                    } else if let Some((a, target)) = self.down.take() {
                        if a.point.is_some() {
                            self.aiming = None;
                            if button.is_none()
                                && view.ground(pos).is_some()
                                && available(Rect::from_center_size(pos, vec2(1., 1.)))
                            {
                                return Some(a);
                            }
                        } else if button.is_some_and(|b| b.id == a.id && b.target == target) {
                            if target {
                                self.aiming = Some(a)
                            } else {
                                return Some(a);
                            }
                        }
                    }
                }
                Event::PointerButton {
                    button: PointerButton::Secondary,
                    pressed: true,
                    ..
                }
                | Event::Key {
                    key: egui::Key::Escape,
                    pressed: true,
                    ..
                }
                | Event::WindowFocused(false)
                | Event::PointerGone => self.cancel(),
                _ => {}
            }
        }
        None
    }
}

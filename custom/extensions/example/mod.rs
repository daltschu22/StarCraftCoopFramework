//! A synchronized one-time supply drop with a local notification.
use super::{Frame, asset};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DropSpec {
    player: u8,
    frame: u32,
    minerals: u32,
}

static SPEC: OnceLock<Option<DropSpec>> = OnceLock::new();
static VISIBLE: AtomicBool = AtomicBool::new(false);

pub(super) fn step(game: &mut Frame<'_>) {
    let Some(drop) = SPEC.get_or_init(|| {
        let data = asset(b"supply.json")?;
        if data.len() > 1024 {
            return None;
        }
        let drop: DropSpec = serde_json::from_slice(data).ok()?;
        ((1..=8).contains(&drop.player) && (1..=10000).contains(&drop.minerals) && drop.frame > 0)
            .then_some(drop)
    }) else {
        return;
    };
    let frame = game.number();
    if frame == drop.frame
        && let Some(amount) = game.minerals(drop.player)
    {
        *amount = amount.saturating_add(drop.minerals);
        info!(
            "Supply drop at frame {frame} for P{} (+{})",
            drop.player, drop.minerals
        );
    }
    VISIBLE.store(frame.wrapping_sub(drop.frame) < 144, Ordering::Relaxed);
}

pub(super) fn draw(ctx: &egui::Context) {
    if VISIBLE.load(Ordering::Relaxed)
        && let Some(Some(drop)) = SPEC.get()
    {
        let painter =
            ctx.layer_painter(egui::LayerId::new(egui::Order::Foreground, "supply".into()));
        let center = ctx.viewport_rect().center_top() + egui::vec2(0.0, 46.0);
        let rect = egui::Rect::from_center_size(center, egui::vec2(248.0, 36.0));
        painter.rect_filled(rect, 6.0, egui::Color32::from_black_alpha(218));
        painter.text(
            center,
            egui::Align2::CENTER_CENTER,
            format!("P{}   +{} minerals", drop.player, drop.minerals),
            egui::FontId::proportional(17.0),
            egui::Color32::GOLD,
        );
    }
}

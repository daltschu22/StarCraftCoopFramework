//! Compiled only in an explicitly built extension client. The module gets
//! one game step at a time. UI code can only see what the module publishes.
use crate::bw::Game;
use std::sync::atomic::{AtomicU32, Ordering};

mod author;

pub(crate) fn asset(key: &[u8]) -> Option<&'static [u8]> {
    crate::mod_assets::lookup(key, false)
}

pub(crate) struct Frame<'a>(&'a mut Game);

#[allow(dead_code)]
impl Frame<'_> {
    pub fn number(&self) -> u32 {
        self.0.frame_count
    }

    // Match map editor notation for players (P1..P8) and unit ids (0..227).
    fn slot(player: u8) -> Option<usize> {
        (1..=8).contains(&player).then(|| usize::from(player - 1))
    }

    pub fn minerals(&mut self, player: u8) -> Option<&mut u32> {
        self.0.minerals.get_mut(Self::slot(player)?)
    }

    pub fn gas(&mut self, player: u8) -> Option<&mut u32> {
        self.0.gas.get_mut(Self::slot(player)?)
    }

    pub fn deaths(&mut self, player: u8, unit: u16) -> Option<&mut u32> {
        self.0
            .deaths
            .get_mut(usize::from(unit))?
            .get_mut(Self::slot(player)?)
    }
}

pub(crate) fn step(game: &mut Game) {
    // A stalled step can be called more than once. Each mission or retry
    // starts another process, so there is no cross-game state to clear.
    static LAST: AtomicU32 = AtomicU32::new(u32::MAX);
    if LAST.swap(game.frame_count, Ordering::Relaxed) != game.frame_count {
        author::step(&mut Frame(game));
    }
}

pub(crate) fn draw(ctx: &egui::Context) {
    author::draw(ctx);
}

//! Optional simulation pools for the private, matched x64 engine client.
//! The game's initializer only accepts the stock count records. Adjust the
//! requested lengths inside its resizers, before free-list initialization.

use super::{
    BwScr, CAPACITY_MASK, IMAGE_POOL_CAPACITY, IMAGE_TAIL_START, PRIVATE_SPRITES,
    SPRITE_POOL_CAPACITY, SPRITE_TAIL_START, Value, bw, game_thread, hooks, scarf, scr,
};
use crate::bw_scr::bw_vector;
use scr_analysis::VirtualAddress;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

#[path = "pool_profile.rs"]
mod profile;
use profile::{EXPANDED, Limits, STANDARD};

const EXPANDED_SPRITES: usize = EXPANDED.sprites as usize + 1 + PRIVATE_SPRITES;
const EXPANDED_PRIVATE_IMAGES: usize = IMAGE_POOL_CAPACITY - 1 - EXPANDED.images as usize;
const _: () = assert!(SPRITE_TAIL_START == STANDARD.sprites as usize);
const _: () = assert!(IMAGE_TAIL_START == STANDARD.images as usize);
const _: () = assert!(EXPANDED_SPRITES <= 0x2000);
const _: () = assert!(EXPANDED_PRIVATE_IMAGES >= 4096 && IMAGE_POOL_CAPACITY <= 0x4000);

// The launcher uses one process per mission. Only the original initializer
// can select this layout, before it calls the existing sprite/image resizers.
static EXPANDING: AtomicBool = AtomicBool::new(false);
static RESIZING: AtomicBool = AtomicBool::new(false);
static PEAK: AtomicU32 = AtomicU32::new(0);
static BAD_SAMPLE: AtomicBool = AtomicBool::new(false);
static PROBE: AtomicBool = AtomicBool::new(false);
static SPRITE_PEAK: AtomicU32 = AtomicU32::new(0);
static SPRITE_FRAME: AtomicU32 = AtomicU32::new(0);
static SPRITE_SAMPLES: AtomicU32 = AtomicU32::new(0);
static BAD_SPRITES: AtomicBool = AtomicBool::new(false);

pub(super) fn sprite_length(request: u32) -> u32 {
    if RESIZING.load(Ordering::Acquire) && request == STANDARD.sprites {
        EXPANDED.sprites
    } else {
        request
    }
}

pub(super) fn image_length(request: u32) -> u32 {
    if RESIZING.load(Ordering::Acquire) && request == STANDARD.images {
        EXPANDED.images
    } else {
        request
    }
}

pub(super) fn sprite_head() -> usize {
    if EXPANDING.load(Ordering::Acquire) {
        EXPANDED.sprites as usize
    } else {
        SPRITE_TAIL_START
    }
}

pub(super) fn image_head() -> usize {
    if EXPANDING.load(Ordering::Acquire) {
        EXPANDED.images as usize
    } else {
        IMAGE_TAIL_START
    }
}

pub(super) fn sprite_capacity() -> usize {
    if EXPANDING.load(Ordering::Acquire) {
        EXPANDED_SPRITES
    } else {
        SPRITE_POOL_CAPACITY
    }
}

pub(super) struct Pools {
    set_limits: VirtualAddress,
    draw_order: Value<*mut scr::BwVector>,
    draw_heap: Value<*mut scr::BwVector>,
    bullets: Value<*mut scr::BwVector>,
    free: Value<*mut bw::Bullet>,
    free_tail: Value<*mut bw::Bullet>,
    active: Value<*mut bw::Bullet>,
    active_tail: Value<*mut bw::Bullet>,
    active_count: Value<u32>,
}

impl Pools {
    pub(super) fn analyze(
        analysis: &mut scr_analysis::Analysis<'_>,
        ctx: scarf::OperandCtx<'static>,
    ) -> Option<Self> {
        let groups = analysis.pool_vectors();
        if groups.len() != 7 || groups.iter().any(Vec::is_empty) {
            return None;
        }
        // The same layout contract as rollback/ranges.rs. Identify each
        // object array before asking the game to resize any of them.
        let [(images, 0, 0)] = groups[0].as_slice() else {
            return None;
        };
        let [(bullets, 0, 0)] = groups[4].as_slice() else {
            return None;
        };
        let sprites = analysis.sprites()?;
        let aux = &groups[1];
        if *images != analysis.images()?
            || aux.len() != 3
            || !aux.contains(&(sprites, 0, 0))
            || *bullets == *images
            || aux.iter().any(|&(op, _, _)| op == *bullets)
        {
            return None;
        }
        let draw = |extra| {
            aux.iter().find_map(|&(op, add, mul)| {
                (op != sprites && (add, mul) == (extra, 0)).then(|| Value::new(ctx, op))
            })
        };
        Some(Self {
            set_limits: analysis.object_limit_initializer()?,
            draw_order: draw(0)?,
            draw_heap: draw(1)?,
            bullets: Value::new(ctx, *bullets),
            free: Value::new(ctx, analysis.first_free_bullet()?),
            free_tail: Value::new(ctx, analysis.last_free_bullet()?),
            active: Value::new(ctx, analysis.first_active_bullet()?),
            active_tail: Value::new(ctx, analysis.last_active_bullet()?),
            active_count: Value::new(ctx, analysis.active_bullet_count()?),
        })
    }

    unsafe fn verify_draw_buffers(&self) -> Result<(), &'static str> {
        let order = unsafe { self.draw_order.resolve().as_ref() }.ok_or("missing draw order")?;
        let heap = unsafe { self.draw_heap.resolve().as_ref() }.ok_or("missing draw heap")?;
        info!(
            "SCMOD_POOLS drawOrder={} drawHeap={} orderCapacity={} heapCapacity={}",
            order.length,
            heap.length,
            order.capacity & CAPACITY_MASK,
            heap.capacity & CAPACITY_MASK,
        );
        for (v, extra) in [(order, 0), (heap, 1)] {
            if v.data.is_null()
                || v.length != EXPANDED.sprites as usize + extra
                || (v.capacity & CAPACITY_MASK) < EXPANDED_SPRITES + extra
            {
                return Err("unexpected draw buffers");
            }
        }
        Ok(())
    }
}

impl BwScr {
    pub(super) unsafe fn install_engine_pools(
        &'static self,
        exe: &mut whack::ModulePatcher<'_>,
        base: usize,
    ) {
        let analysis = &self.client_sprite_pool.analysis;
        if self.exe_build != 13515
            || !cfg!(target_arch = "x86_64")
            || !analysis.missing().is_empty()
        {
            return;
        }
        let Some(pools) = &analysis.engine else {
            return;
        };
        let Some(offset) = (pools.set_limits.0 as usize).checked_sub(base) else {
            return;
        };
        unsafe {
            exe.hook_closure_address(
                hooks::SetObjectLimits,
                move |input, orig| {
                    EXPANDING.store(false, Ordering::Release);
                    if !crate::extension::author::engine_pools()
                        || !game_thread::setup_info().is_some_and(|game| {
                            !game.is_replay()
                                && !game.runs_eud_triggers()
                                && game.use_legacy_limits != Some(true)
                                && game.starcraft_compatible_replays != Some(true)
                        })
                        || input.is_null()
                        || !input.is_aligned()
                    {
                        return orig(input);
                    }
                    // Pinned samase_scarf detects an initialized stack record
                    // of seven words passed as argument zero. Never write it.
                    let before = input.cast::<Limits>().read();
                    info!("SCMOD_POOLS input {before:?}");
                    let Some(request) = before.expanded() else {
                        return orig(input);
                    };
                    EXPANDING.store(true, Ordering::Release);
                    PEAK.store(0, Ordering::Relaxed);
                    RESIZING.store(true, Ordering::Release);
                    orig(input);
                    RESIZING.store(false, Ordering::Release);
                    if let Err(reason) = self.reserve_bullets(pools, request) {
                        error!("SCMOD_POOLS reserve failed: {reason}");
                    }
                },
                offset,
            );
        }
    }

    // The stock descriptor is already consumed and no game object may yet
    // refer to the bullet vector. Resize the sole typed bullet array through
    // ShieldBattery's BW vector routines using the game's allocator. The game
    // still owns initialization of every link, counter and weapon rule.
    unsafe fn reserve_bullets(&self, pools: &Pools, request: Limits) -> Result<(), &'static str> {
        let (sprites, images) = unsafe { self.client_sprite_pool.pool_vectors() };
        let sprites = unsafe { sprites.and_then(|p| p.as_ref()) }.ok_or("missing sprites")?;
        let images = unsafe { images.and_then(|p| p.as_ref()) }.ok_or("missing images")?;
        let vector = unsafe { pools.bullets.resolve() };
        let current = unsafe { vector.as_ref() }.ok_or("missing bullets")?;
        let linked = unsafe {
            !pools.free.resolve().is_null()
                || !pools.active.resolve().is_null()
                || !pools.free_tail.resolve().is_null()
                || !pools.active_tail.resolve().is_null()
        };
        let count = unsafe { pools.active_count.resolve() };
        info!(
            "SCMOD_POOLS resize sprites={} images={} bullets={} capacity={} owned={} linked={} active={count}",
            sprites.length,
            images.length,
            current.length,
            current.capacity & CAPACITY_MASK,
            current.capacity <= CAPACITY_MASK,
            linked,
        );
        unsafe { pools.verify_draw_buffers()? };
        if sprites.length != request.sprites as usize || images.length != request.images as usize {
            return Err("image or sprite resize was not accepted");
        }
        let from = STANDARD.bullets as usize;
        let to = request.bullets as usize;
        if current.length != from
            || linked
            || count != 0
            || !current.data.cast::<bw::Bullet>().is_aligned()
            || current.data.is_null()
            || current.capacity < from
            || current.capacity > to
            || current.data == sprites.data
            || current.data == images.data
        {
            return Err("bullet vector in use or unexpected storage");
        }
        unsafe {
            if !bw_vector::try_bw_vector_reserve::<bw::Bullet>(vector, to) {
                return Err("bullet allocation failed");
            }
            // bw_dat::Bullet is plain integer fields and nullable raw
            // pointers. The original game fills the list during map init.
            for _ in from..to {
                bw_vector::bw_vector_push::<bw::Bullet>(vector, std::mem::zeroed());
            }
        }
        Ok(())
    }

    /// Called after successful game-data initialization, before play.
    /// A requested profile may never silently fall back on just one peer.
    pub(in crate::bw_scr) unsafe fn engine_pools_ready(&self) -> bool {
        if !crate::extension::author::engine_pools() {
            // Only diagnostics can be selected locally. The synchronized
            // capacity always comes from the agreed script capability.
            if std::env::var("SCMOD_POOL_PROBE").as_deref() == Ok("1") {
                if unsafe { self.standard_pools_present() } {
                    PROBE.store(true, Ordering::Release);
                    info!("SCMOD_POOLS control sprites=5000 images=10000 bullets=400");
                } else {
                    warn!("SCMOD_POOLS control unavailable");
                }
            }
            return true;
        }
        if !EXPANDING.load(Ordering::Acquire) {
            error!("SCMOD_POOLS unavailable: unsupported build, pool analysis, game or limits");
            return false;
        }
        match unsafe { self.check_engine_pools() } {
            Ok(()) => {
                PROBE.store(true, Ordering::Release);
                true
            }
            Err(reason) => {
                error!("SCMOD_POOLS rejected: {reason}");
                false
            }
        }
    }

    unsafe fn standard_pools_present(&self) -> bool {
        let pool = &self.client_sprite_pool;
        if self.exe_build != 13515
            || !cfg!(target_arch = "x86_64")
            || pool.private_pools().is_none()
            || !game_thread::setup_info()
                .is_some_and(|game| !game.is_replay() && !game.runs_eud_triggers())
        {
            return false;
        }
        let Some(engine) = &pool.analysis.engine else {
            return false;
        };
        let (sprites, images) = unsafe { pool.pool_vectors() };
        let bullets = unsafe { engine.bullets.resolve() };
        [
            (sprites, STANDARD.sprites),
            (images, STANDARD.images),
            (Some(bullets), STANDARD.bullets),
        ]
        .into_iter()
        .all(|(ptr, count)| {
            unsafe { ptr.and_then(|p| p.as_ref()) }.is_some_and(|v| {
                !v.data.is_null()
                    && v.length == count as usize
                    && (v.capacity & CAPACITY_MASK) >= v.length
            })
        })
    }

    unsafe fn check_engine_pools(&self) -> Result<(), &'static str> {
        let pool = &self.client_sprite_pool;
        let engine = pool.analysis.engine.as_ref().ok_or("missing analysis")?;
        let (sprites, images) = unsafe { pool.pool_vectors() };
        let sprites = unsafe { sprites.and_then(|p| p.as_ref()) }.ok_or("missing sprites")?;
        let images = unsafe { images.and_then(|p| p.as_ref()) }.ok_or("missing images")?;
        let bullets = unsafe { engine.bullets.resolve().as_ref() }.ok_or("missing bullets")?;
        let lengths = [sprites.length, images.length, bullets.length];
        info!(
            "SCMOD_POOLS observed sprites={} images={} bullets={}",
            lengths[0], lengths[1], lengths[2]
        );
        if lengths != [sprite_head(), image_head(), EXPANDED.bullets as usize]
            || [sprites, images, bullets]
                .iter()
                .any(|v| v.data.is_null() || (v.capacity & CAPACITY_MASK) < v.length)
        {
            return Err("unexpected object vectors");
        }
        let private = pool.private_pools().ok_or("private pools unavailable")?;
        if private.sprites.count != PRIVATE_SPRITES
            || private.images.count != EXPANDED_PRIVATE_IMAGES
        {
            return Err("unexpected private capacity");
        }
        let records = bullets.data.cast::<bw::Bullet>();
        if !records.is_aligned() {
            return Err("misaligned bullet vector");
        }
        let heads = unsafe {
            [
                engine.free.resolve() as usize,
                engine.active.resolve() as usize,
            ]
        };
        let [free, active] = profile::bullet_counts(
            records as usize,
            size_of::<bw::Bullet>(),
            heads,
            |index| unsafe { (*records.add(index)).flingy.next as usize },
        )
        .ok_or("invalid free or active bullet list")?;
        if active != unsafe { engine.active_count.resolve() } as usize {
            return Err("active bullet counter disagrees");
        }
        info!(
            "SCMOD_POOLS ready sprites={} images={} bullets={} free={} active={} privateSprites={} privateImages={}",
            lengths[0],
            lengths[1],
            lengths[2],
            free,
            active,
            private.sprites.count,
            private.images.count,
        );
        Ok(())
    }

    /// Count occupied records within the simulation vector's length, excluding
    /// all spare capacity and the separate fog/selection records. Discard
    /// broken lists, never recording raw pointer values from the audit.
    unsafe fn shared_sprite_count(&self) -> Option<u32> {
        let pool = &self.client_sprite_pool;
        if pool.window_depth.load(Ordering::Relaxed) != 0 || pool.private_pools().is_none() {
            return None;
        }
        let vector = unsafe { pool.analysis.sprites.as_ref()?.resolve().as_ref()? };
        let base = vector.data.cast::<scr::Sprite>();
        if base.is_null()
            || !base.is_aligned()
            || vector.length != sprite_head()
            || (vector.capacity & CAPACITY_MASK) < vector.length
        {
            return None;
        }
        let list = self.free_list_globals().sprites;
        if list.start.is_null() || list.end.is_null() {
            return None;
        }
        let last = std::cell::Cell::new(std::ptr::null_mut());
        let stride = size_of::<scr::Sprite>();
        let free = unsafe {
            super::walk_free_list("shared sprites", *list.start, vector.length, |record| {
                let offset = (record as usize).wrapping_sub(base as usize);
                offset < vector.length * stride
                    && offset.is_multiple_of(stride)
                    && (*record).prev == last.replace(record)
            })
            .ok()?
        };
        if last.get() != unsafe { *list.end } {
            return None;
        }
        Some((vector.length - free) as u32)
    }

    /// Read-only post-step samples. Never affect allocation or fire rules.
    pub(in crate::bw_scr) unsafe fn sample_engine_pools(&self) {
        if !PROBE.load(Ordering::Acquire) {
            return;
        }
        if let Some(frame) = unsafe { self.rollback_frame_count() }
            && frame.is_multiple_of(24)
        {
            if let Some(count) = unsafe { self.shared_sprite_count() } {
                let sample = SPRITE_SAMPLES.fetch_add(1, Ordering::Relaxed) + 1;
                let previous = SPRITE_PEAK.fetch_max(count, Ordering::Relaxed);
                if count > previous {
                    SPRITE_FRAME.store(frame, Ordering::Relaxed);
                    if previous <= STANDARD.sprites && count > STANDARD.sprites {
                        info!("SCMOD_POOLS above_standard sharedSprites={count} frame={frame}");
                    }
                }
                // A bounded playtest may end at a checkpoint without executing
                // the normal end-game callback. Report two early samples too.
                if sample == 1 || sample == 4 {
                    self.report_engine_pools();
                }
            } else if !BAD_SPRITES.swap(true, Ordering::Relaxed) {
                warn!("SCMOD_POOLS skipped invalid shared sprite sample");
            }
        }
        if let Some(pools) = &self.client_sprite_pool.analysis.engine {
            let count = unsafe { pools.active_count.resolve() };
            let limit = if EXPANDING.load(Ordering::Relaxed) {
                EXPANDED.bullets
            } else {
                STANDARD.bullets
            };
            if count > limit {
                if !BAD_SAMPLE.swap(true, Ordering::Relaxed) {
                    error!("SCMOD_POOLS invalid active counter");
                }
                return;
            }
            if count > PEAK.load(Ordering::Relaxed) {
                let previous = PEAK.swap(count, Ordering::Relaxed);
                if previous <= STANDARD.bullets && count > STANDARD.bullets {
                    info!("SCMOD_POOLS above_standard activeBullets={count}");
                }
            }
        }
    }

    pub(in crate::bw_scr) fn report_engine_pools(&self) {
        if PROBE.load(Ordering::Acquire) {
            info!(
                "SCMOD_POOLS sampledPeakBullets={}",
                PEAK.load(Ordering::Relaxed)
            );
            let samples = SPRITE_SAMPLES.load(Ordering::Relaxed);
            if samples == 0 {
                warn!("SCMOD_POOLS shared sprite samples unavailable");
            } else {
                info!(
                    "SCMOD_POOLS sampledPeakSharedSprites={} frame={} spriteSamples={samples}",
                    SPRITE_PEAK.load(Ordering::Relaxed),
                    SPRITE_FRAME.load(Ordering::Relaxed)
                );
            }
        }
    }
}

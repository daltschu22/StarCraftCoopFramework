//! The status panel indexes wireframes by type. The unit data grows at
//! startup but the renderer still owns only the original art. Borrow each
//! donor's texture descriptors for the duration of the native drawing pass.
use super::super::scr::{DdsGrp, Texture};
use super::{BOUND, Bw, BwScr, FIRST, UnitId};
use std::ptr;

// Resolve the active theme's group wireframes at draw time like the
// client's single-unit set. The analyzer can return an indirect value.
pub(super) static GROUP: std::sync::OnceLock<super::super::Value<*mut DdsGrp>> =
    std::sync::OnceLock::new();

pub(crate) fn template(id: UnitId) -> UnitId {
    let Some(index) = usize::from(id.0).checked_sub(FIRST) else {
        return id;
    };
    BOUND
        .get()
        .and_then(|live| live.units.get(index))
        .map_or(id, |def| UnitId(def.template as u16))
}

pub(crate) struct FrameView {
    group: *mut DdsGrp,
    original: *mut Texture,
    count: u16,
    frames: Vec<Texture>,
}

impl Drop for FrameView {
    fn drop(&mut self) {
        // The synchronous draw callback has returned. The renderer owns
        // every texture handle. Only the temporary descriptor list is ours.
        unsafe {
            if (*self.group).textures == self.frames.as_mut_ptr() {
                (*self.group).textures = self.original;
                (*self.group).frame_count = self.count;
            }
        }
    }
}

/// Called only by the simulation thread's draw hook. Leave every game unit
/// and the selected unit pointers unchanged, even while drawing the UI.
pub(crate) unsafe fn borrow(bw: &BwScr) -> Option<Vec<FrameView>> {
    let live = BOUND.get()?;
    let selected = unsafe { bw.client_selection() };
    if !selected
        .iter()
        .flatten()
        .any(|u| template(u.id()) != u.id())
    {
        return None;
    }
    // A mixed selection can use both sets during the same draw. Keep
    // the single-unit wireframes available even when the group is open.
    let set = unsafe { bw.wirefram?.resolve() };
    let group = unsafe { GROUP.get()?.resolve() };
    if set.is_null() || !set.is_aligned() || group.is_null() || !group.is_aligned() {
        return None;
    }
    let mut views = Vec::with_capacity(4);
    let groups = unsafe { &mut (*set).dds_grps };
    for group in groups.iter_mut().chain(unsafe { group.as_mut() }) {
        let count = group.frame_count;
        let original = group.textures;
        if !(106..=261).contains(&count) || original.is_null() || !original.is_aligned() {
            continue;
        }
        let len = FIRST + live.units.len();
        let mut frames = Vec::<Texture>::with_capacity(len);
        // Texture has no destructor and contains a non-owning renderer handle.
        // Borrow just the descriptors. No pixels leave the game.
        unsafe {
            ptr::copy_nonoverlapping(original, frames.as_mut_ptr(), count as usize);
            for i in count as usize..len {
                let src = i
                    .checked_sub(FIRST)
                    .map_or(0, |index| live.units[index].template);
                ptr::copy_nonoverlapping(original.add(src), frames.as_mut_ptr().add(i), 1);
            }
            frames.set_len(len);
        }
        group.textures = frames.as_mut_ptr();
        group.frame_count = len as u16;
        views.push(FrameView {
            group,
            original,
            count,
            frames,
        });
    }
    Some(views)
}

#![forbid(unsafe_code)]
//! Native campaign runtime for the Windows desktop.
pub mod campaign;
pub mod custom;
pub mod maps;
pub mod network;
pub mod preflight;
pub mod results;
pub mod room;
pub mod scenario;
pub mod store;
// This format is shared with the game without linking Lua into the desktop.
#[path = "../../custom/scripting/src/values.rs"]
pub mod values;

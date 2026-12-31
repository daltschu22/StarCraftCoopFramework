# Build a Rust game extension

Start new gameplay and HUD work with the [included Lua client](../scripting/QUICKSTART.md). Use this advanced workflow for existing native mods and engine features outside the [Lua API](../scripting/README.md). The ordinary player and the Rust example do not interpret Lua.

Use this when a map needs a simulation rule or an overlay that the [data format](../MODS.md) cannot express. The stock launcher, private rooms, native saves and map tools stay the same. The author maintains a Rust module. The build script compiles it into a separate x64 ShieldBattery client with the framework's pinned game integration. The launcher never compiles code or loads libraries from a map.

This is opt-in native code for trusted private games on build 13515. Anyone who runs the client gives its author the same access as a Windows program. Review the source, its origin and the intended game behavior before building or playing. There is no sandbox. Never use a modified client on Battle.net.

## Try the example

Check out the source tag matching your launcher and Map Kit (v0.3.0 or later). Start from the repository root in x64 developer PowerShell 7 with [the Windows build prerequisites](../../windows/README.md). Use a new output directory.

```powershell
.\windows\build-client.ps1 -Source .\custom\extensions\example -Output .\local\supply-client
```

This builds a separate `shieldbattery_64.dll` from pinned sources under `local/`. The ordinary player binaries are unchanged. Keep the matching framework distribution and its third-party notices. Keep developer builds private until you have reviewed all dependencies and redistribution rights.

1. Use the matching Map Kit to `init` a copy of a scenario that has a P1 player. Enable `"assets": true` and copy [supply.json](example/supply.json) to `assets/supply.json`.
2. Follow [Require a separate game client](../MODS.md#require-a-separate-game-client) to pin your build in `mod.json`. Verify the project and ZIP. The only new files players need are the data pack and the separate trusted client.
3. Select the mod and open **Developer options…**. Enter the SHA-256 from your independently reviewed build, then choose and approve the local client on each PC. At frame 96, P1 gets 25 minerals. Both players see a notification for 144 simulation frames. The log should contain one `Supply drop at frame 96 for P1 (+25)` per game. On a map without P1, that slot is unused. Choose an active player in your data.
4. Test the [real two-player fixture](../../windows/README.md#test-a-native-extension) and an ordinary mod afterward. Compare results, retries and saved progress. A local pair cannot confirm separate-PC behavior.

## Implement another module

Copy [example/mod.rs](example/mod.rs) to a separate source folder. The builder copies `*.rs` files recursively, preserving submodules. Use the pinned dependencies. Keep authored content in the pack. The builder applies [these call sites](hooks.patch) to its own copy of the patched checkout. Ordinary builds omit them.

- `pub(super) fn step(game: &mut Frame<'_>)` runs before the sync probe once per observed simulation frame in the normal private game loop. Use `game.number()`, `game.minerals(player)`, `game.gas(player)` and `game.deaths(player, unit)`. The last three return an optional mutable counter. Player numbers are 1–8 and unit IDs are 0–227. Reserve unused death counters explicitly with the map author. Keep changes deterministic and bounded. Never base them on wall time, local input, renderer state, file system contents or unsynchronized random numbers.
- `super::asset(b"supply.json")` reads data from the same verified snapshot as game overrides. Use lowercase filenames and forward slashes. Validate sizes, ranges and unknown fields. Handle missing or invalid data explicitly. The example skips the drop.
- `pub(super) fn draw(ctx: &egui::Context)` draws through the existing overlay. Publish display state from the simulation. Keep game mutations out of rendering. The example uses a passive painter that takes no player input.
- A fresh process starts for every mission and retry. Store durable campaign decisions in map outcomes and the launcher. Replays and rollback resimulation are outside this API. New game interactions beyond [the current API](extension.rs) require a reviewed framework change.

Rebuild after source changes. Update the client hash and mod version and distribute the same build to each player. A different binary changes the pack, room and custom-save identities. A missing client must block play.

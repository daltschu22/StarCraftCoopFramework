# Optional Lua scripting preview

Use a shared script client to try game rules and draw your own HUD. Edit the Lua file and rebuild the pack for each change. The same client can run different projects. Ordinary maps, data packs and [native extensions](../extensions/README.md) keep their existing paths.

This branch targets trusted private games on Windows x64, build 13515. The launcher and Map Kit from v0.3.0 can open the new packs through their existing separate-client support. Only the explicit `-Lua` build interprets `assets/scmod/script.json`. That file contains executable Lua source. Review the script and the native build independently. Restricted Lua is experimental. The native game client has full user permissions. Never use a modified client on Battle.net.

## Try a script without the game

Use PowerShell 7.3 or later at the repository root with Rust and the [Windows build tools](../../windows/README.md#build-player-downloads). The author tool compiles Lua from locked sources.

```powershell
$manifest = 'custom/scripting/Cargo.toml'
$script = 'custom/scripting/examples/dispatch.lua'
cargo test --locked --manifest-path $manifest
cargo run --locked --manifest-path $manifest -- check $script 480
```

The offline check starts all counters at zero and calls the script once for each frame from 0 through 480. The [example](examples/dispatch.lua) draws a progress bar, gives P1 25 minerals at frame 96 and clears the display at frame 240. Look for `firstWrite` 96 and `overlayFrames` 240. The result includes the first drawing commands and final simulated counters. This rehearsal cannot predict map triggers, player actions or engine timing.

## Package an existing project

Build the reviewed client once from this checkout. Use a new output directory. Keep the same binary on both PCs. Recompiling may change its SHA-256.

```powershell
.\windows\build-client.ps1 -Lua -Output .\local\lua-client
$client = '.\local\lua-client\shieldbattery_64.dll'
$kit = 'C:\Tools\Map Kit'
$project = 'C:\Maps\Signal'
.\windows\pack-script.ps1 -Kit $kit -Client $client -Project $project -Script $script -Output 'C:\Share\Signal-v1.zip'
```

Use a map, campaign, data-only project or kit ZIP as the starting point. For the example choose an active P1. Leave the Lua source outside the project. The helper makes a copy, pins the client, rehearses through frame 480 by default, builds the ZIP and checks the mission descriptions and map hashes against the original. Use `-LastFrame` for a different end frame up to 14400. It refuses a conflicting declared client, an existing script document or an existing output ZIP. Check legacy projects for undeclared custom code first. A project that already depends on another client needs an explicit integration with its author.

To iterate, edit the Lua, keep the same base project and choose another ZIP name. Share the verified ZIP and exact trusted client separately, together with its notices and full SHA-256. Both players choose **Custom maps → Open file…** then **Choose game client…**. Check both codes. Editing a script changes pack identity, co-op compatibility and the custom save. Preserve earlier packs to continue old campaigns. Follow the [client approval guide](../MODS.md#require-a-separate-game-client).

## Write your own behavior

A UTF-8 source file returns a function. Its local variables survive successive simulation frames. A fresh process resets them on every mission and retry. The launcher still owns progression. Each callback gets the current frame number and two tables. Keep data in locals. Access `game` and `ui` only during the current call.

```lua
local previous = 0
return function(frame, game, ui)
    local minerals = game.minerals(1)
    if previous < 500 and minerals >= 500 then
        game.set_gas(1, game.gas(1) + 20)
    end
    previous = minerals
    ui.text(32, 96, 18, 0xffffffff, "Minerals  " .. minerals)
end
```

| API 1 | Behavior |
| --- | --- |
| `game.minerals(slot)`, `game.gas(slot)` | Read an absolute map slot from 1 through 8. Host and guest slots can change between missions. |
| `game.set_minerals(slot, value)`, `game.set_gas(slot, value)` | Stage an unsigned 32-bit integer. Subsequent reads see the staged value. |
| `game.deaths(slot, unit)`, `game.set_deaths(slot, unit, value)` | Read or change a death counter for unit ID 0–227. Coordinate reserved counters with the map author. |
| `ui.rect(x, y, w, h, rgba)` | Draw a filled rectangle from its top-left corner. Width and height are 1–4096. |
| `ui.line(x, y, x2, y2, width, rgba)` | Draw a line with thickness 1–32. |
| `ui.text(x, y, size, rgba, text)` | Draw one UTF-8 line up to 512 bytes. Use size 6–96. |

The canvas is 1280 × 720, centered and scaled uniformly in the game window. Use integer positions from −4096 through 4096. Colors are `0xRRGGBBAA` with alpha last. Draw commands run in order and replace the previous display each tick. Send an empty frame to clear it. The renderer consumes a copy and cannot change the simulation.

Lua 5.4 language features include locals, closures, tables, numeric loops and integer arithmetic. Use `//` for integer division. API 1 exposes no standard library, filesystem, networking, code loader, clock, random source or local input. Both PCs must compute the same changes from synchronized game state. Interactive commands, arbitrary unit control, image drawing, cross-mission script storage and replay support are outside this prototype.

The versioned document contains only `api` (1) and `source` (the UTF-8 Lua text). Use the helper to generate it. Source is limited to 64 KiB and the encoded document to 128 KiB. The VM has a 2 MiB Lua allocation limit and an instruction hook at roughly 50,000 instructions per load or frame. Each frame permits up to 64 distinct counter writes and 128 drawing commands. A failed frame discards its writes, clears the overlay and reports failure to the launcher. Rehearse locally for code diagnostics. Look for `SCMOD_SCRIPT` in the game log.

## Test a live pair

Close other games. Use a trusted build and [prepared player and kit downloads](../../windows/README.md#check-an-update-without-starting-a-game). Run the following for the reviewed example only. Confirm the client is the binary you built. Both commands launch real games on isolated profiles.

```powershell
$hash = (Get-FileHash -LiteralPath $client -Algorithm SHA256).Hash.ToLowerInvariant()
node windows/desktop-audit.mjs release mod --lua --trusted-client $client $hash
node windows/desktop-audit.mjs release mod
```

The first exercise checks script loading, rendering calls, snapshot reads, resources at frame 240, a retry, branching, changed player slots and host-only saves. The second checks the ordinary client. A render call alone cannot confirm how the HUD looks on screen. Test the intended resolutions and both PCs before sharing.

## Prototype results

The v0.3.0 player on StarCraft build 13515 ran the scripted and ordinary fixtures in separate local pairs. Host and guest agreed at frame 240 and reported the following results at frame 312. Both roles observed 75 gas for each human in every round.

| Mission | Slots | Scripted minerals | Ordinary minerals | Outcome on both clients |
| --- | --- | --- | --- | --- |
| C01 Regular | P1, P2 | 275, 250 | 250, 250 | Retry |
| C01 Easy | P1, P2 | 275, 250 | 250, 250 | Branch 3 to C03 |
| C03 Regular | P3, P8 | 250, 250 | 250, 250 | End |

All six scripted processes logged a drawing call. Each pair finished with a completed host save. Two separately packaged edits changed the grant from 25 to 45, producing distinct pack codes with the same client. The live fixture used 25.

For a failure check on a disposable fixture, trigger `game.set_gas(10, 1)` at frame 96 after a valid write. A rehearsal ending at frame 32 misses this error. The live pair confirmed both snapshots and then stopped before frame 240 without a result. v0.3.0 can report only a generic launcher or room failure here. Run `cargo run --locked --manifest-path $manifest -- check $script 240` on the faulty source to see the failing frame and slot range. If an error depends on in-game counters, reproduce those conditions separately.

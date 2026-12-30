# Optional Lua scripting preview

The [roadmap](ROADMAP.md) describes the planned features and acceptance tests. Use this guide to check what the current client supports.

Use a shared script client to try game rules, control [individual units](#work-with-units) and draw your own HUD. Edit the Lua file and rebuild the pack for each change. The same client can run different projects. Ordinary maps, data packs and [native extensions](../extensions/README.md) keep their existing paths.

This branch targets trusted private games on Windows x64, build 13515. The launcher and Map Kit from v0.3.0 can open the new packs through their existing separate-client support. Only the explicit `-Lua` build interprets `assets/scmod/script.json`. That file contains executable Lua source. Review the script and the native build independently. Restricted Lua is experimental. The native game client has full user permissions. Never use a modified client on Battle.net.

With an extracted Script Kit, follow the [quick start](QUICKSTART.md). It includes examples, `scmod-script.exe` for offline checks and `coop-pack.exe script` for creating a new ZIP. The [Windows guide](../../windows/README.md#build-the-script-kit) covers building and checking the kit. The steps below also work from a checkout with a regular Map Kit.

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

Build the reviewed client once from this checkout in a new output directory. Keep the same binary on both PCs. Recompiling may change its SHA-256.

Use a current preview DLL. Earlier builds without the `unwind=1` marker could terminate the game on a script error. The Lua-only patch selects `panic = "unwind"` for Windows callbacks in debug and release. The runtime rejects an abort profile at compile time.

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
| `game.actions()` | Read this tick's [synchronized player actions](#connect-buttons-to-gameplay). |
| `ui.button(id, label, x, y, w, h[, slot])` | Draw a clickable button. A blank label gives custom art a hit area. |
| `ui.rect(x, y, w, h, rgba)` | Draw a filled rectangle from its top-left corner. Width and height are 1–4096. |
| `ui.line(x, y, x2, y2, width, rgba)` | Draw a line with thickness 1–32. |
| `ui.image(name, x, y, w, h)` | Draw a declared PNG by filename, including `.png`. See [portraits and animation](#portraits-and-animation). |
| `ui.image(name, x, y, w, h, columns, rows, cell)` | Draw one cell from a grid, starting at zero in the top left. |
| `ui.image_size(name)` | Return the full PNG width and height in pixels. |
| `ui.text(x, y, size, rgba, text)` | Draw one UTF-8 line up to 512 bytes. Use size 6–96. |

The canvas is 1280 × 720, centered and scaled uniformly in the game window. Use integer positions from −4096 through 4096. Colors are `0xRRGGBBAA` with alpha last. Draw commands run in order and replace the previous display each tick. Send an empty frame to clear it. The renderer consumes a copy. Only synchronized turn commands can pass requests back to the simulation.

Lua 5.4 language features include locals, closures, tables, numeric loops and integer arithmetic. Use `//` for integer division. API 1 exposes no standard library, filesystem, networking, code loader, clock, random source or local input. Both PCs must compute the same changes from synchronized game state. Unit spawning, movement orders, cross-mission script storage and replay support are outside this prototype.

The versioned document contains `api` (1), `source` (the UTF-8 Lua text) and an optional `images` list of filenames. Generate it with the kit. Legacy scripts have a 64 KiB source limit, 128 KiB document limit, 2 MiB Lua allocation limit and 128 drawing commands per frame. The instruction hook allows roughly 50,000 instructions per load or frame. Up to 64 distinct counter writes are allowed per frame. A failed frame discards its writes, clears the overlay and reports failure to the launcher. The game log includes a bounded `SCMOD_SCRIPT detail` record with the source and line where available. Check `script.error` and `script.stoppedAt` in a playtest report.

## Choose capabilities

Pass `--config` to `coop-pack script` and `scmod-script check`, or `-Config` to the PowerShell helper. Keep the config and Lua files outside the pack. Start with [briefing.json](examples/briefing.json) and [briefing.lua](examples/briefing.lua). The kit checks every required name against the selected client's capability record, and the runtime rejects unknown names. This checks compatibility. Review and approve the exact DLL independently.

| Requirement | Calls and behavior |
| --- | --- |
| `diagnostics` | `game.log(text)` stages a single-line author note, up to 512 characters. Excess calls return false after 8 notes per frame or 2,000 per mission. Local logs may contain authored text. |
| `soft-edits` | The four health, shield, stun and cooldown edits return true when staged, false for inactive or invincible units and unsupported unit kinds. Wrong types and ranges still stop the script. |
| `helpers` | Integer `min`, `max`, `abs`, `clamp`, `isqrt` and `distance`. Dense list `insert`, `remove`, `concat`, stable `sort` and `ipairs`. Ordered `pairs` visits integer keys in ascending order then strings in byte order. Text `format`, `sub` and `len` work in bytes. The `math`, `table` and `string` names are also available. Use `%s`, `%d`, `%i`, `%x`, `%X` or `%%`. Only scalars can be formatted or passed to `tostring`. Limit lists to 1,024 elements and strings returned by helpers to 4,096 bytes. |
| `modules` | Declare `sources` as a dictionary of names and neighboring Lua filenames. Use `import("palette")` to get the module's return value once per mission. Declare `data` as a list of filenames under `assets/scmod/data/` and call `game.data("dispatch.json")`. The returned table persists locally within the script. |
| `info` | `game.info()` returns a fresh table with `mission` (`C01` etc.), `difficulty` (`regular` or `easy`), `humans` (physical slots, starting at 1) and `solo`. An older launcher can use the kit's embedded table of staged map hashes. |
| `hud` and `world` | Either enables 512 drawing commands per frame, including scope changes. Combined text stays under 64 KiB per frame. See below for the calls each enables. |

With `modules`, the total source limit is 256 KiB, encoded document limit 2 MiB and Lua allocation limit 8 MiB. Use up to 64 modules and 64 JSON files. Each JSON file is limited to 128 KiB, with 512 KiB, 16,384 values and 16 levels across the data. Use objects or arrays containing integers, booleans and strings. Keep names flat with up to 64 lowercase ASCII letters, digits, underscores and hyphens before the file extension. No import can read an undeclared file.

The kit rehearses C01 Regular by default. Supply `--mission C03` or `--difficulty easy` to exercise another available variant of the same pack. The kit reads the human slots and map size from the chosen map. Standalone checks also accept `--humans 3,8`, `--width 4096` and `--height 4096` in map pixels. Use `--data FOLDER` to point at the declared data files.

## Draw cards and map markers

With `hud`, use `ui.only(3)` to show subsequent commands only to P3. `ui.only(nil)` restores all players. A scoped button can only be used by that player. `ui.anchor("left")` aligns the canvas to the left edge. Options are `left`, `right`, `top`, `bottom` and `center`. Both settings reset each frame. `ui.text_box(x,y,w,size,rgba,text[,align])` wraps up to 2,048 UTF-8 bytes locally. Align left, center or right. Append RGBA after the image cell for tint and opacity, for example `ui.image("operator.png",20,80,96,96,4,1,0,0xffffff80)`.

With `world`, marks move with the camera and zoom. Supply positions and sizes in map pixels. Positive `up` lifts the mark above the ground. The viewer clips to the upper playfield, conservatively reserving the bottom of the screen for the console. Images and labels are centered. The HUD draws last. Fog hides a mark whose ground point is unseen and checks both endpoints of a line. Use `ui.world.fog(false)` for public objectives. The default returns each frame. Lua never sees the local camera or the visibility test.

```lua
local w = ui.world
w.line(x,y,up,x2,y2,up2,width,rgba)
w.image(name,x,y,up,width,height,columns,rows,cell,rgba)  -- optional grid and tint
w.text(x,y,up,size,rgba,text)
w.circle(x,y,up,radius,width,rgba)  -- width 0 fills the circle
w.arc(x,y,up,radius,percent,width,rgba)  -- clockwise from the top
```

Use `--draw frame.png` on the standalone checker for a transparent PNG of the final frame. Choose `--slot 3`, `--view 1680x720` or `--camera 320,128,960` for a different player, window size or map view (left, top, width). The preview assumes visible terrain. Check actual fog, font differences, console clearance and scrolling in a game.

## Portraits and animation

Use any layout you like. For a static portrait put `pilot.png` under `assets/scmod/ui/` in the base mod and call `ui.image("pilot.png", 60, 134, 96, 96)` during the frames where it should appear. Layer text, lines, more images and rectangles in drawing order. The coordinates are relative to the screen. This leaves the game's unit sprites and portraits alone.

For animation, arrange equal-sized cells in one PNG and choose a cell in Lua. The [radio example](examples/radio.lua) draws an original four-frame operator and a progress bar. It changes the cell every six simulation frames.

```lua
return function(frame, game, ui)
    local cell = (frame // 6) % 4
    ui.image("operator.png", 62, 136, 96, 96, 4, 1, cell)
end
```

To try it, use a new folder in an editable mod with `"assets": true` in `mod.json`. For a map or campaign, use `coop-pack.exe init` to make that mod first. The example generator refuses to overwrite an existing image.

```powershell
$manifest = 'custom/scripting/Cargo.toml'
$script = 'custom/scripting/examples/radio.lua'
$ui = Join-Path $project 'assets\scmod\ui'
$null = New-Item -ItemType Directory -Force -Path $ui
cargo run --locked --manifest-path $manifest --example portrait -- "$ui\operator.png"
cargo run --locked --manifest-path $manifest -- check $script 480 --images $ui
.\windows\pack-script.ps1 -Kit $kit -Client $client -Project $project -Script $script -Output 'C:\Share\Radio.zip'
```

The offline check should list `operator.png` as 128 by 32 with 240 visible frames. You can combine `--images` and `--units` in either order. Packaging reads the project's image folder automatically. For an existing asset checksum index, update it to include the new art before packaging.

- Use flat lowercase PNG names with letters, digits, `_` and `-`, up to 80 bytes including `.png`. Reserve this folder for the HUD. The client loads only declared names from the verified snapshot.
- Use static PNGs up to 2048 by 2048 pixels and 16 MiB per file. A project can use up to 64 images, 64 MiB encoded and 16,777,216 pixels combined. Use a sheet for animation. Each cell must be a whole number of pixels.
- Use integer positions and positive display sizes up to 4096. The optional grid arguments must appear together. Cell numbers advance left to right, then top to bottom. Drawing a missing file or an invalid cell fails the frame.

## Work with units

Build the latest script client from this branch with `-Lua`. Existing Lua sources still run. Use the new DLL when packaging a new project. Earlier previews lack some of these calls. Retain the original DLL for older packs pinned to its checksum.

```lua
return function(frame, game, ui)
    if frame ~= 96 then return end
    local targets = game.units(6, 37)
    for i = 1, #targets do
        local u = game.unit(targets[i])
        if u.x < 640 and not u.invincible and not u.building then
            game.stun(u.id, 12)
        end
    end
end
```

This selects P6 Zerglings in the leftmost 640 pixels. The [damage reaction example](examples/stagger.lua) instead remembers each target's previous health and applies a cooldown per unit. A drop in HP cannot identify the attacker or weapon. Use [weapon hits](#react-to-weapon-hits) when the cause matters.

| Call | Effect |
| --- | --- |
| `game.units()` | Get a list of active unit IDs sorted by ID. Use `game.units(6)` for P6, `game.units(6, 37)` for a specific type on P6 or `game.units(nil, 37)` for that type across players. |
| `game.unit(id)` | Get a fresh copy of the unit's state, or `nil` after the ID retires. The copy includes pending edits. Changing a field on this table has no effect on the game. |
| `game.set_hp(id, hp)` | Set 1 through `max_hp` whole hit points. This can heal or reduce HP without invoking the damage or death system. |
| `game.set_shields(id, points)` | Set 0 through `max_shields` on a shielded unit. |
| `game.delay_attacks(id, frames)` | Raise ground and air weapon cooldowns to at least 1–255 frames. An attack already in flight can still land. |
| `game.stun(id, ticks)` | Raise the native Maelstrom timer to at least 1–255 status ticks on a non-building unit. Read `stun_ticks` to see the remaining value. One tick is about eight simulation frames. Existing longer timers remain intact. |

State fields include `id`, `slot`, `type`, map-pixel `x` and `y`, `hp`, `max_hp`, `shields`, `max_shields`, `energy`, the current `order` number, `air`, `building`, `invincible`, `disabled`, `stun_ticks`, `ground_cooldown` and `air_cooldown`. Use absolute player slots 1–8 and type IDs 0–227. Resource and unit edits commit together after the entire callback succeeds.

IDs refer to completed, living units and buildings on the active list. The list omits subunits and units hidden in transports. It covers both teams even outside the camera. A unit that leaves this list loses its ID. Look it up again if it returns. Never carry IDs across missions. Check for `nil` before editing a saved ID. By default, stale IDs, out-of-range changes and edits to invincible units stop the script. See `soft-edits` above. A frame permits at most 32 list queries, 2,048 unit reads and changes to 64 distinct units, subject to the script budget.

### Rehearse damage and recovery

```powershell
$script = 'custom/scripting/examples/stagger.lua'
$units = 'custom/scripting/examples/units.json'
cargo run --locked --manifest-path custom/scripting/Cargo.toml -- check $script 120 --units $units
```

The [fixture](examples/units.json) gives units IDs in array order starting at 1. Each change sets a unit's HP or shields before the callback. Zero removes it from the fixture. The two hits at frames 24 and 48 should produce one stagger at frame 24 and 64 visible frames. Rehearsal uses fixed positions and a status tick every eight frames. It does not simulate combat, pathfinding, regeneration or the game's exact timer phase.

Pass `-Units $units` to `pack-script.ps1` to rehearse the same case while packaging. The fixture stays out of the ZIP. Without a fixture the offline roster is empty.

## React to weapon hits

`game.hits()` returns impacts since the previous script tick, in resolution order. `game.hits(weapon)` selects a weapon ID from 0 through 129. Use the IDs from your pack's weapon data. Several attacks on a unit in one frame produce separate entries. Reading the list twice returns fresh copies of the same events.

The [example](examples/impact.lua) staggers a P6 unit only when P1 hits it with weapon 0. Substitute your own players, weapon, unit type and effect.

```lua
return function(frame, game, ui)
    local hits = game.hits(0)
    for i = 1, #hits do
        local h = hits[i]
        if h.source_slot == 1 and h.target_slot == 6 and h.target and not h.fatal then
            local u = game.unit(h.target)
            if u and not u.invincible and not u.building then game.stun(u.id, 8) end
        end
    end
end
```

| Field | Meaning |
| --- | --- |
| `weapon` | Weapon ID supplied by the engine. |
| `source`, `target` | Mission unit IDs when available. A projectile may outlive its shooter. An ID can have retired since impact. Check for `nil` and look the unit up before editing it. |
| `source_slot`, `target_slot` | Player credited for the attack (0 if unknown) and target owner at impact. Targets are P1 through P8. |
| `source_type`, `target_type` | Unit types at impact. The attacking unit may be unavailable. For a turret the client looks up its parent. |
| `hp256`, `shields256` | Health and shield loss during weapon resolution, in 1/256 points. A shield-only hit has zero `hp256`. |
| `fatal` | The target died during the impact. A later impact in the same frame could also have removed the target before the callback. |

This feed covers damage passing through the engine's weapon resolver. Misses, hits without health or shield loss, direct script health edits and map-trigger deletions produce no impact. Other damage paths can change HP without producing a hit. Per frame the client accepts 512 impacts and scripts can make 32 queries and copy up to 1,024 records in total. Exceeding a limit stops the script.

```powershell
cargo run --locked --manifest-path custom/scripting/Cargo.toml -- check custom/scripting/examples/impact.lua 40 --units custom/scripting/examples/impacts.json
```

The [fixture](examples/impacts.json) has an ordinary HP change at frame 3, a hit from weapon 2 at 8 and one from weapon 0 at 34. Expect `weaponHits` 2 and `firstUnitWrite` 34. Add both `source` (a fixture unit ID) and `weapon` to a change to simulate a hit. Set the resulting whole `hp` or `shields`. Hits must reduce at least one and cannot heal. The tool applies changes in file order within each frame.

## Connect buttons to gameplay

`ui.button(id, label, x, y, w, h)` offers a button to both players. Add a final map slot to show it only to that player. Use a distinct ID from 1 to 65535, a single line up to 128 UTF-8 bytes and a rectangle inside the canvas. An empty string creates a click area over your own drawing. The button drawn last wins on overlap. Use at most 32 buttons per frame. Buttons count toward the drawing limit.

```lua
return function(frame, game, ui)
    local actions = game.actions()
    for i = 1, #actions do
        local a = actions[i]
        if a.id == 7 and game.minerals(a.slot) >= 50 then
            game.set_minerals(a.slot, game.minerals(a.slot) - 50)
            game.set_gas(a.slot, game.gas(a.slot) + 25)
        end
    end
    ui.button(7, "Convert 50 minerals", 48, 286, 260, 48)
end
```

Only the game client handles mouse input. A press and release on the same button submits a request through the ordinary synchronized turn queue. It takes a few frames to arrive. `game.actions()` returns copies of this tick's accepted requests, ordered by sender slot. Each has `id`, `slot` and `issued` (the frame shown when pressed). The current script frame is the delivery frame. No local pointer position, clock or raw chat reaches Lua.

The client takes the sender from the turn owner. It checks that the button was available to that slot when pressed and has stayed open through the previous tick. It ignores stale, repeated and wrong-slot requests. The limit is one accepted action per slot per frame, up to 240 frames after the press. Use a different ID when repurposing an existing control. Read `game.actions()` at most 32 times in a frame. Recheck costs, targets and cooldowns when acting. The player may have spent the resources while the request was in transit.

The [supply transfer](examples/transfer.lua) lets each player spend 50 minerals once to give the other player 25 gas. The [rehearsal](examples/actions.json) sets initial balances, then delivers two legitimate clicks, one wrong-player request and a duplicate.

```powershell
cargo run --locked --manifest-path custom/scripting/Cargo.toml -- check custom/scripting/examples/transfer.lua 48 --units custom/scripting/examples/actions.json
```

Expect `actionsAccepted` 2, `actionsIgnored` 2 and final balances of 50 minerals and 25 gas each. A fixture can combine `resources` (one row per slot with initial `minerals` and `gas`), `units`, `changes` and `actions`. Each action includes `frame` (delivery), `issued`, `slot` and `id`. Set `issued` earlier than `frame`. Fixtures stay outside the ZIP.

## Test a solo script

Run [the solo playtest](../MODS.md#test-a-solo-scenario) with the reviewed client and a project that specifies one human. Inspect `outcome` on completion. A script that fails during a live game can report `players[0].script.stoppedAt` even when the launcher stops the game. Rehearse through that frame with matching fixture data. For the [solo regression test](../../windows/check-script-solo.ps1), use the current Script Kit with a newly built client. The test covers a P3 victory with a script, a plain defeat, early cancellation and a deliberate script error at frame 96.

## Test a live pair

Close other games. Use a trusted build and [prepared player and kit downloads](../../windows/README.md#check-an-update-without-starting-a-game). Run the following for the reviewed example only. Confirm the client is the binary you built. Both commands launch real games on isolated profiles.

```powershell
$hash = (Get-FileHash -LiteralPath $client -Algorithm SHA256).Hash.ToLowerInvariant()
node windows/desktop-audit.mjs release mod --lua --trusted-client $client $hash
node windows/desktop-audit.mjs release mod
```

The first exercise checks script loading, rendering calls, snapshot reads, resources at frame 240, a retry, branching, changed player slots and host-only saves. The second checks the ordinary client. A render call alone cannot confirm how the HUD looks on screen. Test the intended resolutions and both PCs before sharing.

### Compare a live encounter with and without stun

Use the v0.3.0 player prepared above and a kit with `playtest` and `triggers`. The original v0.3.0 kit predates those commands. To build the kit for this exercise, run the following from the branch after preparing the player. Set the installation path for your PC. Run only with your reviewed unit-capable client.

```powershell
$player = Get-Content .\local\release-package.json -Raw | ConvertFrom-Json
.\windows\build-custom.ps1 -KitOnly -Base $player.host
$kit = (Get-Content .\local\custom.json -Raw | ConvertFrom-Json).kit
.\windows\check-script-units.ps1 -Kit $kit -Client $client -TrustSha256 $hash -Install 'C:\Program Files (x86)\StarCraft'
```

The [encounter script](tests/encounter.lua) runs on a disposable map with a P6 Zergling near a P1 Marine. It changes the Marine's HP twice, delays its attacks, changes a P2 Zealot's shields and checks the values on later frames. The test repeats the encounter with a 12-tick stun. A [third run](tests/reaction.lua) uses `stagger.lua` to respond to actual HP loss during combat. Add `-ReactionOnly` to repeat just that run. The [fourth run](tests/hits.lua) checks the weapon-specific example. Use `-HitsOnly` to repeat it. The scripts record their observations in the fixture's unused resource counters for both roles to compare. Keep these diagnostics out of playable projects.

On the local pair, both clients reported the following observations at frame 240 and agreed to retry at frame 312. Each new game has its own seed. Compare the two players within one game and expect the timing to vary across runs. The scripted stun uses a game status timer. It leaves sprite animations to the game.

| C01 Regular with P1 and P2 | First active frame observed | First Zergling movement | First damage to Marine |
| --- | --- | --- | --- |
| Control | 1 | 6 | 19 |
| 12-tick stun at start | 94 | 101 | 114 |

In the damage reaction run, the Zergling first hit the Marine at frame 22. The Marine's shot reduced the Zergling's HP at frame 34. The example applied an eight-tick stun, the Zergling recovered at frame 94 and it hit the Marine again at frame 96. Both local players reported these frames. This exercise used a synthetic encounter on build 13515. Separate-PC play and other unit types still need live testing.

In the fourth run a P2 Ghost and a P1 Marine both hit one P6 Zergling. Only the Marine triggered the example. Both players saw the Ghost's weapon 2 at frame 13, a separate shield hit on a P2 Zealot at 20, the Marine's weapon 0 at 34 and the fatal impact at 56. They confirmed the same state at 240 and retried at 312.

### Test a custom HUD

With the same settings and the branch's updated Map Kit, run the [HUD check](../../windows/check-script-hud.ps1).

```powershell
.\windows\check-script-hud.ps1 -Kit $kit -Client $client -TrustSha256 $hash -Install 'C:\Program Files (x86)\StarCraft'
```

Both local clients opened the script and PNG, drew a texture, changed cells, agreed at frame 240 and retried at 312. The operator, both lines and the progress bar were visible in a 640 by 480 game window. The test checks log evidence. Inspect your own art at the intended display sizes. The `playtest` report includes a `script` section per player with readiness, drawing, texture and animation observations. A texture is counted as animated when the renderer sees a second cell on it.

### Test two real clicks

```powershell
.\windows\check-script-hud.ps1 -Actions -Kit $kit -Client $client -TrustSha256 $hash -Install 'C:\Program Files (x86)\StarCraft'
```

This interactive variant gives both players 100 minerals. Click **Send** once in each game window during the first minute. The test checks the action records on both clients and the synchronized balances at frame 1440. The kit reports `actionCount` and up to eight `recentActions`. The local pair accepted P2's click from frame 163 at frame 167, then P1's from frame 416 at 421. Both displayed and reported 50 minerals and 25 gas each. Those arrival times depend on when the players click.

## Prototype results

The v0.3.0 player on StarCraft build 13515 ran the scripted and ordinary fixtures in separate local pairs. Host and guest agreed at frame 240 and reported the following results at frame 312. Both roles observed 75 gas for each human in every round.

| Mission | Slots | Scripted minerals | Ordinary minerals | Outcome on both clients |
| --- | --- | --- | --- | --- |
| C01 Regular | P1, P2 | 275, 250 | 250, 250 | Retry |
| C01 Easy | P1, P2 | 275, 250 | 250, 250 | Branch 3 to C03 |
| C03 Regular | P3, P8 | 250, 250 | 250, 250 | End |

All six scripted processes logged a drawing call. Each pair finished with a completed host save. Two separately packaged edits changed the grant from 25 to 45, producing distinct pack codes with the same client. The live fixture used 25.

For a failure check on a disposable fixture, trigger `game.set_gas(10, 1)` at frame 96 after a valid write. A rehearsal ending at frame 32 misses this error. The live pair confirmed both snapshots and then stopped before frame 240 without a result. v0.3.0 can report only a generic launcher or room failure here. Run `cargo run --locked --manifest-path $manifest -- check $script 240` on the faulty source to see the failing frame and slot range. If an error depends on in-game counters, reproduce those conditions separately.

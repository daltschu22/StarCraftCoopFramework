# Lua scripting for StarCraft Mod Framework

Use a shared script client to try game rules, control [individual units](#work-with-units) and draw your own HUD. Edit the Lua file and rebuild the pack for each change. The same client can run different projects. Ordinary maps, data packs and [native extensions](../extensions/README.md) keep their existing paths.

This build targets trusted private games on Windows x64, StarCraft build 13515. Use the same launcher on both PCs. Its included Lua client runs compatible scripts in `assets/scmod/script.json` by default when you play. Review the script and the launcher independently. Restricted Lua is experimental. The native game client has full user permissions. Never use a modified client on Battle.net.

**Start with the [Map Kit quick start](QUICKSTART.md).** The matching download includes the examples, `LUA-API.md`, `scmod-script.exe` for offline checks and `coop-pack.exe script` for creating a new ZIP. It pins the included Lua client automatically. The [Windows guide](../../windows/README.md#build-the-script-kit) covers developer builds.

## Build Dustline Outpost

This [one-map co-op example](QUICKSTART.md#run-a-quest-board-on-one-map) lets each commander accept, complete and turn in jobs independently. Both boards run inside the same mission.

From the checkout on Windows, use the verified reference ZIP and StormLib prepared for the [live checks](../../windows/README.md). The [map generator](outpost.py) reads the editor validation table from the verified BP02 scenario. It generates the terrain, squads, switches and both endings. Choose a fresh destination and set `$kit` to the extracted Map Kit that matches your launcher.

```powershell
$kit = 'C:\Tools\Map Kit'
$examples = '.\custom\scripting\examples'
python .\custom\scripting\outpost.py .\local\Dustline
$built = & "$kit\coop-pack.exe" script .\local\Dustline .\local\Dustline-Outpost.zip `
    --lua "$examples\outpost.lua" --config "$examples\outpost.json" `
    --units "$examples\outpost-field.json" --frames 240 | ConvertFrom-Json
if (!$built.ok) { throw $built.error }
& "$kit\coop-pack.exe" verify .\local\Dustline-Outpost.zip --sha256 $built.archiveSha256
```

Share only the resulting ZIP. Use **Open file…** and review the scripts on each PC. Both players need the same pack code. Keep the original ZIP to resume an older save after editing a job.

See the [Dustline play checks](../../docs/AUDIT.md#dustline-play-checks) for the two-player results and the autosave recovery test.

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

From the matching extracted Map Kit, set your own paths and choose a new ZIP outside the source project.

```powershell
.\coop-pack.exe script 'C:\Maps\Signal' 'C:\Share\Signal-v1.zip' --lua .\examples\dispatch.lua
```

Review the mod and choose **Open file…** on the launcher home screen to select the ZIP. Enable **Game settings → Ask before running Lua scripts** to require **Allow scripts** on this PC. For co-op, either give your friend the verified ZIP or offer it through the private room. When a pack targets another build, the desktop can still offer the included client if it supports the script’s API and requested features. Gameplay may differ. Use the same launcher on both PCs.

### Build a separate client from source

Use this path for development or a custom build. Build the reviewed client once from this checkout in a new output directory. Keep the same binary on both PCs. Recompiling may change its SHA-256.

Use a current build. Earlier builds without the `unwind=1` marker could terminate the game on a script error. The Lua-only patch selects `panic = "unwind"` for Windows callbacks in debug and release. The runtime rejects an abort profile at compile time.

```powershell
.\windows\build-client.ps1 -Lua -Output .\local\lua-client
$client = '.\local\lua-client\shieldbattery_64.dll'
$kit = 'C:\Tools\Map Kit'
$project = 'C:\Maps\Signal'
.\windows\pack-script.ps1 -Kit $kit -Client $client -Project $project -Script $script -Output 'C:\Share\Signal-v1.zip'
```

Use a map, campaign, data-only project or kit ZIP as the starting point. For the example choose an active P1. Leave the Lua source outside the project. The helper makes a copy, pins the client, rehearses through frame 480 by default, builds the ZIP and checks the mission descriptions and map hashes against the original. Use `-LastFrame` for a different end frame up to 518400. It refuses a conflicting declared client, an existing script document or an existing output ZIP. Check legacy projects for undeclared custom code first. A project that already depends on another client needs an explicit integration with its author.

To iterate, edit the Lua, keep the same base project and choose another ZIP name. Check both codes. Editing a script changes pack identity, co-op compatibility and the custom save. Preserve earlier packs to continue old campaigns.

For a custom development build only, keep the verified ZIP and exact trusted client separate. Supply notices and publish the full SHA-256 through an independent channel. Both players use **Developer options…** to verify the local file. Follow the [client approval guide](../MODS.md#require-a-separate-game-client).

## Write your own behavior

Run the PowerShell examples below from the extracted Map Kit folder. The included checker can run each one without StarCraft or a Rust installation. It uses the example files in `examples`. Each check runs offline and leaves the pack and your saves unchanged.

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

Lua 5.4 language features include locals, closures, tables, numeric loops and integer arithmetic. Use `//` for integer division. API 1 exposes no standard library, filesystem, networking, code loader, clock, random source or local input. Both PCs must compute the same changes from synchronized game state. Use named capabilities for orders and spawning. Lua mods do not support replay playback.

The versioned document contains `api` (1), `source` (the UTF-8 Lua text) and an optional `images` list of filenames. Generate it with the kit. Legacy scripts have a 64 KiB source limit, 128 KiB document limit, 2 MiB Lua allocation limit and 128 drawing commands per frame. The instruction hook allows roughly 50,000 instructions per load or frame. Up to 64 distinct counter writes are allowed per frame. A failed frame discards its writes, clears the overlay and reports failure to the launcher. The game log includes a bounded `SCMOD_SCRIPT detail` record with the source and line where available. Check `script.error` and `script.stoppedAt` in a playtest report.

### Measure the instruction budget

Read `instructions` in the JSON from `scmod-script.exe check` or `script.instructions` from `coop-pack.exe script`. The report separates the initial `load` from `peak`, the highest count in a callback, and `peakFrame`, the first frame to reach it. The hook samples in blocks of 500 instructions. A short callback can show zero. Leave headroom below the 50,000 limit for busy frames. A failed callback contributes to the peak and the error includes its frame and Lua line when available.

Use `--units` to exercise the busiest encounter, including hits and actions. An empty fixture can skip most of the work. Compare with `script.instructions` in each player's asset report after a private playtest. These counts measure Lua instructions. Native calls, rendering time and memory have separate costs. The script cannot read these measurements.

## Choose capabilities

Pass `--config` to `coop-pack script` and `scmod-script check`. Keep the config and Lua files outside the pack. Start with [briefing.json](examples/briefing.json) and [briefing.lua](examples/briefing.lua). The kit checks every required name against the selected client's capability record, and the runtime rejects unknown names. These checks establish compatibility. Each player should review the mod before playing. Only a separate native client requires choosing a DLL.

| Requirement | Calls and behavior |
| --- | --- |
| `switches` | `game.switch(1..256)` reads a trigger switch. `game.set_switch(id, boolean)` stages a change visible immediately to Lua. The last write wins and commits only after a successful tick. Reserve these switches in your map. |
| `locations` | `game.location(1..255)` returns a fresh copy of `left`, `top`, `right`, `bottom` in map pixels and `flags`. Bounds keep their editor order, including inverted locations. Unused rows default to zero. |
| `nearby` | `game.nearby(x,y,radius[,slot[,type]])` lists active unit IDs in ascending order, including centers exactly on the radius. Coordinates are integers from 0 to 16384 and radius is 0 to 32768 pixels. Pass `nil` for any slot. Shares the 32 scans per tick with `game.units`. Pending removals are excluded. |
| `diagnostics` | `game.log(text)` stages a single-line author note, up to 512 characters. Excess calls return false after 8 notes per frame or 2,000 per mission. Local logs may contain authored text. |
| `soft-edits` | The four health, shield, stun and cooldown edits return true when staged, false for inactive or invincible units and unsupported unit kinds. Wrong types and ranges still stop the script. |
| `stun-control` | Replace or clear the native Maelstrom timer with `game.set_stun`. Requires the v0.4.1 client or later. |
| `helpers` | Integer `min`, `max`, `abs`, `clamp`, `isqrt` and `distance`. Dense list `insert`, `remove`, `concat`, stable `sort` and `ipairs`. Ordered `pairs` visits integer keys in ascending order then strings in byte order. Text `format`, `sub` and `len` work in bytes. The `math`, `table` and `string` names are also available. Use `%s`, `%d`, `%i`, `%x`, `%X` or `%%`. Only scalars can be formatted or passed to `tostring`. Limit lists to 4,096 elements and strings returned by helpers to 4,096 bytes. |
| `modules` | Declare `sources` as a dictionary of names and neighboring Lua filenames. Use `import("palette")` to get the module's return value once per mission. Declare `data` as a list of filenames under `assets/scmod/data/` and call `game.data("dispatch.json")`. The returned table persists locally within the script. |
| `info` | `game.info()` returns a fresh table with `mission` (`C01` etc.), `difficulty` (`regular` or `easy`), `humans` (physical slots, starting at 1) and `solo`. An older launcher can use the kit's embedded table of staged map hashes. |
| `hud` and `world` | Either enables 512 drawing commands per frame, including scope changes. Combined text stays under 64 KiB per frame. See below for the calls each enables. |
| `orders` | [Map queries, orders, movement, creation and removal](#direct-units) |
| `appearance` and `animations` | [Facing, lift and layer](#change-a-pose) with the first, `game.play` with the second |
| `damage` | [Weapon damage scaling and per-unit survival](#protect-a-unit-before-the-next-hit) |
| `sound` | [Game effects, WAV and Ogg cues](#time-audio-and-captions) |
| `targeting` and `selection` | [Map point buttons and synchronized selections](#choose-a-map-point) |
| `commands` | [Filter native command cards](#filter-command-cards) by icon |
| `save` | [Keep choices across missions](#keep-choices-across-missions) on matching launchers |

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

Try the portrait supplied in the Map Kit.

```powershell
.\scmod-script.exe check .\examples\radio.lua 480 --images .\examples\ui
```

For a playable copy, use `coop-pack.exe init` to make a new editable mod or use a copy of your project. Enable `"assets": true` in `mod.json`, copy `examples/ui/operator.png` into `assets/scmod/ui/` and package with `--lua .\examples\radio.lua`. Follow **Add your own artwork** in the Map Kit's `SCRIPTING.md` for the full steps.

The offline check should list `operator.png` as 128 by 32 with 240 visible frames. You can combine `--images` and `--units` in either order. Packaging reads the project's image folder automatically. For an existing asset checksum index, update it to include the new art before packaging.

- Use flat lowercase PNG names with letters, digits, `_` and `-`, up to 80 bytes including `.png`. Reserve this folder for the HUD. The client loads only declared names from the verified snapshot.
- Use static PNGs up to 2048 by 2048 pixels and 16 MiB per file. A project can use up to 64 images, 64 MiB encoded and 16,777,216 pixels combined. Use a sheet for animation. Each cell must be a whole number of pixels.
- Use integer positions and positive display sizes up to 4096. The optional grid arguments must appear together. Cell numbers advance left to right, then top to bottom. Drawing a missing file or an invalid cell fails the frame.

## Work with units

Use the matching Map Kit for authoring and automated playtests. Keep the original ZIP and launcher to reproduce the behavior of an earlier build.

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
| `game.set_stun(id, ticks)` | With `stun-control`, set the timer to exactly 0–255 ticks. Zero clears it. Returns false for an inactive, invincible or building unit. Invalid arguments stop the script. |

Stun edits apply in call order. After a clear, a fresh `game.unit(id)` and a subsequent `game.order` see the new timer in the same callback. Other disables such as Stasis or Lockdown still apply. The setter replaces the native timer even if another effect started it. Only use it when the script owns that timer.

Exact state includes `hp256` in 1/256 HP, `facing` clockwise from north, `target` (unit ID or `nil`), `target_x`, `target_y`, `animation`, `lift`, `layer` and `kills`. Other fields include `id`, `slot`, `type`, map-pixel `x` and `y`, `hp`, `max_hp`, `shields`, `max_shields`, `energy`, the current `order` number, `air`, `building`, `invincible`, `disabled`, `stun_ticks`, `ground_cooldown` and `air_cooldown`. Use absolute player slots 1–8 and type IDs 0–227. Resource and unit edits commit together after the entire callback succeeds.

IDs refer to completed, living units and buildings on the active list. The list omits subunits and units hidden in transports. It covers both teams even outside the camera. A unit that leaves this list loses its ID. Look it up again if it returns. Never carry IDs across missions. Check for `nil` before editing a saved ID. By default, stale IDs, out-of-range changes and edits to invincible units stop the script. See `soft-edits` above. A frame permits at most 32 list queries, 2,048 unit reads and changes to 64 distinct units, subject to the script budget.

### Direct units

With `orders`, `game.map()` returns pixel `width` and `height`. Coordinates start at zero. `game.walkable(x,y)` queries terrain at the minitile, independent of unit collisions. `game.allied(a,b)` checks how slot A treats B. Edits return true for an accepted request and false when the unit cannot be used. Read a new snapshot on a later frame to check what the engine did.

With `routing`, call `local path, reason = game.route(x, y, goalX, goalY, size)` once per frame. The native client searches the current terrain at 8-pixel intervals for a square footprint of 8, 16, 24 or 32 pixels. A successful path is an ordered list of points with `x` and `y`, ending at the exact destination. Failure returns `nil` with `blocked`, `unreachable` or `limit`. Searches stop at 4,096 nodes, 65,536 terrain probes or 128 waypoints. The checker uses the same algorithm on its fixture. Unit and building collisions still need live checks. This query issues no commands. Use `orders` separately to move a squad, and give subsequent player input priority.

The experimental `barracks-vulture` capability moves Train Vulture from the Factory to a free Barracks slot for all players in this mission. It requires stock prerequisites and command rows, cannot be mixed with command filtering and ends when the game exits. Costs, supply, cancellation, training and rally orders use the normal game queue. The observer in `examples/native-production.lua` requests this change through `examples/native-production.json`. Check the map's Vulture permissions and consider computer build orders before enabling it.

| Call | Behavior |
| --- | --- |
| `game.order(id, name, ...)` | Use `"stop"` or `"hold"` alone, `"attack"` with a unit ID, or `"move"`, `"attack_move"` and `"patrol"` with x and y or another unit's ID. For those last three, a unit supplies its current position. The engine can defer or reject a request. |
| `game.set_energy(id, points)` | Set 0–255 whole points. The engine can apply its normal caps on later ticks. |
| `game.move_to(id,x,y)` | Reposition a mobile unit directly. Keep the full footprint on the map. Check terrain and clearance yourself. |
| `game.create(slot,type,x,y)` | Request creation of one supported mobile unit. Look for a new ID on subsequent ticks. Space, the unit limit and type restrictions still apply. |
| `game.remove(id)` | Remove without normal death credit. Overlapping units of the same type and owner can make a removal ambiguous, in which case the request returns false. |
| `game.kill(id[,by])` | Use normal game death processing. Supply an active attacker for kill credit. An explicit kill bypasses weapon rules. |

The client checks each handle against the original unit identity immediately before dispatch. For example, removing a parent can also retire a linked unit. If that unit was an attack target or a credited attacker, the client skips the affected order or kill. A replacement in the old slot cannot inherit the request. Check the following tick before assuming a requested action succeeded.

Stage up to 64 distinct orders, 64 moves, 16 deaths or removals together and 8 spawn requests per tick. The last order or move for each handle wins. A pending ending retires the handle and cancels its pending edits. Commit order is unit edits, removals, direct moves, orders, kills, spawns, then counter writes. Keep trigger counters used for credit separate from explicit counter writes.

The checker records `unitEventCount` and up to 256 `unitEvents`. It simulates new handles, order targets, direct moves, edits and scripted deaths. It uses the first fixture unit of the requested type as a spawn template or 1 HP if none exists. It skips pathfinding, collisions and real engine animations. In a fixture, `blocked` is a list of map points whose 8-pixel minitiles are blocked, `allies` is a list of directed slot pairs and `selected` maps slot numbers to unit ID lists.

For larger battles, read a sorted roster once and rotate through a bounded number of neighbors. The [100-unit exercise](tests/operations.rs) uses 400 distance checks and 100 world markers per tick for 120 frames in two VMs. Both dense and sparse arrangements fit the budget. A full all-pairs loop exceeded it.

### Change a pose

Use `appearance` for `game.set_facing(id,0..255)`, `game.set_lift(id,0..127)` and `game.set_layer(id,0..31)`. Lift moves the main image upward in pixels and leaves separate shadow images alone. Drawing changes do not turn a ground unit into an air unit.

Enable `animations` for `game.play(id,animation[,script])`. Omit the script number to return to the image's own script. A missing entry, empty animation or shorter replacement table returns false. Use animation indices 0–27. A current action can start a new animation, so check `game.unit(id).animation` on the next frame. Use `game.kill` for deaths. Select animations appropriate to the unit and its art. Animation code can affect attacks, motion and synchronization.

The live client checks the installed animation table or the pack's `assets/scripts/iscript.bin`. If present, `assets/sd/scripts/iscript.bin` must match it. The checker validates the directory and start offsets. This does not validate every possible script instruction or sprite frame. For offline pose tests, give each relevant fixture unit its original numeric `script` and pass `--iscript PATH`. The kit picks up a pack's tables automatically. Without a table, use a separate fixture for the other checks and test stock animations in the game.

The v0.4.1 Map Kit skips pack entries with an unsupported header layout. Read `script.warnings` and `script.skippedAnimations` in a pack preview, or `warnings` and `skippedAnimations` from the standalone checker. The pack keeps its original bytes. A skipped script is unavailable as either the original or replacement in `game.play`. Rebuild it as a standard SCPE table if you need it. A client must advertise `partial-animations` to accept a pack with skipped entries. Broken directories, overlapping headers, invalid standard start offsets, mismatched SD data and tables with no supported entries still fail.

### Rehearse damage and recovery

```powershell
.\scmod-script.exe check .\examples\stagger.lua 120 --units .\examples\units.json
.\scmod-script.exe check .\examples\recovery.lua 13 --config .\examples\recovery.json --units .\examples\units.json
```

The [fixture](examples/units.json) gives units IDs in array order starting at 1. Each change sets a unit's HP or shields before the callback. Zero removes it from the fixture. The two hits at frames 24 and 48 should produce one stagger at frame 24 and 64 visible frames. Rehearsal uses fixed positions and a status tick every eight frames. It does not simulate combat, pathfinding, regeneration or the game's exact timer phase.

The [recovery example](examples/recovery.lua) uses [stun-control and orders](examples/recovery.json) to hold the unit for 13 frames. It allows extra ticks up front, clears the timer on frame 13 and requests movement immediately. Check `unitEvents` for the edit and order on that frame. The engine decides when actual movement starts.

Pass `--units .\examples\units.json` to `coop-pack script` to rehearse the same case while packaging. The fixture stays out of the ZIP. Without a fixture the offline roster is empty.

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
| `raw_hp256` | HP loss offered to the engine after shields and armor, before script rules. Can exceed remaining HP. |
| `fatal` | The target died during the impact. A later impact in the same frame could also have removed the target before the callback. |

This feed covers damage passing through the engine's weapon resolver. A scaled or protected hit can have positive raw damage and zero final loss. Misses, direct script health edits and map-trigger deletions produce no impact. Other damage paths can change HP without producing a hit.

Each tick retains the first 512 impacts in resolution order. A HUD or other script that skips the list continues through overflow. By default, reading an overflowing list with `game.hits()` or `game.hits(weapon)` stops the script before it can see partial results. A weapon filter applies after the global limit.

For large battles, call `game.hits_dropped()` **before** reading hits on each tick. It returns the number omitted and opts that tick into reading the retained prefix. If the count is positive, use unit state to reconcile gameplay that needs every casualty. Each tick still permits 32 queries and 1,024 copied records. Exceeding either budget stops the script.

```powershell
.\scmod-script.exe check .\examples\impact.lua 40 --units .\examples\impacts.json
```

The [fixture](examples/impacts.json) has an ordinary HP change at frame 3, a hit from weapon 2 at 8 and one from weapon 0 at 34. Expect `weaponHits` 2 and `firstUnitWrite` 34. Add both `source` (a fixture unit ID) and `weapon` to a change to simulate a hit. Set the resulting whole `hp` or `shields`. Hits must reduce at least one and cannot heal. The tool applies changes in file order within each frame.

### Protect a unit before the next hit

With `damage`, define rules during a tick. They start after it commits. The weapon resolver uses these rules without calling Lua during combat.

```lua
game.damage_rule(37, nil, 100)
game.damage_rule(37, 0, 12)
game.min_hp(target, 20)
```

This keeps ordinary damage to type 37, scales damage from weapon 0 to 12 percent and protects a particular active unit down to 20 HP. A specific weapon overrides the `nil` fallback. Types are 0–227, weapons 0–129 and percentages 0–1,000. The game applies armor and shields first. Multiply the remaining HP damage by the percentage, round down in 1/256 HP units, then apply the survival floor. A floor never heals. Use `game.min_hp(id,0)` to clear it. The call returns false for an unavailable or invincible target or a floor above the unit's maximum. Retired IDs lose their rules.

Limit the script to 256 type and weapon combinations and 64 distinct changes per tick across percentages and floors. The rules apply to the nested HP change for the tracked weapon and target. Direct edits, explicit kills, trigger deaths, self-destruction and effects outside that resolver can bypass them. Use `game.hits()` to check what happened.

To rehearse overkill, give a fixture change `raw_hp256` instead of `hp`. This is the unscaled loss, in 1/256 HP. Use `shields` for the remaining whole shield points. The [combat example](tests/combat.lua) uses the [combat fixture](tests/combat-field.json). The two live clients recorded 1,536 raw and 184 effective damage for a 12 percent hit. Repeated lethal hits left the target alive. One scripted kill gave the attacker credit.

## Time audio and captions

Enable `sound`. For a built-in effect use `game.sound(id)` or `game.sound(id,x,y)`. IDs 1–1143 refer to the original table in build 13515. The client verifies the table before playing a cue. Replacing the underlying effect file preserves the table. A changed `rez/sfx.json` needs separate compatibility work.

For authored voice clips, put files under `assets/scmod/sound/`. List them in your configuration, for example `{"requires":["hud","sound"],"sounds":["all-clear.ogg"]}`. The kit reads the pack folder automatically. For a standalone check pass `--sounds PATH_TO_SOUND_FOLDER`.

```lua
local until_frame = 0
return function(f,g,ui)
    ui.only(2)
    if f==24 then
        ui.sound("all-clear.ogg",80)
        until_frame=f+ui.sound_frames("all-clear.ogg")
    end
    if f<until_frame then
        ui.text_box(42,110,360,18,0xffffffff,"The road is clear.")
    end
end
```

`ui.sound(name[,volume])` starts or restarts a clip at 0–100 percent. `ui.stop_sound(name)` interrupts it. Both respect `ui.only`, which resets each frame. The local mixer follows the game's sound settings. `ui.sound_frames(name)` divides the decoded duration by 42 ms per simulation frame and rounds up. Timing is fixed even on a muted PC. Slower game speeds and pauses can change perceived timing. Local playback cannot advance the mission. See the [three-caption exercise](tests/voices.lua).

Use PCM WAV or Ogg Vorbis with one or two channels at 8–48 kHz. Use at most 128 files with lowercase names, 16 MiB and 120 seconds per file, 128 MiB total encoded and 128 MiB total decoded as signed 16-bit samples. Limit starts and stops together to 16 per frame. The mixer keeps eight simultaneous clips and replaces the oldest when full. The checker reports `soundFrames`, `soundCount` and up to 256 `soundEvents`. The playtest reports local starts and stops for up to 64 events, a game cue and whether the device accepted an output buffer. Muted playtests use silence.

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
.\scmod-script.exe check .\examples\transfer.lua 48 --units .\examples\actions.json
```

Expect `actionsAccepted` 2, `actionsIgnored` 2 and final balances of 50 minerals and 25 gas each. A fixture can combine `resources` (one row per slot with initial `minerals` and `gas`), `units`, `changes` and `actions`. Each action includes `frame` (delivery), `issued`, `slot` and `id`. Set `issued` earlier than `frame`. Fixtures stay outside the ZIP.

### Choose a map point

Enable `targeting` for `ui.target_button(id,label,x,y,w,h[,slot])`. Click the button and then the playfield. Right-click, Escape or focus loss cancels. A validated request includes `action.x` and `action.y` in map pixels. The turn sends a point, so the script can resolve a nearby unit at delivery. Reject invalid targets and unaffordable actions again at that time. A fixture supplies both `x` and `y`. Ordinary buttons keep their original format.

Enable `selection` to use `game.selected(slot)`. It returns up to 12 active handles in simulation selection order. An unsent local highlight is unavailable. The [beacon](examples/beacon.lua) orders the selected player's units, draws a shared marker and exposes the point and frame as test counters. Remove those counter writes in your own mission.

```powershell
.\scmod-script.exe check .\examples\beacon.lua 48 --config .\examples\beacon.json --units .\examples\beacon-field.json
```

### Filter command cards

Enable `commands` and supply a fixed list per type. For example, `{"requires":["commands"],"commands":{"106":{"keep":[7,286,236]}}}` keeps three icons on the Command Center. IDs are decimal unit types 0–227. Up to 64 distinct icon numbers are allowed per type. An empty list hides the entire card. The game checks every requested card and icon before applying the filter once. The test report gives original rows, kept rows and distinct retained icons. Several conditional rows can use one icon. Their ordering and behavior stay native.

This filters presentation. It does not remove a unit's underlying abilities or authorize commands. Test keyboard shortcuts, queued actions and any alternate cards separately. Use map technology and availability settings for gameplay restrictions.

## Rehearse a long mission

The offline checker accepts up to 3,400 units, a 4 MiB fixture and a final frame of 518400 (six hours at 24 simulation frames per second). The same frame limit applies to scheduled changes and player input. The checker simulates scripted effects. Measure movement, collisions, frame rate, sprite load and multiplayer sync in the game. A full offline roster does not establish live capacity.

Use numeric loops or `ipairs` over the sorted roster, spread expensive work across ticks and watch `instructions.peak`. The checker reports total `weaponHits` and `hitsDropped`. Try a dense volley with at least 513 hits on one frame and compare both machines.

## Keep choices across missions

Add `"save"` to `requires` for a solo or two-player campaign. The Map Kit adds `"campaignValues":1` to the outer `mod.json`. Both players need a launcher with that feature and the exact approved client. The original v0.3.0 player reports an unknown mod field. Use matching launchers on both sides and keep the field intact. A solo campaign needs one human per map and a mod with `"entry": "campaign.json"`. The launcher commits the local proposal on a verified victory. On a retry at the same difficulty it loads the latest checkpoint unless the player chooses to start the mission over. Standalone solo maps have no campaign save.

```lua
return function(frame, game)
    if frame ~= 96 then return end
    local info = game.info() -- also include "info" in requires
    if info.mission == "C01" then
        game.save("stock", 25)
    elseif info.mission == "C02" then
        local n = game.saved("stock") or 0
        for i = 1, #info.humans do
            local p = info.humans[i]
            game.set_minerals(p, game.minerals(p) + n)
        end
        game.save("stock", 0)
    end
end
```

- `game.saved(key)` returns the value at mission start, or `nil` for a missing key. It stays the same for the whole attempt. Starting a new campaign at a later mission also starts empty. Plan a default for each key.
- `game.save(key, value)` proposes a value for the next checkpoint. Unchanged keys carry over. The last write to a key wins. Use Lua locals for changes you need to read immediately.
- Use up to 512 keys across the snapshot and 64 save calls per frame. Keys are case-sensitive ASCII names of 1–32 letters, digits or underscores, starting with a letter. Values are booleans, integers from −9007199254740991 through 9007199254740991, or single-line UTF-8 strings up to 512 bytes without control characters. The complete snapshot fits in 128 KiB of compact UTF-8 JSON, including escaping. Use small flags or counts. A bad write stops the script.
- Both players see the same values. Store only shared game information. The host sends the starting snapshot in the private room. Both Ready votes must include its SHA-256. At the result, the two proposals and their starting hashes must match. Only a verified win with an agreed destination or ending commits the new snapshot, in the same host transaction as the checkpoint. A defeat, failed callback, disconnect before agreement or inconsistent report preserves the starting values.
- Save identity follows the full pack. An edit to the script, maps, rules or assets starts a separate save. Keep the old ZIP and client to resume an earlier run. Room downloads contain the pack alone. The host retains the database.

### Keep two quest logs on one map

The [Dustline board](examples/outpost.lua) uses a separate job, waypoint and completion mask for each human. Both clients process the same actions. The sender's physical slot selects the board, while `ui.only` keeps the controls personal. Progress requires that player's courier to reach each objective and return to the hub. Only the final extraction requires both couriers in the same area.

```powershell
.\scmod-script.exe check .\examples\outpost.lua 24 --config .\examples\outpost.json --units .\examples\outpost-field.json --width 2048 --height 2048
```

Check the first snapshot for `dust1_job` equal to 1 and `dust2_job` equal to 2. Later changes wait for the next permitted checkpoint. On recovery the script reconstructs earned resources from the completion masks and finds each fresh courier by its owner and type.

### Resume a mission from a summary

Require `save` and `info`. Both players need the same launcher and matching Lua client. Use `game.checkpoint()` to request a shared autosave after a successful tick. It returns true when scheduled, false for duplicates or another request within 720 frames. A true return only means the script queued the request. Never use a disk write or a guest response to drive gameplay.

```lua
local wave = 0
return function(frame, game)
    if frame == 0 and game.info().resumed then
        wave = game.saved("wave") or 0
        -- Rebuild troops, resources and structures here, over several ticks.
    end
    if frame > 0 and frame % 1440 == 0 then
        game.save("wave", wave)
        game.checkpoint()
    end
end
```

The map starts fresh. Store stable counts, logical time and other state the mod can rebuild. Unit IDs and local Lua variables do not survive. On a resumed launch, `game.info().resumed` is true and `game.saved` reads the agreed autosave. A restart restores the mission's original opening values. The final proposal inherits the loaded snapshot. Reset mission-specific keys before victory if later missions should ignore them.

The host writes one recovery point per campaign after both clients agree on the frame and values and match the corresponding simulation sample. An interrupted write, disconnect or loss keeps the last valid point. The host chooses **Continue from autosave** or **Restart mission** after the guest reconnects or when retrying. Continuing uses the saved difficulty. Starting a restart or committing a verified win clears the autosave.

Use `--saved values.json --resumed true` to rehearse a recovery in the checker or Map Kit. Without `--resumed true`, the same file simulates the ordinary mission opening. The rehearsal's `checkpoint` field contains the last requested frame and values, or null. Save just the nested `values` object as the next fixture. Neither option changes the exported campaign.

Try [reserves.lua](examples/reserves.lua) with [reserves.json](examples/reserves.json). This rehearsal of C02 gives each player 25 minerals. The `saved` and `proposal` objects show the opening and proposed closing values. `--saved` accepts a JSON object for rehearsal only. It never seeds a playable campaign or changes the exported ZIP.

```powershell
.\scmod-script.exe check .\examples\reserves.lua 240 --config .\examples\reserves.json --mission C02 --saved .\examples\reserves-start.json
```

Use the same options with `coop-pack script` in the Map Kit. For a live campaign, use [the two-launcher tests](../../windows/README.md#test-saved-campaign-choices). A single `playtest` starts a fresh, disposable campaign. A game log's `script.proposalReady` only reports that the game submitted a proposal. Check the next mission to verify it was kept.

## Compare graphics modes

Use `--graphics classic` or `--graphics hd` on a Map Kit `playtest` with the matching launcher. These overrides apply only to the local test. They do not edit the pack or saved preferences. The report lists the pack preference in `hdRequested` and the override in `testGraphics`. Check `players[].script.graphics` for the actual mode when the script draws at or after frame 96. A missing observation or unsupported HD installation cannot confirm the mode. Developers can also run the [pose exercise](../../windows/check-script-systems.ps1) from the source checkout.

### Rehearse a relay encounter

The [relay script](examples/relay.lua) combines a weapon reaction, timed stun, portrait and one supply button per commander. Reserve the guard's stun timer for this script. Use the matching Map Kit to verify behavior against a new Lua build.

```powershell
.\scmod-script.exe check .\examples\relay.lua 48 --config .\examples\relay.json --units .\examples\relay-field.json --images .\examples\ui
```

The [fixture](examples/relay-field.json) provides initially set `switches` and an ordered `locations` array starting at location 1. The checker carries Lua switch writes between ticks. It does not run map triggers. Without a fixture override, `coop-pack script` reads the selected mission's staged location table. The live client reads the current bounds each frame, including changes made by triggers.

## Test a solo script

Run [the solo playtest](../MODS.md#test-a-solo-scenario) with the reviewed client and a project that specifies one human. Inspect `outcome` on completion. A script that fails during a live game can report `players[0].script.stoppedAt` even when the launcher stops the game. Rehearse through that frame with matching fixture data. For the [solo regression test](../../windows/check-script-solo.ps1), use the current Script Kit with a newly built client. The test covers a P3 victory with a script, a plain defeat, early cancellation and a deliberate script error at frame 96.

## Test a live pair

Close other games. Use a trusted build and [prepared player and kit downloads](../../windows/README.md#check-an-update-without-starting-a-game). Run the following for the reviewed example only. Verify the downloads against independently trusted checksums first. Both commands launch real games on isolated profiles.

```powershell
$player = Get-Content .\local\release-package.json -Raw | ConvertFrom-Json
$client = Join-Path $player.host 'bin\lua\shieldbattery_64.dll'
$hash = (Get-FileHash -LiteralPath $client -Algorithm SHA256).Hash.ToLowerInvariant()
node windows/desktop-audit.mjs release mod --lua --bundled-lua $hash
node windows/desktop-audit.mjs release mod
```

The first exercise checks script loading, rendering calls, snapshot reads, resources at frame 240, a retry, branching, changed player slots and host-only saves. The second checks the ordinary client. A render call alone cannot confirm how the HUD looks on screen. Test the intended resolutions and both PCs before sharing.

### Compare a live encounter with and without stun

Use the same reviewed launcher and Map Kit prepared above. Set the installation path for your PC.

```powershell
$kit = $player.kit
.\windows\check-script-units.ps1 -Kit $kit -Client $client -TrustSha256 $hash -Install 'C:\Program Files (x86)\StarCraft'
```

The [encounter script](tests/encounter.lua) runs on a disposable map with a P6 Zergling near a P1 Marine. It changes the Marine's HP twice, delays its attacks, changes a P2 Zealot's shields and checks the values on later frames. The test repeats the encounter with a 12-tick stun. A [third run](tests/reaction.lua) uses `stagger.lua` to respond to actual HP loss during combat. Add `-ReactionOnly` to repeat just that run. The [fourth run](tests/hits.lua) checks the weapon-specific example. These scripts record their observations in the fixture's unused resource counters for both roles to compare.

The fifth run uses the same starting units as the fourth and checks that both players draw a HUD during combat. Use `-HitsOnly` to repeat these last two runs. The [runtime tests](tests/events.rs) supply exactly 512 and 513 impacts in a tick. The live encounter checks ordinary combat. Keep these diagnostics out of playable projects.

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

### Check gameplay and presentation together

The [system exercises](../../windows/check-script-systems.ps1) use original scenarios and isolated profiles. Run `operations`, `combat`, `poses`, `cards` and `voices` individually. Add `-Offline` for checker and packaging only. `-Case targeting` is interactive. Select P2's unit, click **Mark point** and choose a ground position. The tool compares the action and selection on the two sides. Use `-Case poses -HD` to require HD rendering. To compare with Classic, add `-Launcher PATH_TO_PREVIEW` and use `-Classic` instead of `-HD`.

Use `-Case operations -Encounter` to add an extra unit to a disposable map. This checks that the kit updates the staged map identity used by `game.info()` while keeping the original ZIP unchanged.

```powershell
.\windows\check-script-systems.ps1 -Case combat -Kit $kit -Client $client -TrustSha256 $hash -Install 'C:\Program Files (x86)\StarCraft'
```

The local pair checks C01 Regular, P1 and P2, at frame 480. Inspect the actual appearance and audio separately. The first credited finishing move also has a diagnostic `credit` record 64 frames later. It measures changes in the attacker's kill and score totals over that window, so use an isolated encounter.

### Test two real clicks

```powershell
.\windows\check-script-hud.ps1 -Actions -Kit $kit -Client $client -TrustSha256 $hash -Install 'C:\Program Files (x86)\StarCraft'
```

This interactive variant gives both players 100 minerals. Click **Send** once in each game window during the first minute. The test checks the action records on both clients and the synchronized balances at frame 1440. The kit reports `actionCount` and up to eight `recentActions`. The local pair accepted P2's click from frame 163 at frame 167, then P1's from frame 416 at 421. Both displayed and reported 50 minerals and 25 gas each. Those arrival times depend on when the players click.

## Regression checklist

Use a disposable encounter and record each player's slots, frames and results. Report local pairs and separate-PC play separately.

- **Errors and compatibility.** Rehearse an existing API 1 pack, then try a copy with an invalid `game.set_gas(10, 1)` call at frame 96. Run past that frame and check that the failure identifies the source and line. A failed callback must leave the checkpoint recoverable.
- **Presentation.** Compare the HUD at 4:3, 16:9 and 21:9, including a hidden button and a player-specific portrait. Scroll and zoom in Classic and HD. Check voice timing, skipping and cleanup after retry.
- **Combat.** Compare both players at frame 480 and after retry. Check a redirected order, a lethal hit against a 20 HP floor, shield spill and simultaneous attackers. Verify one credited death. Repeat with clustered and dispersed units.
- **Controls.** Check point selection, cancellation, stale input, hotkeys and queued commands on both PCs. Confirm both receive the same accepted position on the same frame.
- **Progress.** Follow the [campaign checks](../../windows/README.md#test-saved-campaign-choices) across a defeat, victory, slot change and host restart. Verify the next mission receives only agreed values. Finish with an ordinary map and a previously approved native pack.

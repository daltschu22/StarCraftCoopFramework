# Route a squad and pace computer attacks

These two optional Lua examples issue ordinary StarCraft orders. They run on the script-capable client and leave the game's movement code, production queues and object limits unchanged. Keep each example with the source files named by its JSON config.

## Try a route

From the Map Kit directory, rehearse a pair of squads on a synthetic battlefield in PowerShell.

```powershell
.\scmod-script.exe check .\navigation\route.lua 80 --config .\navigation\route.json --units .\navigation\field.json --width 1024 --height 768 --humans 1,2
```

P1's two Marines and P2's single Marine approach a thin wall from opposite sides. Look for three Move requests, two aimed at (480, 256) and one at (544, 320). The checker records orders and does not move units along the route. A longer offline run deliberately triggers the stalled-unit logic.

Use a copy of a solo or two-player UMS map with normal endings. Start with an unscripted project. For example, with a new output filename and the matching kit and launcher, run

```powershell
.\coop-pack.exe script C:\Maps\Crossing.scx C:\Maps\Crossing-route.zip --lua .\navigation\route.lua --config .\navigation\route.json
```

Open the ZIP, select nearby ground troops, press **Route** and click open ground. The teal circle marks the destination. Gold marks the current turn when one is needed. **Cancel** stops units that are still following this route. New player orders take precedence once observed. Choose a new point to replace a route for the same commander.

The sample uses a 16-pixel square for infantry. Change `nav.new(16)` to 8, 16, 24 or 32 pixels to approximate the largest footprint in the squad. Use actual unit sizes from your mod. Larger sizes may reject narrow paths.

### Add routing to an existing script

Merge the capabilities and sources from `route.json` with your own config. Use a single controller outside your callback. This example reserves switch 200 for a gate. Its rectangle spans pixels 960 through 1023 horizontally and 320 through 447 vertically. Replace the slot, trigger and destination with your own.

```lua
local nav = import("navigator")
local routes = nav.new(24)
return function(frame, game, ui)
    nav.gates(routes, game.switch(200) and {{960, 320, 1024, 448}} or {})
    if frame == 24 then
        local ok, result = nav.send(routes, game, 1, game.selected(1), 1408, 736, "move")
        if not ok then game.log(result) end
    end
    nav.tick(routes, frame, game)
end
```

Add `switches` to `requires` for this gate example. In the interactive demo, button IDs 841–848 route a squad and 851–858 cancel. Avoid conflicting IDs. Requests use synchronized turn selections. Each slot has one active route, up to two simultaneous routes in total. Each squad contains up to 12 units within 192 pixels of its first eligible member. Foreign, airborne, invincible, disabled and building units are ignored. For a computer squad pass a list of its handles and optionally choose `"attack_move"` instead of `"move"`. A fight can interrupt the route.

`nav.send` returns a boolean and a report or rejection reason. `routes.reports[slot]` tracks accepted orders, reroutes, arrivals and released units. The last waypoint remains a normal move or attack-move order. Arrival means the unit was observed within 32 pixels of the target. An accepted request alone does not prove movement.

- The planner scans a direct corridor in small chunks. A blocked line starts a weighted A* search. It sweeps each newly occupied strip of 8-pixel minitiles even on 32-pixel steps. The finer fallback uses 8-pixel steps. Only turns and the destination become orders.
- Each tick services one squad in rotation. The planner limits heap pops to 12 per search tick, insertions to 8,192 per resolution and waypoints to 256. A `limit` result means try a closer point. `disconnected` means the fine search found no passage. The route need not be shortest.
- Terrain comes from `game.walkable`. The check does not account for buildings or crowd collisions. Supply up to four synchronized gate rectangles in left, top, right, bottom order with the right and bottom edges excluded. Never base barriers on local visibility. After 96 frames without meaningful progress the controller tries to route around the next tile, twice at most. All causes combined are capped at eight replans per request.
- The squad shares the first unit's path. Native steering handles individual units between turns. Check tight ramps, group congestion, selection changes, cancellation and enemy contact in game. Keep the normal HUD visible.

## Pace computer attacks

```powershell
.\scmod-script.exe check .\navigation\waves.lua 60 --config .\navigation\waves.json --units .\navigation\waves-field.json --width 1024 --height 768 --humans 1,2
```

Expect 16 attack-move requests in two batches at frames 0 and 6, one requested reinforcement, and eight frames of hit markers. Package with the same script command as above, substituting `waves.lua` and `waves.json`. For your map configure **P6 as a computer** and place Marines on open ground. Change the slot and type in `waves.lua` if needed.

| Input | Purpose |
| --- | --- |
| Switch 248 and Location 1 | Queue the existing P6 Marines for an attack on the location center. Clear the switch when queued. |
| Switch 247 and Location 2 | Request one additional P6 Marine at the location center. Leave the switch set while deferred. Clear it once the request is accepted. |

Keep both locations inside the map. The example rejects human-controlled waves and checks the next batch against current handles, owners and types. It skips units with active targets. The optional reinforcement is a scripted creation with no production cost. Leave switch 247 clear to use only preplaced or normally trained troops.

`pressure.lua` uses a conservative policy for scripted activity. Call `pressure.tick` once each frame before calling `pressure.spawn`. Pass `nil` instead of `ui` to omit visual markers.

| Observation | Response |
| --- | --- |
| Ordinary play | Up to eight attack orders every six frames and one spawn request every twelve frames. Coalesce hits on one target and draw up to eight short-lived world circles scoped to their owners. |
| At least 2,800 active handles | Four attacks every twelve frames. Hold optional reinforcements and skip cosmetic markers. The roster is sampled every 24 frames. |
| At least 128 impacts in a tick | Pause new wave orders, additional spawns and markers for 24 frames after the burst. Check dropped hits first and skip incomplete lists. |

These thresholds are author choices. Change them to fit the mission. Native enemy attacks, shots already in flight, and map triggers continue. Active handles omit some objects, including hidden units. Damage events can omit misses or occur long after firing. Neither signal measures remaining sprite or projectile capacity. The script cannot guarantee a free slot or successful spawn. Verify an arrival from subsequent game state. The demo leaves a deferred scripted spawn pending while no room is available.

## Try sustained artillery

From the Map Kit, check both commanders firing at once.

```powershell
.\scmod-script.exe check .\navigation\artillery.lua 336 --config .\navigation\artillery.json --units .\navigation\artillery-field.json --width 1024 --height 768 --humans 1,2
```

Package as above with `artillery.lua` and `artillery.json`. Select up to twelve deployed Siege Tanks, press **Barrage** and aim 128–640 pixels away. **Cease fire** stops new rounds. Shots already fired land after 128 frames. This free ability lasts 192 frames, delays normal attacks and fires each eligible gun once every six frames. It adds scripted attacks without raising native bullet or sprite limits.

Each impact searches within 48 pixels, checks up to sixteen current occupants and deals six whole points to at most four hostile ground targets, shields first. Human partners, allies and invincible units are protected. Direct edits bypass armor and native weapon reactions. Lethal shots request a kill with credit if the gun is still valid. The script reserves up to four launches, four nearby queries and sixteen deaths per frame. Keep the module running every tick. A skipped update cancels outstanding shots.

The synthetic rehearsal peaks at 512 airborne rounds at frame 135. The overlay samples up to 384 arcs and 24 impact rings, with normal fog and camera clipping. Culling leaves damage unchanged. Expect 768 landed and 576 hits at frame 327. Check actual combat, visibility and frame rate separately in private play.

## Check a private game log

If your client records sync probes, use its original counts to compare two rehearsals of a battle. The following command uses the kit's Node runtime.

```powershell
.\bin\node.exe .\navigation\load-report.mjs C:\GameLogs\coop.0.log
```

Use one log from a single game. The JSON shows sampled maxima and frames for native unit and bullet lists, when present. A peak between samples can be missed. Absent counters stay unknown. The client-only pool covers local fog sprites and pylon fields. Its reservations are separate from simulation capacity. Exhaustion is a lower bound because warnings occur only on the first failure and at powers of two. Some debug builds also record high-water marks. Never ship raw logs with a mod.

For a private two-PC rehearsal, follow [Compare one co-op attempt](PAIR.md). Each commander can export a compact file while keeping raw logs private.

For a source checkout, set `SCMOD_SCRIPT` to the matching checker and run `node --test custom/navigation.test.mjs custom/pair-evidence.test.mjs`. The tests use synthetic terrain, simulated waypoint arrivals and synthetic client records. Measure real travel, timing, drawing and both clients' synchronization separately.

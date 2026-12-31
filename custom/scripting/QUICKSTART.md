# Make a Lua mod with the Map Kit

For trusted private games on Windows x64, extract the full `StarCraftCoopMapKit-<version>.zip` and open PowerShell in its folder. The kit includes the checker, examples and `LUA-API.md`. Use the launcher from the same build. Both players already have its Lua client. They need only your verified mod ZIP or a private room invitation with sharing enabled. Review any scripts before running them. Keep modified clients off Battle.net.

Check `.\coop-pack.exe --help`. These instructions use a kit that lists `script` with optional `[--client DLL]` and `playtest` with `--allow-scripts`. If a development kit requires a client path, add `--client PATH_TO_REVIEWED_DLL` to both script commands. The original v0.3.0 kit predates these tools.

## Try the examples

```powershell
.\scmod-script.exe check .\examples\impact.lua 40 --units .\examples\impacts.json
.\scmod-script.exe check .\examples\radio.lua 480 --images .\examples\ui
.\scmod-script.exe check .\examples\transfer.lua 48 --units .\examples\actions.json
```

Expect the first unit edit at frame 34, 240 frames of animation in the second example and two accepted actions with two rejected in the third. Rehearsal starts at frame zero. It runs the script against the supplied state and cannot predict engine combat or camera placement.

## Check timing and script cost

With the v0.4.1 Map Kit, run the short recovery example.

```powershell
$run = .\scmod-script.exe check .\examples\recovery.lua 13 --config .\examples\recovery.json --units .\examples\units.json | ConvertFrom-Json
$run.unitEvents
$run.instructions
```

The unit starts stunned. On frame 13 the script calls `game.set_stun(id, 0)` and requests movement. Add `"stun-control"` to your config's `requires` list to set or clear the timer. `game.stun` still only extends it. A different disable can keep the unit from moving.

Use a fixture resembling your busiest fight. Read `peak`, `peakFrame` and `limit` under `instructions`. The checker counts blocks of 500 Lua instructions, so a short example can show zero. The limit is still 50,000 per frame. Check the same fields under `script.instructions` in the kit's pack preview and live asset reports.

## Turn an existing map into a scripted ZIP

Start from a compatible map, campaign, editable mod folder or verified kit ZIP. Set these paths for your files. Pick a ZIP name that does not exist, outside the project. This example grants P1 25 minerals and draws a timer.

```powershell
$source = 'C:\Maps\Signal.scx'
$zip = 'C:\Share\Signal.zip'
$lua = '.\examples\dispatch.lua'
$plan = .\coop-pack.exe script $source --lua $lua | ConvertFrom-Json
if (!$plan.ok -or !$plan.canPackage) { throw 'Inspect the script and art report.' }
$plan.missions
$plan.packCode
$plan.script
$plan.script.warnings
$plan.script.skippedAnimations
$plan.script.instructions
$plan.art.warnings
$built = .\coop-pack.exe script $source $zip --lua $lua | ConvertFrom-Json
if (!$built.ok -or $plan.campaignSha256 -ne $built.campaignSha256) { throw 'Review the changed project.' }
.\coop-pack.exe verify $zip --sha256 $built.archiveSha256
$built.packCode
$built.mod.client
```

For a different rehearsal, pass `--frames` from 0 to 518400 and optionally `--units` with a fixture path. These options affect only rehearsal. When `canPackage` is false, inspect `art.blockers` and fix the source project before exporting. The kit includes the source in `assets/scmod/script.json` and pins the selected client's full SHA-256. The release kit uses its own client metadata, so you can package without finding a DLL or installing StarCraft. It refuses a different declared game client or an existing script. Edit your Lua separately and rebuild from the unscripted base.

## Edit and replay a fight

Use a kit whose `script` help lists `--dev`. Keep an editable base project, Lua source and fixtures separate from the build workspace. This example assumes a fresh `C:\Maps\Relay` folder containing a copy of a two-player map. For live play, put P1's rifle unit near a P6 guard of type 37 within 160 pixels of the center of location 1. Reserve switches 1, 2 and 256. Have a trigger set 256 at the start and another set 2 when switch 1 is set.

```powershell
$base = 'C:\Maps\RelayBase'
.\coop-pack.exe init 'C:\Maps\Relay' $base
if ($LASTEXITCODE) { throw 'Choose a valid source and a fresh project path.' }
$mod = Get-Content "$base\mod.json" -Raw | ConvertFrom-Json
$mod.assets = $true
$mod | ConvertTo-Json -Depth 16 | Set-Content "$base\mod.json" -Encoding utf8
New-Item -ItemType Directory -Path "$base\assets\scmod\ui" -Force
Copy-Item .\examples\ui\operator.png "$base\assets\scmod\ui"
Copy-Item .\examples\relay.lua 'C:\Maps\Fight.lua'
$inputs = @('--lua', 'C:\Maps\Fight.lua', '--config', '.\examples\relay.json',
            '--units', '.\examples\relay-field.json', '--frames', '48')
$run = .\coop-pack.exe script $base @inputs --dev 'C:\Maps\RelayBuilds' | ConvertFrom-Json
if (!$run.ok -or !$run.canPackage) { throw ($run.error, $run.art.blockers -join ' ') }
$run.script.notes
$run.script.instructions
$run.development
```

Change `local pause = 13` to `17` in `Fight.lua` and repeat the command starting with `$run =`. The fixture hits at frame 8. Recovery moves from 21 to 25. Both players send gas once. For a live rehearsal, open the reported `development.folder` in the matching launcher. Each player should review the scripts before playing.

Every successful run creates a new folder. Treat all builds as disposable and read-only. On volumes that support hard links, identical assets share storage **between builds** after byte comparison. Editing a generated asset can change older builds. Source assets are copied separately. `copiedBytes` and `reusedBytes` cover input assets only. `elapsedMs` covers the script build after source import. Delete the workspace when finished.

Export from the same editable base and compare the verified pack code before sharing.

```powershell
$zip = 'C:\Maps\RelayFinal.zip'
$built = .\coop-pack.exe script $base $zip @inputs | ConvertFrom-Json
if (!$built.ok) { throw $built.error }
$check = .\coop-pack.exe verify $zip --sha256 $built.archiveSha256 | ConvertFrom-Json
if (!$check.ok -or $check.campaignSha256 -ne $run.campaignSha256) { throw 'The rehearsal and ZIP differ.' }
$built.packCode
```

## Add your own artwork

Put your PNGs in `assets/scmod/ui` of the source mod. Set `"assets": true` in its `mod.json`. For a new copy, the following prepares the radio example from a map. Use the packaging steps above with the resulting project folder and `radio.lua`.

```powershell
$project = 'C:\Maps\RadioProject'
.\coop-pack.exe init 'C:\Maps\Signal.scx' $project
if ($LASTEXITCODE) { throw 'Choose a valid map and a new project folder.' }
$null = New-Item -Type Directory -Path "$project\assets\scmod\ui" -Force
Copy-Item -LiteralPath .\examples\ui\operator.png -Destination "$project\assets\scmod\ui"
$mod = Get-Content -LiteralPath "$project\mod.json" -Raw -Encoding utf8 | ConvertFrom-Json
$mod | Add-Member -Force NoteProperty assets $true
[IO.File]::WriteAllText("$project\mod.json", ($mod | ConvertTo-Json -Depth 32))
$source = $project
$lua = '.\examples\radio.lua'
$zip = 'C:\Share\Radio.zip'
```

The tool finds image files in the project automatically. Use lowercase filenames containing letters, digits, underscores or hyphens followed by `.png`. A sprite sheet must divide into equal cells. The example changes its four-frame portrait every six simulation frames. See the [full API and limits](https://github.com/daltschu22/StarCraftModFramework/blob/v0.4.1/custom/scripting/README.md).

## Preview a player-specific briefing

```powershell
.\scmod-script.exe check .\examples\briefing.lua 48 --config .\examples\briefing.json --images .\examples\ui --data .\examples --draw .\briefing.png --view 1680x720 --slot 1
```

Try a new filename and `--slot 2`. Only the first human sees the portrait. Both can see the marker. Use `--camera 0,0,960` to choose the map's left edge, top edge and visible width in pixels. The preview assumes clear terrain.

For this example, put `operator.png` in `assets\scmod\ui` and `dispatch.json` in `assets\scmod\data`. Keep `palette.lua` next to `briefing.json` outside the project. Use `--lua .\examples\briefing.lua --config .\examples\briefing.json` on the script command. The kit resolves named modules and packages the data. Use `--mission C01 --difficulty easy` to rehearse an Easy map if the project has one. A missing capability requires a compatible reviewed client.

## Direct units and play sound

Run the point-target example using the files included with this kit.

```powershell
.\scmod-script.exe check .\examples\beacon.lua 48 --config .\examples\beacon.json --units .\examples\beacon-field.json
```

The P2 order arrives at frame 30 and sets a target of (520,360). P1's request is ignored. Change the actor and mission rules in a copy. The example writes its test results into resources. Remove those writes for your campaign.

Use a JSON config alongside the source to opt in. For example, `{"requires":["orders","damage","appearance","soft-edits"]}` lets you direct units, filter damage and control their facing and elevation. For game animations also add `animations`. Keep matching animation data in `assets/scripts/iscript.bin` and any SD override. A bad table or incompatible unit can break a game. Check live results on both clients.

The v0.4.1 checker lists nonstandard animation headers in `skippedAnimations`. Valid entries remain available. `game.play` returns false for a skipped entry. Rebuild any skipped tables your script needs. Bad offsets, overlaps and mismatched SD files still block loading.

For a voice line, add `sound` and `hud` to `requires`. Add `"sounds":["line.wav"]` at the top level of the config. Put the file in `assets/scmod/sound/`. Use `ui.only(2)`, `ui.sound("line.wav",80)` and `ui.sound_frames("line.wav")` to play a timed line for P2. A standalone check needs `--sounds PATH_TO_SOUND_FOLDER`. The kit reads the folder while building a ZIP. `ui.stop_sound("line.wav")` ends a line early.

The [API reference](https://github.com/daltschu22/StarCraftModFramework/blob/v0.4.1/custom/scripting/README.md) has the capability names, limits, diagnostic fixtures, rules for command cards and engine behavior.

For a graphics check on the matching launcher, run `playtest` with `--graphics classic`, then `--graphics hd`. These test preferences leave the pack unchanged. A script with visible drawing after frame 96 can report the observed mode in `players[].script.graphics`. Check for empty sprites or incorrect click areas on both screens.

## Run a quest board on one map

**Dustline Outpost** gives each commander a private board in the same game. Pick different jobs or share a destination. Your Vulture carries the cargo and has a gold ring. The board sends your squad out when you choose a job. You can steer your units yourself or use the movement button to regroup. Bring your own courier inside the teal ring and press **Turn in**. You can take another job while your partner is still away.

| Job | Objective | Minerals |
| --- | --- | --- |
| Power cell | Reach the western depot | 50 |
| Cold signal | Stay inside the northern ring for 72 consecutive frames | 75 |
| Lost convoy | Scan the northeast wreck and then the southeast log for 24 frames each | 100 |

The outpost heals returning squads and replaces missing escorts. Each delivery raises your escort limit by one. Minerals track your earnings and gas counts completed jobs. Losing your courier resets your current job to its first stop. A replacement arrives after 120 frames if the other courier survives. Losing both at once ends the attempt. After two different jobs each, hold the south gate together for 96 consecutive frames to win.

Try the two-player board without launching a game.

```powershell
.\scmod-script.exe check .\examples\outpost.lua 24 --config .\examples\outpost.json --units .\examples\outpost-field.json --width 2048 --height 2048
```

The fixture sends two simultaneous choices, a click on the other player's board and a premature turn-in. Expect two accepted and two ignored. The checker issues movement orders. Test pathfinding and combat in a live game.

To adapt it, start with a 64 by 64 two-player map. Put a Vulture and three Marines per player near (1024, 1024). Place all objectives on walkable terrain. Have the allied force win on switch 1 and lose on switch 2. Remove unrelated automatic endings. Edit the `hub`, `jobs` and `gate` tables in a copy of [outpost.lua](examples/outpost.lua). Keep three jobs, two required deliveries, one courier per player and the two switch numbers unless you also update the board and triggers. The script owns both players' mineral and gas totals.

The host can continue from an agreed autosave. Each board remembers completed jobs and the current waypoint or returning cargo. Squads start back at base. Enemies, partial hold timers, positions and damage reset. Both players still have to reach the gate together.

## Carry a choice into the next mission

Use `"requires":["info","save"]` in the config of a co-op campaign. Try the sample with and without a starting snapshot.

```powershell
.\scmod-script.exe check .\examples\reserves.lua 240 --config .\examples\reserves.json --mission C01 --difficulty easy
.\scmod-script.exe check .\examples\reserves.lua 240 --config .\examples\reserves.json --mission C02 --saved .\examples\reserves-start.json
```

The first report proposes 25 supplies. The second gives both players 25 minerals and proposes an empty depot. `game.saved("stock")` always reads the starting amount. `game.save("stock", 0)` proposes a change. Up to 64 shared names and 4096 bytes of data can carry over. Keep private information out of them.

Build the pack as above using `--lua .\examples\reserves.lua --config .\examples\reserves.json` on a two-player campaign. The kit adds `campaignValues` to `mod.json`. Use the matching launcher on both PCs. Older launchers can report an unknown field. The `--saved` test file never becomes part of the ZIP. A fresh campaign starts empty. Both players must agree on a win for changes to persist. Check a defeat, a retry, the next mission and a restart from the host's save.

## Test and share

Keep the ZIP compressed. From the launcher’s home screen use **Open file…**. The included client runs compatible Lua scripts by default when you play. Each player can enable **Game settings → Ask before running Lua scripts** to require **Allow scripts**. A pack built for another Lua client can use the included client when it supports the script’s API and listed features. Gameplay may differ. A host can check **Offer this pack to my guest if missing**. The guest pastes the invitation under **Join a friend**, checks the name, size and code, and chooses **Download and join**. The room never installs a DLL. Keep previous versions for existing campaigns.

If you see **Different script client**, compare the launcher and Map Kit builds. Rebuild from the original unscripted project using the matching kit. A standard Lua pack needs no external DLL or developer approval.

For a trusted two-player Lua ZIP, extract the matching `StarCraftCoopLauncher-<version>.zip` to its own folder. Close other games. Start a private test on this PC from the Map Kit folder.

```powershell
$launcher = 'C:\Tools\Launcher'
$game = 'C:\Program Files (x86)\StarCraft'
.\coop-pack.exe playtest $zip --launcher $launcher --install $game --allow-scripts --frames 480
```

For a solo project replace `--frames 480` with `--solo --seconds 30`. Do not combine `--allow-scripts` with `--client` or `--trust-sha256`. The flag grants permission only for the kit’s matching Lua client and this test.

Use `coop-pack.exe playtest` on two-player projects with two isolated profiles to check synchronization before testing on separate PCs. The co-op report shows both players' last checkpoint, asset reads and any script drawing or button events. For a one-human project, use `playtest --solo` with `--seconds` and test both endings in **Play solo**. If a script fails, check `players[].script.stoppedAt` and rehearse through that frame. For an existing launcher session, run `.\coop-pack.exe assets PACK.zip PATH_TO_COOP_LOG` and look for `script.stoppedAt`. Share the summary, keeping raw logs private. A checkpoint alone cannot show that the mission is winnable. Follow the kit's AGENTS.md and MODS.md for the live test commands and manual checks.

The launcher selects one game client per pack. A project already using a different DLL may need that code for its mechanics. Keep it intact. Adding the scripting client will not translate another client's Rust code. Ordinary data packs and native mods can continue using their existing clients.

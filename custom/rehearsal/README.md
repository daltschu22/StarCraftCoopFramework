# Replay a fight and rehearse recovery

Run PowerShell 7 in the extracted Map Kit. Use fresh output names. Keep recordings private because they contain Lua source, input fixtures, saved values and the assets used by the checker.

## Watch Hold the Line

In this two-player exercise P1 and P2 call Marine reserves. P2 loses a Marine and a worker. The first enemy wave attacks P1. The script requests a checkpoint before the players destroy the northern Barracks.

```powershell
$example = '.\custom\rehearsal\hold-line'
.\coop-pack.exe record "$example.lua" battle.json --config "$example.json" `
    --units "$example-field.json" --frames 800 --width 2048 --height 2048
.\coop-pack.exe replay battle.json --timeline battle.html
.\coop-pack.exe replay battle.json --frames 16 --draw p2.png --slot 2 --view 1280x720
.\coop-pack.exe resume battle.json retry.json --frames 730
.\coop-pack.exe replay retry.json --timeline retry.html
```

Open `battle.html` locally. Play, pause, change speed, drag the frame slider or jump between events. Select a unit to see its type, position and HP. The view uses geometric markers. Dashed lines show issued orders. The PNG shows the Lua overlay at the selected frame. To change the world overlay view add `--camera LEFT,TOP,WIDTH` in map pixels.

On Regular the first checkpoint is at frame 720. Both banks contain 100 minerals and 25 gas. The retry regroups the surviving Marines, removes P2’s lost worker and restores P1’s wounded Marine to 17 HP. The next wave targets P2. With `--difficulty easy`, the first wave arrives at frame 720 and the checkpoint follows one frame later.

### What is verified

- **Record** bundles the exact checker inputs, hashes the checker executable and stores the full JSON report digest. Supply `--config`, `--units`, `--locations`, `--images`, `--sounds`, `--data`, `--iscript` and `--sd-iscript` as needed. Use `--saved VALUES.json --resumed true` to record a recovery from an existing value fixture.
- Default context is `--mission C01 --difficulty regular --humans 1,2 --width 8192 --height 8192 --frames 480`. Match the map’s physical slots, difficulty and pixel dimensions. The last frame is inclusive and can range from 0 to 518400. The recording accepts 48 MiB of input files and up to 80 MiB after encoding.
- **Replay** runs the original bundled inputs again with the matching local Map Kit. It checks the entire run before showing an earlier frame. Inspect `verifiedThrough`, `report.lastFrame`, `report.notes`, `report.unitEvents`, `report.units`, `report.counters` and `report.switches`. The report digest excludes the temporary PNG path. Hashes detect accidental changes. Review the source and trust the author before running a recording.
- The timeline checks the final unit markers against the checker and refuses incomplete event lists. Export a shorter interval with `--frames` if it exceeds 256 unit events, 8,192 timeline entries or eight distinct weapon-hit frames. Weapon hits require additional checker runs to resolve damage. Playback uses a nominal 24 frames per second.
- **Resume** verifies the recording and starts a fresh rehearsal using the script’s last requested checkpoint and `game.info().resumed`. It reuses the initial battlefield with the old actions and changes removed. To test another sequence, pass a complete fresh fixture with `--units FILE.json`. The output is another recording. These commands never edit launcher saves.

### Use accepted inputs from a real game

For a Lua mission, copy its original source, matching configuration and an offline field fixture. Remove the fixture’s `actions` list. Keep the unit state, selection, counters, switches and scripted changes needed to make the buttons available. Supply one attempt’s `coop.log` and a last frame covering the final button delivery.

```powershell
.\coop-pack.exe record "$example.lua" observed.json --config "$example.json" `
    --units initial-field.json --log 'C:\Tests\coop.log' --frames 1440 --width 2048 --height 2048
.\coop-pack.exe replay observed.json --timeline observed.html
```

Only accepted `SCMOD_SCRIPT action` rows are imported. They supply the owner, button, issue frame, delivery frame and optional target coordinates. Check `imported`. Recording fails if the checker cannot accept every logged input. The log omits native orders, unit movement, selection changes and combat state. Replaying the same script inputs against a fixture cannot establish that a live game unfolded identically.

## Play a campaign with a recovery point

Use the generated Crosswind Basin **coop** project from the checkout’s `rts-map.py`. This example assumes one completed Command Center per human, one hostile P6 Barracks and open staging ground north of the bases. The source map supplies resources and sets switch 250. Easy sets 249. Map triggers turn 251 into victory and 252 into defeat.

First make a copy, give it the correct briefing and build with [the recovery script](hold-line.lua) and [configuration](hold-line.json). Keep [the test fixture](hold-line-field.json) outside the map project.

```powershell
$src = 'C:\Maps\HoldLine'
Copy-Item -LiteralPath 'C:\Maps\Crosswind\coop' -Destination $src -Recurse
$campaign = Join-Path $src 'campaign.json'
$spec = Get-Content -LiteralPath $campaign -Raw | ConvertFrom-Json -AsHashtable
$spec.title = 'Hold the Line'
$spec.missions[0].objectives = 'Destroy the northern Barracks. Keep at least one completed Command Center.'
$spec.missions[0].briefing = 'Reinforce your base and survive the raids. A Marine reserve costs 50 minerals and 25 gas.'
$spec | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $campaign -Encoding utf8NoBOM

$example = '.\custom\rehearsal\hold-line'
$flags = @('--lua', "$example.lua", '--config', "$example.json", '--units', "$example-field.json", '--frames', '800')
$preview = .\coop-pack.exe script $src @flags | ConvertFrom-Json
if (!$preview.ok -or !$preview.canPackage) { throw 'Review the preview and warnings.' }
$zip = 'C:\Maps\HoldLine.zip'
$built = .\coop-pack.exe script $src $zip @flags | ConvertFrom-Json
if (!$built.ok -or $built.campaignSha256 -ne $preview.campaignSha256) { throw 'Check changed inputs.' }
.\coop-pack.exe verify $zip --sha256 $built.archiveSha256
```

Open the same verified ZIP on both launchers. Each player reviews and allows scripts locally. Keep at least one command center. After the launcher confirms an autosave, test a retry with **Continue from autosave** at the same difficulty. The host keeps the point after both players agree on its frame and values. **Restart mission** restores the original opening instead.

The script requests a checkpoint roughly every 720 active frames. It stores each bank, Command Center survival, wave number, elapsed ticks and active troop counts. The Marine reserve is a scripted reinforcement. It costs 50 minerals and 25 gas on request, uses a free staging point and bypasses the native training queue and supply check.

| State | What comes back on a retry |
| --- | --- |
| Human army | Up to 24 Marines, 12 SCVs and six Vultures per player. The game exposes completed, active units. Loaded troops are absent. |
| P6 | Up to 24 Marines. The next raid follows the saved wave count. |
| Small armies | Up to 40 supported troops across both sides get whole HP and positions matched by slot, type and order within that group. Blocked positions stay near base. |
| Larger armies | Counts regroup at base. If any per-type limit is exceeded, that checkpoint is skipped and the previous one remains available. |

The fresh scenario supplies other buildings, upgrades, resources in the ground, fog, triggers and timers. Orders, unit identities, production queues, unsupported units and exact combat state are lost. Regrouping checks arrivals on subsequent ticks. If the roster cannot be rebuilt within 144 frames, the mission ends in defeat so the host can retry or restart.

## Preserve a native replay

For an ordinary or scripted mission, use the game’s own saved `.rep` file if available. The launcher may also write a private `replay.json` under **Game logs**. Pass the actual replay path explicitly. The metadata argument is optional.

```powershell
.\coop-pack.exe archive-replay 'D:\Replays\Last Replay.rep' 'D:\Review\Basin.rep' `
    --metadata 'C:\Tests\replay.json'
```

The kit checks the current Remastered header, copies the bytes and verifies the copy by SHA-256. The adjacent `Basin.rep.json` contains the digest and selected attempt metadata without the source path. Archive promptly, since the game may reuse a filename. A matching path alone cannot prove an attempt’s identity. Native playback depends on the original game and client. Native replay files do not reproduce Lua callbacks or guarantee compatibility with modified game data.

## Export a solo test replay

The `demo` command builds a **separate, opt-in solo test ZIP** for a single Use Map Settings map. It feeds recorded Lua button decisions to the original script at their delivery frames. The adapter shows **SOLO REPLAY / TEST ONLY**, hides interactive script buttons and stops playback if a required button disappears. Play with the same matching Lua launcher and review both the script and its inputs first. Normal permission checks still apply.

Use the [solo drill](solo-drill.lua), [config](solo-drill.json) and [fixture](solo-drill-field.json) with a clean copy of the matching `solo-lab.scx`. For a different map, supply your own matching field and self-contained script. Keep the map separate from any mod folder.

```powershell
$map = 'C:\Maps\Lab\solo-lab.scx'
$demo = '.\custom\rehearsal\solo-drill'
.\coop-pack.exe record "$demo.lua" drill.json --config "$demo.json" `
    --units "$demo-field.json" --frames 720 --humans 1 --width 2048 --height 2048
$plan = .\coop-pack.exe demo $map --recording drill.json | ConvertFrom-Json
if (!$plan.ok -or !$plan.canPackage) { throw 'Check the map, permissions and fixture.' }
$built = .\coop-pack.exe demo $map drill.zip --recording drill.json | ConvertFrom-Json
if (!$built.ok -or $built.campaignSha256 -ne $plan.campaignSha256) { throw 'Review changed inputs.' }
.\coop-pack.exe verify drill.zip --sha256 $built.archiveSha256
```

Choose **Play solo** with the verified ZIP. Leave the controls alone. In this drill, button 701 requests a Marine at frame 240. Button 702 orders it to move to (816, 832) at 360. The script sets switch 251 at 600, which the test map uses for victory. Inspect the `SCMOD_NOTE` lines in the game log. The demo sends no clicks to the engine or to another player.

The example assumes P1 starts with the four buildings in the fixture, open ground below the Barracks and 1,000 minerals and gas from opening triggers. For other drills match the human slot, pixel dimensions and all active player placements. The exporter checks these against the chosen map. Check terrain, opening resources, triggers and timing yourself.

- Only fresh C01 Regular solo recordings qualify. Use a single Lua file with a basic HUD or world overlay, targeting, unit orders, proximity queries, helpers, switches, soft edits or diagnostics. Leave out imports, extra assets, selections, native overrides, saved state and weapon rules.
- Include only `units`, `resources` and `actions` in the fixture. Use 1–512 accepted button deliveries through frame 14400 with at most 256 checker unit events. The exporter reruns the original and the adapter and compares scripted effects before packaging. It stores the validated schedule as JSON and imports the original Lua source unchanged.
- The game supplies terrain, native combat and resource changes during playback. A changed battlefield can change the outcome. Native mouse orders, keyboard commands, ordinary `.rep` files and co-op playback are unsupported. Keep the demo out of campaigns and multiplayer rooms.

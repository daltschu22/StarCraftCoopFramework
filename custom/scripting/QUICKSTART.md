# Make a mod with the Script Kit

This preview is for trusted private games on Windows x64. Extract the complete Script Kit and open PowerShell in its folder. It includes the map tools and a standalone script checker. Players use the v0.3.0 launcher and a separate matching **Lua game client**. Use the current preview client with this kit. Earlier preview DLLs could crash on a script error. Review the client and the Lua before running either. Never use a modified client on Battle.net.

## Try the examples

```powershell
.\scmod-script.exe check .\examples\impact.lua 40 --units .\examples\impacts.json
.\scmod-script.exe check .\examples\radio.lua 480 --images .\examples\ui
.\scmod-script.exe check .\examples\transfer.lua 48 --units .\examples\actions.json
```

Expect the first unit edit at frame 34, 240 frames of animation in the second example and two accepted actions with two rejected in the third. Rehearsal starts at frame zero. It runs the script against the supplied state and cannot predict engine combat or camera placement.

## Turn an existing map into a scripted ZIP

Start from a compatible map, campaign, editable mod folder or verified kit ZIP. Set these paths for your files. Pick a ZIP name that does not exist, outside the project. This example grants P1 25 minerals and draws a timer.

```powershell
$source = 'C:\Maps\Signal.scx'
$client = 'C:\Tools\Lua Client\shieldbattery_64.dll'
$zip = 'C:\Share\Signal.zip'
$lua = '.\examples\dispatch.lua'
$plan = .\coop-pack.exe script $source --lua $lua --client $client | ConvertFrom-Json
if (!$plan.ok -or !$plan.canPackage) { throw 'Inspect the script and art report.' }
$plan.missions
$plan.packCode
$plan.script
$plan.art.warnings
$built = .\coop-pack.exe script $source $zip --lua $lua --client $client | ConvertFrom-Json
if (!$built.ok -or $plan.campaignSha256 -ne $built.campaignSha256) { throw 'Review the changed project.' }
.\coop-pack.exe verify $zip --sha256 $built.archiveSha256
$built.packCode
$built.mod.client
```

For a different rehearsal, pass `--frames` from 0 to 14400 and optionally `--units` with a fixture path. These options affect only rehearsal. When `canPackage` is false, inspect `art.blockers` and fix the source project before exporting. The kit includes the source in `assets/scmod/script.json` and pins the selected client's full SHA-256. It opens that DLL as data during packaging. It refuses a different declared game client or an existing script. Edit your Lua separately and rebuild from the unscripted base.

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

The tool finds image files in the project automatically. Use lowercase filenames containing letters, digits, underscores or hyphens followed by `.png`. A sprite sheet must divide into equal cells. The example changes its four-frame portrait every six simulation frames. See the [full API and limits](https://github.com/daltschu22/StarCraftModFramework/blob/feature/mod-scripting/custom/scripting/README.md).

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

For a voice line, add `sound` and `hud` to `requires`. Add `"sounds":["line.wav"]` at the top level of the config. Put the file in `assets/scmod/sound/`. Use `ui.only(2)`, `ui.sound("line.wav",80)` and `ui.sound_frames("line.wav")` to play a timed line for P2. A standalone check needs `--sounds PATH_TO_SOUND_FOLDER`. The kit reads the folder while building a ZIP. `ui.stop_sound("line.wav")` ends a line early.

The [API reference](https://github.com/daltschu22/StarCraftModFramework/blob/feature/mod-scripting/custom/scripting/README.md) has the capability names, limits, diagnostic fixtures, rules for command cards and engine behavior.

## Test and share

Use the same pack ZIP and exact reviewed game client on both PCs. Keep the DLL outside the pack with its notices. If both players already have that client, share only the new ZIP. In **Custom maps**, choose **Open file…**, then **Choose game client…**. Compare the full client hash and both pack and CO-OP codes. A changed pack gets its own save. Keep previous versions for existing campaigns.

Use `coop-pack.exe playtest` on two-player projects with two isolated profiles to check synchronization before testing on separate PCs. The co-op report shows both players' last checkpoint, asset reads and any script drawing or button events. For a one-human project, use `playtest --solo` with `--seconds` and test both endings in **Play solo**. If a script fails, check `players[].script.stoppedAt` and rehearse through that frame. For an existing launcher session, run `.\coop-pack.exe assets PACK.zip PATH_TO_COOP_LOG` and look for `script.stoppedAt`. Share the summary, keeping raw logs private. A checkpoint alone cannot show that the mission is winnable. Follow the kit's AGENTS.md and MODS.md for the live test commands and manual checks.

The launcher selects one game client per pack. A project already using a different DLL may need that code for its mechanics. Keep it intact. Adding the scripting client will not translate another client's Rust code. Ordinary data packs and native mods can continue using their existing clients.

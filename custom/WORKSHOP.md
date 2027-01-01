# Map Kit workshop

Open PowerShell 7 in the extracted Map Kit. Start with a copy of a Use Map Settings map that you can edit and share. Pick a new destination for each export. The tools run locally. Playing a match requires StarCraft and the matching launcher.

## Change one encounter

1. Inspect your original and generate the browser project. Add `--solo` to `inspect` for a one-human map.

   ```powershell
   $map = 'C:\Maps\Signal.scx'
   .\coop-pack.exe inspect $map --details
   .\coop-pack.exe map-editor $map 'C:\Maps\signal.json'
   Start-Process '.\custom\map-editor\index.html'
   ```

2. In **Open project**, select `signal.json`. Copy a terrain pattern, stamp it on the map and draw a location on open ground. Add an **Elapsed time** trigger with a **Create units** action. See `custom/map-editor/README.md` for an example. Choose **Export edits** and place the download beside `signal.json`.
3. Preview the result against the original. Review the warnings before exporting. Keep the same map extension.

   ```powershell
   $edits = 'C:\Maps\map-edits.json'
   $new = 'C:\Maps\Signal-East.scx'
   $preview = .\coop-pack.exe map-editor $map --edits $edits | ConvertFrom-Json
   if (!$preview.ok) { throw $preview.error }
   $preview.warnings
   $preview.reviewInGame
   ```

   ```powershell
   $copy = .\coop-pack.exe map-editor $map $new --edits $edits | ConvertFrom-Json
   if (!$copy.ok -or $copy.scenarioSha256 -ne $preview.scenarioSha256) { throw 'Check the source and edits.' }
   .\coop-pack.exe check $new
   ```

The editor paints existing tile IDs and preserves unsupported trigger records. Verify paths, ramps, arrivals, ownership and both mission endings in game. Keep project JSON, recipes, logs and recordings outside your playable folder.

## Choose a tool

| Goal | In the extracted kit |
| --- | --- |
| Give each player a distinct army | Follow [Factions](FACTIONS.md) with `doctrines/crosswind-factions.json`. Bind rosters to existing race and unit slots. Stat changes to one slot affect all its users. |
| Balance units, research and income | Create an editable folder with `coop-pack.exe init` as in [First project](MODS.md#first-project). Open `editor/index.html` and load its `mod.json`. See [Tech](TECH.md) and [Doctrines](DOCTRINES.md). |
| Place forces and check a choke point | Use [Formations](FORMATIONS.md) and [Terrain](TERRAIN.md). Grid clearance leaves moving armies and collisions for in-game testing. |
| Replace art or tune Classic data | Review [Reskin](RESKIN.md) and [Arsenal](ARSENAL.md) before exporting a separate ZIP. |
| Rehearse Lua without a game | Run Hold the Line in `custom/rehearsal/README.md`. Record inputs, replay a timeline and resume from the script checkpoint. These fixtures cannot restore a live match. |
| Route a squad or pace enemy waves | Start with `navigation/README.md`. The script issues orders and the game handles movement. Check crowded exits and blocked routes in play. |
| Compare a pair | Use `navigation/PAIR.md` for evidence from both PCs. Open `review/index.html` with the two saved TSV reports. Matching rows alone cannot establish game synchronization. |

## Try native training

Use the experimental kit and matching client with the `barracks-vulture` capability. Choose an unscripted Terran map with a completed Barracks, Vultures enabled, supply, minerals and space for a unit to leave. Keep the stock command cards and production requirements. From the kit folder, preview and then export a fresh ZIP.

```powershell
$flags = @('--lua', '.\examples\native-production.lua', '--config', '.\examples\native-production.json')
$trial = .\coop-pack.exe script $new @flags | ConvertFrom-Json
if (!$trial.ok -or !$trial.canPackage) { throw 'Review the script, client and map warnings.' }
$zip = 'C:\Maps\Signal-Training.zip'
$built = .\coop-pack.exe script $new $zip @flags | ConvertFrom-Json
if (!$built.ok -or $built.campaignSha256 -ne $trial.campaignSha256) { throw 'Check changed inputs.' }
.\coop-pack.exe verify $zip --sha256 $built.archiveSha256
```

The client moves the stock **Train Vulture** button from the Factory to the Barracks for that mission. The engine handles the training queue, cost and supply. Lua displays the active Vulture count. This fixed option cannot be combined with command-card filters or used to define arbitrary producers. Check training, cancellation, rally and the Factory card in game. Each player reviews and authorizes scripts independently.

## Test a campaign

Build a two-player campaign using [the campaign guide](AGENTS.md#campaign-format-1). With both game instances closed, this optional local test starts two clients on the same PC. Substitute the extracted launcher and installed game paths.

```powershell
.\coop-pack.exe playtest 'C:\Maps\Campaign.zip' --launcher 'C:\Tools\Launcher' --install 'C:\Games\StarCraft' --missions 2 --frames 2400
```

Use `--allow-scripts` only after reviewing a scripted pack. The run follows a confirmed **NEXT** into at most one more mission. A frame limit, retry, hold or ending stops it. Check `previous` and the final result. A checkpoint only records progress to the requested frame. Test the same ZIP on both PCs before sharing.

# Build a scenario mod

Use the Windows x64 kit with a map you have permission to edit and share. The kit creates a folder that the launcher can open directly. You can change the rules, add assets and distribute the same project as a ZIP. The launcher never needs to be rebuilt for another project.

## Share a folder from an existing client

If your project already has this layout, both players can open the parent folder as it stands.

```text
My Project/
  campaign/
    campaign.json
    Signal.scx
  assets/
    ...resource files...
  assets.json
```

Share only the campaign and asset trees, plus the asset checksum list when present. Leave out the old launcher, DLLs, runtime and logs. Both players use the same mod-capable launcher and choose **Open folder… → My Project**. Opening only the inner campaign skips the overrides. No new manifest, repackaged client or ZIP is required.

The kit checks every asset against `assets.json` when supplied. It must contain one SHA-256 per file keyed by the exact path, such as `assets/unit/example.grp`. A folder with an `hd2/` asset requests HD. The importer generates a stable version 1.0.0 manifest in memory from the campaign identity. A root `mod.json` or `campaign.json` takes precedence over this layout.

Run `coop-pack.exe check "C:\Maps\My Project"` and compare the code with your friend. The [agent checklist](AGENTS.md#share-an-existing-mod-folder) includes a copy-and-verify example. To add declarative rules later, run `init` to produce a new editable folder. It contains a root `mod.json`, the referenced campaign and its assets. Future edits use the new folder's manifest.

## First project

Open PowerShell in the kit directory. Replace the example path with your own ordinary Use Map Settings map. Choose a new output folder.

```powershell
.\coop-pack.exe init 'C:\Maps\Signal.scx' '.\Signal'
.\coop-pack.exe check '.\Signal'
```

One human produces a solo scenario. Two allied humans produce a co-op mod. Use fixed races and start locations. See [map readiness](MAP-READINESS.md) for co-op conversion and [the campaign guide](AGENTS.md#campaign-format-1) for routing. To start with an existing campaign, use its `campaign.json`, folder or kit ZIP in place of the map. A ZIP containing a mod can also be opened as an editable copy with `init`. The command never merges into an existing folder.

Open the new `mod.json` in a text editor. Keep the entry the kit selected. For example, this two-player project gives each human a small resource bonus, changes a Marine's base stats and changes weapon 0.

```json
{
  "format": 1,
  "id": "signal",
  "version": "1.0.0",
  "title": "Signal",
  "gameBuild": 13515,
  "mode": "coop",
  "players": 2,
  "entry": "Signal.scx",
  "assets": false,
  "hd": false,
  "rules": {
    "units": [
      { "id": 0, "hitPoints": 65, "shields": 0, "armor": 1, "buildTime": 360, "minerals": 60, "gas": 0 }
    ],
    "weapons": [
      { "id": 0, "damage": 9, "bonus": 2 }
    ],
    "resourceBonus": { "minerals": 250, "gas": 75 }
  }
}
```

Omit `rules` to keep the map's settings. For a one-human map, use `"mode": "solo"` and `"players": 1`. Solo can include computer opponents. For a solo or co-op campaign, put `campaign.json` beside `mod.json` and use `"entry": "campaign.json"`. Shared rules and assets apply to Regular and Easy. See [playable hubs](AGENTS.md#playable-hubs) for a return path and [compatible updates](AGENTS.md#compatible-updates) for copying saves. Relative paths use forward slashes. Keep maps outside `assets/`.

## RTS tools

Follow the [Map Kit workshop](WORKSHOP.md) to paint terrain and edit triggers in `custom/map-editor/index.html`, build [factions](FACTIONS.md), or train Vultures at the Barracks with the experimental client. The workshop also covers Lua rehearsal, squad navigation, pair checks and two-mission playtests.

Open [editor/index.html](editor/index.html) from the extracted Map Kit. Choose **Open mod.json**, edit a copy and choose **Download copy**. Save the download as `mod.json` in a duplicate project. Run `.\coop-pack.exe check .\MyProject` there. Review the slots, staged hashes and warnings for each variant. The editor runs locally and the kit checks the actual maps.

| Goal | Where to start |
| --- | --- |
| Change build options, upgrade limits, starting tech, research prices or resource fields | [Balance production and research](TECH.md) and [Infantry and armor presets](DOCTRINES.md) |
| Change a weapon, movement, supply or a building's appearance in existing classic data | [Arsenal](ARSENAL.md) |
| Replace art, voices and effects supplied by the author | [Reskin](RESKIN.md) |
| Place two armies or plan which ground units fit through a pass | [Formations](FORMATIONS.md) and [Terrain](TERRAIN.md) |
| Add a paid ability, computer raids or a timed production choice | Open `RTS.md` in the Lua kit alongside `examples/rts.lua` and `examples/rts-production.lua` |
| Compare two commanders' workers, armies, resources and events after a match | Save both match reports from the launcher and open [review/index.html](review/index.html) locally |

The kit uses existing StarCraft unit, race and technology slots. Keep native training, prerequisites and orders where possible. Test scripted changes and the final army size in game. A placement budget or grid search cannot guarantee that every unit will spawn or take the predicted route.

## Mission overrides

A mission in `campaign.json` can override individual unit, weapon and cost fields by ID. Player rules match by slot and ID. A local deposit amount affects that resource and a local resource bonus replaces the whole shared bonus. The same overrides apply to both difficulty variants. Check `routeWarnings` for missions that a player starting at C01 cannot reach.

```json
{
  "file": "West.scx",
  "rules": { "weapons": [{ "id": 0, "damage": 12 }] },
  "assets": { "unit/terran/marine.grp": "variants/west/marine.grp" }
}
```

Put both files under the mod’s `assets/` folder. Use lowercase relative keys. Each replacement needs an existing target and a source of the same file type under `variants/`. When any mission uses this feature, the launcher keeps that folder out of all game snapshots and copies just the chosen replacements over the shared files. The script entry `scmod/script.json` stays shared. Open the enclosing mod to include its assets. When checking a game log with `coop-pack assets`, pass `--mission C02` for the second mission. The default is C01.

## Rules

Use whole numbers and the game's zero-based unit and weapon IDs. Each unit or weapon ID may occur once per table. Include at least one field to change. For example, `"rules": {"units":[{"id":0,"hitPoints":70}],"weapons":[{"id":0,"damage":8}]}` preserves armor, costs, upgrade bonuses and other stored settings separately for each variant.

For a partial unit edit, enable that unit's custom settings in the editor and export every affected map first. A default unit uses the game's entire stat row. Unused fields in the map can be empty or stale, so the kit requires all six values if the default flag is still set. Check both staged hashes after editing. The launcher rejects variants that become identical.

| Setting | Values and effect |
| --- | --- |
| `units` | IDs 0–227. Hit points 1–8,388,607, armor 0–255, build time 1–65,535 game ticks. Shields, mineral cost and gas cost are 0–65,535. This disables the default unit settings for that row. |
| `weapons` | IDs 0–99 for original game settings, 0–129 with Brood War settings. Damage and per-upgrade bonus are 0–65,535. A weapon can be shared by several units. Include unit rows for the users of the weapon whose map settings need to be enabled. |
| `resourceBonus` | Add 0–1,000,000 minerals or gas per human. Omitted resources default to zero. At least one must be positive. The new one-shot trigger follows existing triggers so their record numbers stay stable. Later map triggers can change the balance again. |

The kit edits the existing `UNIS` and `UNIx` tables on temporary copies. Export the appropriate settings in the editor first. These limits describe the fields the kit accepts. Verify actual unit behavior in a private game. Fixed placements, upgrades, a unit's shield capability and trigger actions can all affect what you see.

## Art, audio and other game data

Inspect `art.graphics` in the kit report. `classic`, `hd` and `shared` group likely presentation files by path. `missing` lists known requirements such as the Classic animation table and declared Lua assets. An absent HD override can still use the game's original art. Check the result in both graphics modes. Checksum list failures identify missing or unlisted paths. Get the author's confirmation before changing a checksum list.

Set `"assets": true` and create `assets/` beside the manifest. Mirror the game's resource paths. For example, a request for `unit/terran/example.grp` looks for `assets/sd/unit/terran/example.grp` on an SD read, then `assets/unit/terran/example.grp`. That example illustrates the directory structure. Use a path the game actually opens. Paths with an explicit resolution prefix such as `hd2/` use that prefix. Set `"hd": true` to request HD graphics for this game. This requires the appropriate installation and account access.

The launcher prepares one snapshot per mission. The game verifies its hash before startup and serves matching files for that process. Everything else uses the normal game data. No files are written into StarCraft. A clean game process starts the next mission.

- Allowed suffixes are `.anim`, `.bin`, `.cv5`, `.dat`, `.dds`, `.fol`, `.grp`, `.json`, `.lod`, `.lof`, `.log`, `.loo`, `.los`, `.lou`, `.ogg`, `.pcx`, `.png`, `.tbl`, `.vf4`, `.vr4`, `.vx4ex`, `.wav`, `.webm` and `.wpe`. Here `.log` is a game sprite offset file. Keep personal logs out of your project.
- Use ASCII letters, numbers, underscores, periods, spaces and hyphens for asset names. Use ordinary files, no links, and unique paths ignoring case. Asset paths below `assets/` can be up to 213 characters. Short paths also help on Windows.
- Up to 4,096 nonempty asset files, 128 MiB per asset, 64 MiB per map, 256 KiB per manifest and 1 GiB total expanded data. Leave room for paths and snapshot headers. ZIPs must have the manifests at their root. Use the kit to build them.
- Only load trusted content. The kit checks names, limits, hashes and fields. It cannot certify game data as safe or ensure the engine requests each file. Packs cannot supply a DLL, executable or EUD map. The standard client has no script entry point. The included Lua client runs compatible `assets/scmod/script.json` scripts by default. Review the script before playing. A separate native client can run arbitrary code and requires independent verification and approval.

## Show a description and cover in Library

If your mod uses assets, you can include a short description in `assets/launcher/about.json`, for example `{"description":"Escort the convoy through two mountain passes."}`. Keep the file within 2 KiB. The launcher shows up to 240 characters. An optional `assets/launcher/cover.png` can be up to 512 × 512 pixels and 64 KiB. Use an 8-bit RGB or RGBA PNG without interlacing.

Both files are ordinary pack assets. Include them in any checksum list. Adding or changing them changes the pack code and gives the new version separate saves. Keep the original version available for players who want to continue an existing campaign.

## Check and repair Classic art

Use a Map Kit that lists `repair` in `.\coop-pack.exe --help`. These authoring tools produce packs for the standard v0.3.0 player. The original v0.3.0 Map Kit lacks these commands.

`check` and `verify` include an `art` report for mods with assets. A valid ZIP can still have invisible units. Check `animation.discontinuities`, empty or invalid GRP masks, warnings and blockers. `repair` requires a complete mod folder, `mod.json` or kit ZIP. Without an output path it previews the same changes in a temporary project and reports the resulting pack hash. Review `canPackage` before export.

```powershell
.\coop-pack.exe repair 'C:\Mods\My project.zip'
.\coop-pack.exe repair 'C:\Mods\My project.zip' 'C:\Share\Checked.zip'
.\coop-pack.exe verify 'C:\Share\Checked.zip'
```

For an older project missing Classic resources, select a second project or kit ZIP from the same author. If the old project depends on a separate client, supply that file too.

```powershell
$source = 'C:\Mods\Original'
$extra = @('--sd-from', 'C:\Mods\Newer.zip', '--client', 'C:\TrustedBuild\shieldbattery_64.dll')
$plan = .\coop-pack.exe repair $source @extra | ConvertFrom-Json
if ($LASTEXITCODE -or !$plan.canPackage) { throw 'Review the repair report.' }
$plan.art
$plan.changes
$out = 'C:\Share\Original-checked.zip'
$built = .\coop-pack.exe repair $source $out @extra | ConvertFrom-Json
if ($LASTEXITCODE -or $built.campaignSha256 -ne $plan.campaignSha256) { throw 'Review changed inputs.' }
.\coop-pack.exe verify $out --sha256 $built.archiveSha256
```

- The kit reorders indexed records and adjusts offsets in the supported two-layer `sd/mainsd.anim` format (0x101). It verifies texture and frame bytes and omits unindexed data in a rewritten file. Keep the originals. Unsupported layouts require manual review.
- `--sd-from` requires byte matches for the original `anim/main_*.anim` sprites. It adds only missing Classic presentation files under `sd/`, including the animation container, portraits, textures, GRPs and offsets. Existing files take priority. No gameplay tables, scripts, maps or client settings come from the second project. Matching art cannot establish gameplay compatibility.
- `--client` inspects the selected binary without running it. The kit preserves a declared requirement and rejects a different build. If the source has an undeclared `bin/shieldbattery_64.dll`, select that trusted client explicitly or confirm `--data-only` for projects that work with the standard client. Players still approve native code separately.
- Repair never synthesizes missing sprites or replaces empty GRP masks. Test clicks and drag selection in both graphics modes. Review mask warnings with the author. A changed mod gets its own CO-OP code and save.

## Choose where to implement a mechanic

| What the mod needs | Where to start |
| --- | --- |
| Map objectives, victory, defeat and branching | Use ordinary map triggers and campaign outcomes. A Lua script can share reserved death counters with these triggers. |
| Replacement art, sounds, terrain and tables | Include the files under `assets/` using the paths StarCraft requests. Test both graphics modes you support. |
| Per-unit health, weapon reactions, timers, menus or portraits | Use the Map Kit and the included Lua client. Draw commands allow a custom layout and clickable artwork. |
| Unit orders, creation, movement, poses, map markers, timed audio, command filtering or weapon damage | Try the [Lua capabilities](https://github.com/daltschu22/StarCraftModFramework/blob/v0.4.1/custom/scripting/README.md#choose-capabilities) on a small encounter. Survival floors cover the documented weapon path. Check direct kills separately. |
| Shared choices across two-player missions | Use `save` on matching launchers. Rehearse with `--saved` and test defeat, agreement and restart. |
| Uncovered engine behavior, custom pathfinding or replacement native interfaces | Review a separate native integration. Keep the original client available until the port passes its live tests. |

Each pack selects one game client. A native module and the shared Lua client cannot be selected together. An existing native project can keep its client and use the framework for packaging, private rooms, testing and progression. If several mods need the same new capability, define its behavior and test it independently before exposing it to scripts. Never silently simplify a mechanic to fit the script API.

## Author a scripted mod

The [Lua tools](https://github.com/daltschu22/StarCraftModFramework/blob/v0.4.1/custom/scripting/QUICKSTART.md) are in the Map Kit. See `SCRIPTING.md` for examples and `LUA-API.md` for the commands and limits. Rebuild from an unscripted source project after each edit. The ZIP includes the script source and pins the full hash of the Lua client included with the matching launcher. Each player can turn on **Game settings → Ask before running Lua scripts** to require **Allow scripts**. A different native client still needs its own approval.

For `game.save` and `game.saved`, use matching launchers on both PCs. Add `"save"` to `requires` and let the Map Kit write `"campaignValues":1` in `mod.json`. This field requires a co-op mod or solo campaign, assets and a `snapshot-v1` client. An earlier player may report an unknown field. Upgrade both launchers. Removing the field would prevent a safe start. Use `game.checkpoint()` for optional mid-mission recovery. See [campaign choices and autosaves](https://github.com/daltschu22/StarCraftModFramework/blob/main/custom/scripting/README.md#keep-choices-across-missions) for the limits.

## Require a separate game client

Use the included Lua client for new gameplay and interfaces. Reserve this developer workflow for older native projects and mechanics outside the Lua API. Use the same release of the Map Kit and launcher on both PCs. Keep the native version intact until the port passes its gameplay tests.

For a trusted framework-compatible x64 ShieldBattery build, specify its exact API and SHA-256. Start with a copy that already has a `mod.json`. Use `init` first if migrating an older project. These commands run in PowerShell 7 from the Map Kit.

```powershell
$project = 'C:\Maps\Signal'
$dll = 'C:\TrustedBuild\shieldbattery_64.dll'
$result = & .\coop-pack.exe client $dll | ConvertFrom-Json
if ($LASTEXITCODE -or !$result.ok) { throw $result.error }
$manifest = Join-Path $project 'mod.json'
$mod = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$mod | Add-Member -Force NoteProperty client $result.client
$mod | ConvertTo-Json -Depth 32 | Set-Content -LiteralPath $manifest -Encoding utf8NoBOM
.\coop-pack.exe check $project
```

The command reads the binary without running it. It screens for a compatible format. It cannot prove safety or gameplay compatibility. `client` accepts only `api` and `sha256`. No path, URL, argument, approval flag or executable belongs in the project. The full hash identifies the required build and changes the pack, CO-OP and custom-save identities. Send the verified data pack and the exact trusted game client separately. A rebuilt launcher is unnecessary.

| API | Compatibility |
| --- | --- |
| `snapshot-v1` | Current framework clients. Solo or co-op. The game must acknowledge the exact SHA-256 of any asset snapshot. Use the normal asset report. |
| `directory-v1` | Older co-op clients using `SB_COOP_ASSETS` and `SC1_COOP_DATA`. Requires assets. The launcher verifies a disposable copy. These clients do not acknowledge the snapshot or support the normal asset report. Confirm the actual game behavior separately. |

Each player approves a native build independently. This also applies after a room download.

1. Review the publisher and code. Obtain the full SHA-256 from your own reviewed build or the publisher through a trusted channel independent of the pack. A checksum alone cannot establish trust.
2. Open the mod, choose **Developer options…** and enter all 64 characters. The launcher enables **Choose game client…** only for a match. If you expected the included Lua client, check the Map Kit and launcher versions first.
3. Select the separate `shieldbattery_64.dll` and review the confirmation. Approval permits native code to run with your Windows permissions. The launcher checks the actual file against the required API and hash before use.

Approval lasts for this selection, including retries. **Mod details → Forget client**, reloading, switching projects or closing the launcher clears it. Keep the DLL outside the pack and the launcher’s `bin/` directory. A room cannot send a DLL or grant permission.

## Test a solo scenario

Choose a kit whose `coop-pack.exe --help` lists `playtest` with `--solo`. Close active games first. Use a trusted extracted launcher and a one-human map or complete mod. This starts one real local game in a temporary profile. For a reviewed Lua pack, add `--allow-scripts` with the matching launcher. For a [separate game client](#require-a-separate-game-client), add `--client FILE --trust-sha256 HASH` with the full SHA-256 from your independent review.

```powershell
$solo = @('--solo', '--launcher', 'C:\Builds\Player',
          '--install', 'C:\Program Files (x86)\StarCraft', '--seconds', '60')
.\coop-pack.exe playtest 'C:\Maps\Pilot.scx' @solo
```

The timer starts after the launcher confirms the human slot. Choose 1 to 600 seconds, default 30. A solo game has no network checkpoints. Look for `stop` set to `result` and inspect `outcome` for `victory`, `defeat` or `ended`. A `time-limit` stop only confirms that the game ran to the requested limit. Test both endings and controls in **Play solo** as well.

## Test a two-player encounter

Use the Map Kit that lists `triggers`, `playtest` and `compare-logs` in `.\coop-pack.exe --help`. Run these commands from the extracted kit. Inspect the original map or project first. Choose `--difficulty easy` for an Easy variant. The default is C01 on Regular.

```powershell
$project = 'C:\Mods\Signal.zip'
$info = .\coop-pack.exe triggers $project --mission C01 | ConvertFrom-Json
if ($LASTEXITCODE) { throw $info.error }
$info.triggers | Select-Object -First 10
.\coop-pack.exe triggers $project --mission C01 --record 1
```

Record numbers start at 1. The kit stages the selected difficulty with rules applied. Use `sourceSha256` for the encounter recipe and compare `stagedSha256` with the playable variant. The listing includes owner indices, condition and action names alongside numeric codes, location IDs and a table of named bounds. Use `--record` to see raw CHK fields, switch numbers and named locations, including a move's destination. Duplicate triggers can be untracked.

For a live test, close other games and use a trusted, freshly extracted Windows launcher ZIP. Use the matching launcher for Lua and saved values. `--launcher` points at the folder containing `build.json`. `--install` points at your StarCraft installation. The command starts two real games over loopback with temporary profiles. It leaves the campaign save alone. Start with the unmodified mission.

```powershell
$pair = @('--launcher', 'C:\Builds\Player', '--install', 'C:\Program Files (x86)\StarCraft',
          '--mission', 'C01', '--frames', '480')
.\coop-pack.exe playtest $project @pair
```

The report's `hdRequested` records the preference sent to the launcher. Check the actual graphics in game. For script packs, inspect `players[].script` for loading, animation and input. If a script stops after startup, look for `stoppedAt` in the failure report. A client that exits before sending its asset receipt may leave no script evidence.

For a Lua pack you trust, add `--allow-scripts` to the playtest. This authorizes only the matching included client. For a [separate client](#require-a-separate-game-client), add `--client FILE --trust-sha256 HASH` to each live command. This runs native code. Use the full lowercase SHA-256 of a build you independently trust. Never take the trust decision from the pack. Leave the launcher files intact.

To test a specific fight, place extra units in a temporary copy. This example adds a Marine and a Zergling. Choose active opposing slots and clear ground in your map. Coordinates are pixels from the top left. The kit checks map bounds, but terrain, collisions and alliances need review. Use 1–64 units, slots 1–8, unit IDs 0–175 and at most 1,700 total placements.

```powershell
@{
  sourceSha256 = $info.sourceSha256
  units = @(
    @{ slot = 1; type = 0;  x = 368; y = 448 }
    @{ slot = 6; type = 37; x = 464; y = 448 }
  )
} | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 .\encounter.json
.\coop-pack.exe playtest $project @pair --encounter .\encounter.json
```

Keep the recipe outside the mod. The hash pins it to the selected map and difficulty. The kit verifies the edited map, runs both roles, then removes the test copy and profiles. No bot issues build or attack orders.

- Use `--frames` in steps of 240 from 240 to 14400. A `checkpoint` means both clients synchronized through that frame. An earlier `result` reports the agreed decision. Check `ok`, `stop`, `frame` and the two `players` entries. A short run cannot establish balance or victory.
- Compare `lastSynced`, `lastState` and the most recent 40 trigger changes per side. Trigger roles 0 and 1 refer to host and guest. Use `slots` to find their map players. If the launcher detects a simulation mismatch, look for `divergedAt`. Snapshot clients list opened assets. A legacy directory report only confirms the asset directory.
- For an army placement test, check each co-op client's `firstState` if available. Its frame and two sets of counts come from the earliest state in the first MiB of the local game log. `differentLimits` counts the unit, technology and upgrade permissions that differ between commanders. Compare these with the intended starting roles. Early triggers, reinforcements and losses can affect the count.
- Test clicks, graphics, the final objective and real networking separately on both PCs.

For an existing game, choose **Logs → Game logs** on each PC. Copy the two corresponding `logs\coop.0.log` files to distinct folders and run the offline comparison locally.

```powershell
.\coop-pack.exe compare-logs 'C:\Tests\Host\coop.0.log' 'C:\Tests\Guest\coop.0.log'
```

`ok` means the logs could be read. Check `observationsMatch` and `differences` for the first mismatched or incomplete state and trigger samples. One log can end early. Matching samples alone cannot prove continuous synchronization. Share the summary and keep raw logs private.

## Test and share

```powershell
.\coop-pack.exe check '.\Signal'
.\coop-pack.exe pack '.\Signal' '.\Signal-1.0.0.zip'
.\coop-pack.exe verify '.\Signal-1.0.0.zip'
```

Each command prints JSON. Check `ok`, the player slots, variant warnings and `campaignSha256`. The first ten characters are the displayed pack code. `sha256` on a map describes the original file. `stagedSha256` describes the playable copy when rules are enabled. `archiveSha256` identifies the ZIP download. To compare a download, append `--sha256` and the full archive hash to `verify`.

Choose **Open file…** in a mod-capable player. Select the ZIP or `mod.json`. Opening only a map or the inner `campaign.json` skips the enclosing mod. Choose **Mod details** to review the selected changes, then **Check files**. For a solo map, choose **Play solo**. For co-op, open the same pack on both PCs or check **Offer this pack to my guest if missing** before opening the room. The guest can paste the invitation on the home screen and choose **Download and join**. Compare the pack code before accepting. Test both difficulties, retry, each branch and resume.

To confirm an override, click **Logs → Game logs**, find the attempt and select its `logs\coop.0.log`. Run this with the same folder or ZIP you played.

```powershell
.\coop-pack.exe assets '.\Signal' 'C:\Path\To\Attempt\logs\coop.0.log'
```

The command checks the game's snapshot hash and reports `requested` and `unobserved` files. A missing request can simply mean you have yet to reach that map, unit, graphics mode or event. Check what appears or plays in the game too. Keep full logs private.

For a Lua game, `assets` also reports `script` if the game read the script document. If the v0.3.0 launcher shows a generic setup error, check `script.stoppedAt` for a failing frame and `script.error` for the source line where available. With the same script, rehearse at least through that frame using inputs that reproduce the failure. The following extracts the script summary without displaying private log lines.

```powershell
$report = .\coop-pack.exe assets '.\Signal.zip' 'C:\Path\To\Attempt\logs\coop.0.log' | ConvertFrom-Json
if (!$report.ok) { throw $report.error }
$report.script
```

Use a lowercase ID of 1–63 letters, digits, dots or hyphens starting with a letter or digit, a title up to 80 characters, and three numeric version parts of up to six digits each. Keep the ID stable and increment the version for a new distribution. A change to the manifest, rules, asset paths or bytes, or the campaign content creates a separate pack identity with separate co-op progress and audio preferences. Keep the earlier ZIP to resume an old save.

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

Share only the campaign and asset trees, plus the asset checksum list when present. Leave out the old launcher, DLLs, runtime and logs. Both players use the same mod-capable launcher and choose **Custom maps → Open folder… → My Project**. Opening only the inner campaign skips the overrides. No new manifest, repackaged client or ZIP is required.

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

Omit `rules` to keep the map's settings. For a one-human map, use `"mode": "solo"` and `"players": 1`. Solo can include computer opponents. For a co-op campaign, put `campaign.json` beside `mod.json` and use `"entry": "campaign.json"`. Rules and assets apply across all missions, including Easy variants. Relative paths use forward slashes. Keep maps outside `assets/`.

## Rules

Use whole numbers and the game's zero-based unit and weapon IDs. Each unit or weapon ID may occur once per table. Supply every field in a row. Omit unused tables.

| Setting | Values and effect |
| --- | --- |
| `units` | IDs 0–227. Hit points 1–8,388,607, armor 0–255, build time 1–65,535 game ticks. Shields, mineral cost and gas cost are 0–65,535. This disables the default unit settings for that row. |
| `weapons` | IDs 0–99 for original game settings, 0–129 with Brood War settings. Damage and per-upgrade bonus are 0–65,535. A weapon can be shared by several units. Include unit rows for the users of the weapon whose map settings need to be enabled. |
| `resourceBonus` | Add 0–1,000,000 minerals or gas per human. Omitted resources default to zero. At least one must be positive. The new one-shot trigger follows existing triggers so their record numbers stay stable. Later map triggers can change the balance again. |

The kit edits the existing `UNIS` and `UNIx` tables on temporary copies. Export the appropriate settings in the editor first. These limits describe the fields the kit accepts. Verify actual unit behavior in a private game. Fixed placements, upgrades, a unit's shield capability and trigger actions can all affect what you see.

## Art, audio and other game data

Set `"assets": true` and create `assets/` beside the manifest. Mirror the game's resource paths. For example, a request for `unit/terran/example.grp` looks for `assets/sd/unit/terran/example.grp` on an SD read, then `assets/unit/terran/example.grp`. That example illustrates the directory structure. Use a path the game actually opens. Paths with an explicit resolution prefix such as `hd2/` use that prefix. Set `"hd": true` to request HD graphics for this game. This requires the appropriate installation and account access.

The launcher prepares one snapshot per mission. The game verifies its hash before startup and serves matching files for that process. Everything else uses the normal game data. No files are written into StarCraft. A clean game process starts the next mission.

- Allowed suffixes are `.anim`, `.bin`, `.cv5`, `.dat`, `.dds`, `.fol`, `.grp`, `.json`, `.lod`, `.lof`, `.log`, `.loo`, `.los`, `.lou`, `.ogg`, `.pcx`, `.png`, `.tbl`, `.vf4`, `.vr4`, `.vx4ex`, `.wav`, `.webm` and `.wpe`. Here `.log` is a game sprite offset file. Keep personal logs out of your project.
- Use ASCII letters, numbers, underscores, periods, spaces and hyphens for asset names. Use ordinary files, no links, and unique paths ignoring case. Asset paths below `assets/` can be up to 213 characters. Short paths also help on Windows.
- Up to 4,096 nonempty asset files, 128 MiB per asset, 64 MiB per map, 256 KiB per manifest and 1 GiB total expanded data. Leave room for paths and snapshot headers. ZIPs must have the manifests at their root. Use the kit to build them.
- Only load trusted content. The kit checks names, limits, hashes and fields. It cannot certify game data as safe or ensure the engine requests each file. Packs cannot supply a DLL, executable, EUD map or script entry point.

## Require a separate game client

Use the v0.3.0 or newer Map Kit for `coop-pack client` and the same launcher release on both PCs. The v0.2.0 launcher can only open data-only mods. Keep using a data-only project unless gameplay or an interface actually depends on custom native code.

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

Each player opens the project, chooses **Choose game client…** and selects the DLL from a separately trusted source. Check the full SHA-256 with the author. Approval allows native code to run with the player's Windows permissions. A matching checksum alone cannot establish trust. Decline unfamiliar clients. Approval lasts for the current selection, including retries. **Mod details → Forget client**, reloading, changing projects or closing the launcher clears it. The original launcher files stay intact. Never replace files in its `bin/` directory.

## Test and share

```powershell
.\coop-pack.exe check '.\Signal'
.\coop-pack.exe pack '.\Signal' '.\Signal-1.0.0.zip'
.\coop-pack.exe verify '.\Signal-1.0.0.zip'
```

Each command prints JSON. Check `ok`, the player slots, variant warnings and `campaignSha256`. The first ten characters are the displayed pack code. `sha256` on a map describes the original file. `stagedSha256` describes the playable copy when rules are enabled. `archiveSha256` identifies the ZIP download. To compare a download, append `--sha256` and the full archive hash to `verify`.

Choose **Custom maps → Open file…** in a mod-capable player. Select the ZIP or `mod.json`. Opening only a map or the inner `campaign.json` skips the enclosing mod. Choose **Mod details** to review the selected changes, then **Check files**. For a solo map, choose **Play solo**. For co-op, compare the pack and CO-OP codes on both PCs before opening a room. Test both difficulties, retry, each branch and resume.

To confirm an override, click **Game logs**, find the attempt and select its `logs\coop.0.log`. Run this with the same folder or ZIP you played.

```powershell
.\coop-pack.exe assets '.\Signal' 'C:\Path\To\Attempt\logs\coop.0.log'
```

The command checks the game's snapshot hash and reports `requested` and `unobserved` files. A missing request can simply mean you have yet to reach that map, unit, graphics mode or event. Check what appears or plays in the game too. Keep full logs private.

Use a lowercase ID of 1–63 letters, digits, dots or hyphens starting with a letter or digit, a title up to 80 characters, and three numeric version parts of up to six digits each. Keep the ID stable and increment the version for a new distribution. A change to the manifest, rules, asset paths or bytes, or the campaign content creates a separate pack identity with separate co-op progress and audio preferences. Keep the earlier ZIP to resume an old save.

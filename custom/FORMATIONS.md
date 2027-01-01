# Add starting armies to a map

Use `coop-pack formations` for an ordinary one- or two-human Use Map Settings scenario. A formation places one mobile unit at each point of a rectangular grid. The command appends placements to a disposable copy, keeps existing units and trigger numbers intact, then reopens and checks the edited scenario. It requires no Lua or game installation.

## Preview two companies

Run PowerShell 7 in the extracted Map Kit. Start with a copy of a map that has human players in P1 and P2. This example places 200 Marines per player in two rectangles at the north end of a map at least 64 tiles wide. Check the coordinates against your terrain and existing units. Smaller formations leave room for training and scripted reinforcements.

```powershell
$map = 'C:\Maps\Basin.scx'
$recipe = 'C:\Maps\companies.json'
$output = 'C:\Maps\Basin-companies.scx'
if (Test-Path -LiteralPath $recipe) { throw 'Use a new recipe filename' }
$check = .\coop-pack.exe inspect $map --details | ConvertFrom-Json
if ($LASTEXITCODE -or !$check.maps[0].details) { throw 'Review the source map first' }
@{
    sourceSha256 = $check.maps[0].details.sourceSha256
    formations = @(
        @{ slot=1; type=0; x=80;   y=112; columns=20; rows=10; spacingX=32; spacingY=32 }
        @{ slot=2; type=0; x=1328; y=112; columns=20; rows=10; spacingX=32; spacingY=32 }
    )
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $recipe -Encoding utf8
$preview = .\coop-pack.exe formations $map $recipe | ConvertFrom-Json
if ($LASTEXITCODE) { throw $preview.error }
$preview | ConvertTo-Json -Depth 5
```

For a solo scenario, add `--solo` to `inspect` and assign each grid to an active player. Computer slots work too. Native melee and EUD maps are unsupported.

## Check the placement budget

- Each recipe needs the original map's lowercase SHA-256 and 1–128 grids. Coordinates and spacing are integers in pixels. `x` and `y` locate the first center. Each column advances right by `spacingX` and each row advances down by `spacingY`. Both spacings must be at least 32. Leave 16 pixels at each map edge. The kit rejects duplicate centers, including any already occupied in the source map.
- Give each grid a physical `slot` from 1 to 8 and a numeric `type`. Common examples are Marines (0), Zerglings (37) and Zealots (65). Accepted IDs are 0–3, 5, 7–12, 15–17, 19–23, 25, 27–30, 32, 34, 37–44, 46, 48–58, 60–72, 74–84, 86–89, 93–96, 98–100 and 102–104. The command chooses new serial numbers.
- `before`, `added` and `after` count placement records, including existing buildings, resources and start markers. The default budget is 1,700 records. To experiment with more, add `"extended": true` alongside `sourceSha256` in the JSON. The kit then permits up to 3,400 records.
- The launcher uses Remastered's extended game limits for ordinary non-EUD maps by default. A recipe only controls the authoring budget. **Live placement beyond 1,700 records remains experimental.** The game's unit pool and the number of placements a scenario can load are separate constraints. Test with your actual launcher and game client. See [Remastered limits](https://havonz.github.io/SCRMapDocs/What-is-EUD/) and the [original map limits](https://wiki.staredit.net/wiki/Map_Limits).

## Export and verify

Allow extra space for larger units. In a local co-op test on a 512 × 512 map, 900 extra Marines per side at 80-pixel spacing yielded 903 mobile units per player including the three starters at frame 240. A different test on a 64 × 64 map placed 900 Dropships per side at 32-pixel spacing. The game reported 416 and 389 mobile units at frame 240. These tests changed several variables. They do not establish a maximum or a universal spacing rule.

Review `formations`, `humans`, `warnings` and `reviewInGame`. Export to a new name with the original extension. Each difficulty variant needs its own source hash and preview.

```powershell
$built = .\coop-pack.exe formations $map $recipe $output | ConvertFrom-Json
if ($LASTEXITCODE) { throw $built.error }
if ($built.mapSha256 -ne $preview.mapSha256) { throw 'Output differs from preview' }
.\coop-pack.exe inspect $output --details --before $map
```

Run a private [encounter](MODS.md#test-a-two-player-encounter). Count the arrivals at each starting position. Test movement around walls and across chokepoints, supply, reinforcement triggers, training, victory and defeat. A valid grid can still overlap impassable terrain or the footprint of a larger unit. Subunits and combat effects also consume engine resources. Keep the recipe and diagnostic copies outside the distributed pack.

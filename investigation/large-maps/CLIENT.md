# Native large maps in the built-in client

This branch adds experimental maps up to **512 × 512** to the x64 Remastered
client for build 1.23.10.13515. Open a trusted solo or two-player map with
**Open file…** in classic or HD graphics. Both players need the matching
framework build. No extra client, OpenBW installation or changes to
`StarCraft.exe` on disk are required.

## Native melee

Open **Four Rivers 512.scx** with the matching launcher and choose
**Play solo**. The default is Terran against three computers playing
Protoss, Zerg and Terran. You can change your race, reduce the computer
count, keep the map's starting races or set all opponents to one race.
These choices apply to one run. Each of the 28 resource sites has eight
1,500-mineral patches and one 5,000-gas geyser. The game assigns starts
and supplies workers, headquarters, the initial 50 minerals, computer
behavior and end conditions. The map contains no gameplay triggers.

For two players, open the same **Four Rivers 512 Teams.scx** on both
PCs and use the private room as usual. This map uses Top vs Bottom.
The two commanders share vision and fight a team of computers. The map
fixes both teams and all races. Remastered can shuffle starting slots.
Each client records the actual player numbers in host and guest order
and includes them in the shared simulation checks.

If you are eliminated first, stay connected and watch until the game
ends. The first local defeat is provisional while an ally can still
win. For a retry both clients must observe both defeats, the same
terminal frame and matching simulation history. A drop, early exit
or split victory and defeat cannot advance the room.

Authors opt in with one `SCMF` CHK section containing exactly 13 ASCII
bytes, without a trailing zero.

| Section data | Human slots | Computer slots | Game type |
| --- | --- | --- | --- |
| `solo-melee-v1` | P1 | 1–7 starting at P2 | Melee |
| `coop-melee-v1` | P1 and P2 | 1–6 starting at P3 | Top vs Bottom |

Use contiguous slots, fixed races, one in-bounds start per player,
no triggers or briefing, and one map with standard rules. In co-op,
assign both humans to the same allied force with shared vision and
allied victory. Use the built-in client. Unmarked
maps keep Use Map Settings, even with zero triggers. Older launchers
cannot select this game type.

### Live checks

- In a private C01 Regular test with a command driver, the human started
  in the northwest. At frame 4,560 the player had eight SCVs, a Barracks,
  a Refinery, 120 gas and two Marines. The eastern Terran computer killed
  both Marines by frame 6,720. This run stopped on its time limit.
- In an accelerated local test the same human took the southwest start.
  Two Depots were complete by frame 5,760. Three Marines had crossed
  north from row 367 to row 242 or farther. Minimap clicks showed the
  scouted northern base under fog, the southeast resources and home.
  The Zerg attacked from the east. A Marine was queued manually in the
  Barracks. After the frame 10,320 sample the launcher reported defeat
  and returned home.
- The extracted preview omits the driver, speed changes and detailed
  unit logging. In that build, mouse selection and right-click mining
  worked at the southern start. A manually placed Supply Depot finished
  and raised supply from 4/10 to 4/18.
- In the eight-player development test, frame 9,600 had 610 units
  including resources. All seven computers had gas, four had scored
  kills and one Protoss had a second Nexus. The launcher reported
  defeat. This test did not reach eight full armies.
- In a private accelerated South Crossing duel the human-side command
  driver mined, built a Spawning Pool and sent Zerglings from column
  210 across column 256 to attack a Protoss computer at column 302 on
  row 320. The last command sample was at frame 7,620. The launcher
  reported victory and returned home. The test used ordinary commands
  and the game's melee victory condition.
- In the first long Top vs Bottom run, the computers destroyed the
  second commander's base at frame 11,410 and the first at 13,735.
  Both games observed both defeats. The launcher had already recorded
  a partial result. After fixing that case, a controlled test ordered
  each commander's workers to attack their own base at different times.
  Both launchers stayed synchronized through frame 1,920 and agreed
  on defeat and `RETRY` at 2,048. This checked an early elimination
  with the players in the opposite order.
- A separate close-start test paired two Zerg commanders against a
  Protoss computer. Private test drivers issued mining, construction,
  training and attack commands. Both launchers confirmed victory at
  frame 4,311 and agreed on `END`. The test drivers are excluded from
  the client patch and downloads.

## What ran

The cases below used C01 Regular in isolated game processes on one PC.
P6 was the computer opponent. Two-player checks used the private loopback
relay. The [course generator](../../windows/large-map-course.py) places
Marines and issues normal move orders. There are no position transfers.
The return order requires all Marines in their far targets. Victory
requires that step and all Marines back home. A timeout gives defeat.

| Course | Route in tiles | Observed result |
| --- | --- | --- |
| 512 × 512 solo, P3 | Column 244 → 262 → 244 on row 320 | Victory |
| 512 × 512 solo, P3 | Row 244 → 262 → 244 on column 320 | Victory |
| 512 × 512 co-op, P3 and P8 | Both preceding routes in the same match | Both won at frame 343 |
| 512 × 512 co-op, P3 and P8 | (486, 507) → (504, 507) and (507, 486) → (507, 504), then back | Both won at frame 343 |
| 512 × 512 co-op, P3 and P8, 1,018 water obstacles | Both boundary crossings, with a wall in each direct route | Both won at frame 405 |
| 512 × 512 solo, 4,069 water obstacles | Column 244 → 262 → 244 around the wall on row 320 | Victory |
| 512 × 512 solo, 7,177 water obstacles | Column 244 → 262 → 244, detouring around a wall on row 320 | Victory |
| 512 × 512 co-op, 7,223 water obstacles | Tile 240 → 276 → 240 along row and column 321, with six obstacles on each route | Both won at frame 746 |
| 512 × 512 co-op, 200 Marines each | Tile 224 → 288 → 224 along row and column 384 | Both won at frame 1,614 in a diagnostic build |
| 64 × 64 co-op control | Tile 12 → 30 → 12 on row and column 40 | Both won at frame 343 |

Both roles agreed at frames 0 and 240, and also at 480 and 720 on the
longer course. They recorded the initial orders at frame 33. The return
orders ran at frame 374 on the six-obstacle routes, 219 on the single
wall routes and 188 on the open courses. A 320 × 128 solo course and
a 64 × 64 solo control also won with the built-in client. The team results
come from the framework's matching terminal reports. Solo playtest reports
an outcome without synchronized frame samples.

## How it works

The [launcher](../../runtime/game.mjs) uses the dimensions and identity of
the staged CHK. It clears stale launch settings for each child process.
When both axes fit 256 tiles, the client uses the original layout. On a
larger map the launcher requests the expanded layout before initialization.
Both clients recheck the staged archive hash, dimensions, player count and
game mode before lobby setup. The host checks the selected map entry.
The simulation reader checks the dimensions on both sides.

The [client patch](../../windows/patches/coop-large-maps.patch) validates
the expected engine operands before applying the changes in memory. It
expands the terrain buffers, the 512-pitch region grid, the 2,048-pitch
walk grid, the foliage storage, both sprite row lists, the renderer's
per-row visibility masks and the HD minimap's static tile cache (relocated
from its 65,536-tile static array to 512 × 512 `u16` tiles alongside the
sprite lists, with its copy length raised from 131,072 to 524,288 bytes).
Packed terrain uses the actual map width. Enlarging the inline region grid
moves later Pathing fields by 0x60000 bytes. The region and split-region
counts retain their existing limits. The client's own lookups use the same
layout.

### Large formations

The `armies` course places 200 Marines and 25 Supply Depots per commander.
Every Marine must enter the opposite target square before the return
order. Both groups must come home. On the first builds, the clients
agreed through frame 480 and disconnected before the frame 720 check.
The 256 × 256 control completed at frame 1,521. A separate 512 × 512
control with both groups in the northwest stayed synchronized but
missed the movement deadline at frame 1,924.

The renderer still used a 256-byte table indexed by sprite row. The
expanded layout gives it 512 bytes and updates its clear, read and
write operations together. The diagnostic pair then agreed through
frame 1,440, including the return order at frame 870. The game and
launcher synchronization checks remain enabled. This test covers
movement of two full armies in a scenario. It does not establish
long-running eight-player stability.

### Why dense terrain failed

Remastered allocates a pathing region for each initial terrain rectangle
before merging smaller regions. On the original 512-square lake test, the
builder exhausted its 5,000 entries during this first pass. The same map
loaded when the 49 lakes were removed. Both versions had the same units
and triggers.

Above 65,536 tiles, the initial search now considers up to 16 × 14 tiles.
Its growth pass normally searches two more tiles in each direction,
clipped to the map. The engine still requires matching terrain class and
edge connectivity. It builds the final bounds and neighbors as usual.
The original 49-lake scenario loaded without edits, used 1,272 final regions
and reached frame 720. Both local players reported 2,233 final regions
on the 1,018-obstacle course. Separate solo
courses with 256, 441 and 1,021 water obstacles also completed the detour.
Final counts are measured after merging. They do not measure peak usage.

The previous 7,177-obstacle failure used 35,866 fully blocked cells. To
stay within the table, the builder shares records among small, fully
impassable obstacles. This starts when at least 2,500 eligible obstacles
alone would meet the native merge target. Each must be at most nine
tiles and surrounded by one connected component of plain ground. Only
obstacles starting in the same 16 × 16 area can share an ID. This
changes the region graph for blocked terrain. It preserves the walk
grid, separate ground components, partial tiles and the original map.
The native flood fill searches six extra tiles close to these groups.
Widening it around ordinary walls, too, made the Marine take a longer
route and miss the deadline on the solo course.

After merging, the client checks each simple ground and obstacle tile
against its final region and stops on disagreement. The solo course
used 2,177 final regions. Both co-op clients on the longer course
verified 36,106 blocked tiles and 225,516 ground tiles with 2,087 regions.
The remaining 522 cells are the engine's bottom interface margin.

Highly fragmented terrain can still exceed the budget. A separate
negative control with 7,130 isolated walkable areas stops with
`MAP_REGIONS` before frame 0. Joining those areas could create false routes.
The client reads the builder's overflow flag and reports a specific failure
to the launcher and Map Kit. Other large-map initialization failures use
`LARGE_MAP_INIT`. Obstacle count alone cannot predict whether a map will load.

### Native minimap

Above 256 tiles, the original fallback leaves both terrain and fog drawing
callbacks empty. The client selects the engine's terrain and fog renderers
and samples every fourth tile along each axis. It rounds the dimensions up
and centers the result in the 128-pixel control. Each minimap pixel covers
128 world pixels. A 512 × 512 map fills the control and a 320 × 128 map
occupies 80 × 32 pixels. The unit markers, camera and input handlers use
the same scale. There is no overlay.

In the solo camera test the lake, both angled waterways and the unexplored
lower-left area appeared in their expected locations. Center View moved
the camera marker to (496, 496), (16, 16), (496, 16), (16, 496), (320, 320)
and back to (255, 255). The camera test is untimed and has no movement
victory condition. Its time limit ends observation.

A temporary development build passed every minimap pixel and a one-pixel
border through the game's coordinate conversion routine. All 16,900 points
on 512 × 512 and 2,788 points on 320 × 128 matched the expected world
coordinates, including edge clamping. This tested the conversion without
dispatching mouse events. The packaged build omits the diagnostic code.

### Command and graphics tests

- A private solo command test selected a Marine, ordered it from column
  244 to 262 on row 320, then back. It was at the target by frame 200
  and home by frame 440. A regular building order to an SCV at frame 80
  placed a Supply Depot at (484, 480). It was complete by frame 760.
  The test used the command queue and the map's victory conditions.
  The launcher does not include the test driver.
- HD graphics on build 13515 initially crashed after minimap initialization
  because the HD minimap terrain builder read past the end of its static
  65,536-tile (`131,072`-byte) tile copy into adjacent `.data`. Relocating
  and expanding that copy to `512 × 512` `u16` tiles resolved the crash:
  - **Four Rivers 512.scx** solo melee ran in HD (`hd=true`, `switching=false`
    through frame 540), visually verified with HD Command Center, SCVs,
    minerals, fog and all 28 resource sites on the minimap.
  - **tour.scx** (`512 × 512`) ran in HD through frame 240, visually verified
    with an HD Marine at `(496, 496)` and the full revealed lake, waterways
    and unexplored southwest block on the HD minimap.
  - **320 × 128** solo control won in HD (`hd=true` through frame 300),
    visually verified with a centered `80 × 32` HD minimap.
  - **512 × 512 co-op boundary pair** and **far-corner `(486..507, 486..507)`
    co-op pair** both ran in HD (`hd=true`, `switching=false` on host and
    guest through frame 360), stayed synchronized at frame 240 and agreed
    on `END` victory at frame 343.

## Known limits

- The large layout is for non-EUD scenarios and solo or lockstep co-op,
  including the bundled Lua client (coordinates up to 16,384 × 16,384 pixels).
  Rollback sessions are rejected. Separately approved external native clients
  keep their existing limits and approval rules.
- Saves, replays, longer matches, reconnects and separate-PC
  synchronization remain unverified.
  Classic minimaps inspect each four-by-four tile block to preserve narrow
  walls, rivers, bridges and explored corridors; HD minimaps render every tile.
  The engine still has finite region and split-region tables. Test each map.
- An untimed solo scene reached frame 240 with 19 units and the expected
  resources. This was a visual and startup check, separate from the
  movement victories. The tests do not establish 1024 × 1024 support.

## Reproduce

Follow the [Windows guide](../../windows/README.md) to build the patched
player and Map Kit. Use your verified campaign ZIP in `local/` for the
editor settings, the pinned StormLib and a private game installation.
Set `$kit`, `$player` and `$install` to the extracted Map Kit, launcher
and StarCraft directories. Use a fresh fixture directory for each run.

```powershell
node --test windows/large-maps.test.mjs
$base = "local/exercise-solo-$([Guid]::NewGuid().ToString('N'))"
python -B custom/test_maps.py $base --live-solo
$maps = python -B windows/large-map-course.py "$base/victory.scx" $kit
$tool = Join-Path $kit 'coop-pack.exe'
python -B windows/large-map-melee.py "$base/victory.scx" $kit "$maps/Four Rivers 512.scx"
python -B windows/large-map-melee.py "$base/victory.scx" $kit "$maps/Four Rivers 512 FFA.scx" --opponents PZTPZTP
python -B windows/large-map-melee.py "$base/victory.scx" $kit "$maps/Four Rivers 512 Teams.scx" --ally P --opponents ZT
python -B windows/large-map-melee.py "$base/victory.scx" $kit "$maps/South Crossing 512.scx" --race Z --opponents P --close
& $tool inspect "$maps/Four Rivers 512.scx" --solo
& $tool check "$maps/Four Rivers 512.scx"
& $tool check "$maps/Four Rivers 512 Teams.scx"
foreach ($case in 'horizontal','vertical','pair','corner','lakes','classic','islands','ponds','gauntlet','armies') {
    $project = Join-Path $maps $case
    & $tool init "$project.scx" $project
    if ($LASTEXITCODE) { throw "Could not prepare $case" }
    $limit = if ($case -in 'horizontal','vertical','islands','ponds') {
        '--solo','--seconds','45'
    } elseif ($case -eq 'armies') {
        '--frames','2400'
    } elseif ($case -eq 'gauntlet') {
        '--frames','1440'
    } else {
        '--frames','720'
    }
    & $tool playtest $project --launcher $player --install $install @limit
    if ($LASTEXITCODE) { throw "Playtest failed for $case" }
}
```

Before running, check for active games or audits. Confirm each solo
result is `victory` and each pair reports `stop=result`, `decision=END`,
matching trigger frames and two samples per role (four for `gauntlet`,
seven in the measured `armies` run). A successful file
check or a timed stop alone cannot establish movement.

Open `tour.scx` in the launcher to observe the six camera positions, or
`explore.scx` to control the camera yourself. In Explore, check the four
corner scouts and the one at (320, 320). Use the minimap to visit them,
then find the enemy at (48, 48). Run the negative control separately.
It should fail with `MAP_REGIONS` without reporting a completed mission.

```powershell
& $tool init "$maps/overflow.scx" "$maps/overflow"
if ($LASTEXITCODE) { throw "Could not prepare the overflow test" }
$result = & $tool playtest "$maps/overflow" --launcher $player --install $install --solo --seconds 45 |
    ConvertFrom-Json
if ($result.ok -or $result.players[0].failure -ne 'MAP_REGIONS') {
    throw "Expected the pathing region limit"
}
```

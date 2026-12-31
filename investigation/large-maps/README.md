# Can StarCraft Remastered play a map larger than 256 × 256?

**Update.** The [built-in client experiment](CLIENT.md) passed native
512 × 512 movement in solo play and a local two-player game, including
the dense course with 7,223 water obstacles. This page
preserves the earlier v0.4.1 investigation and its original conclusions.

## Original baseline

With the earlier client, Remastered build 13515 rejected
both a 257 × 128 map and a 128 × 257 map before a single simulation frame.
We did get a Marine to reach column 262 of a 320-column course and return in
one match. That version used two connected sections on a 256 × 256 map.
The unit and camera jumped between sections.

The long-term goal is a single continuous 512 × 512 world. A player should be
able to issue one ordinary move across the old boundary, watch the unit walk
there, build, explore and fight on either side, and see the same result on both
PCs. A successful file check, a simulated path or a transfer between sections
does not meet that goal.

| Question | What we established |
| --- | --- |
| Can our tools read a 512 × 512 archive? | Yes. They preserve the dimensions and can extract the full scenario. The normal Rust terrain decoder still rejects it. |
| Can Lua represent the larger space? | The experimental offline interface handled 16,384 pixels per axis. The released client still uses 8,192. |
| What stops a native wide map first? | StarCraft returns an error during map selection, before unit movement, Lua callbacks or multiplayer synchronization. |
| Did we find the precise internal check? | No. The return values locate the failure at the game interface. The internal implementation is still unknown. |
| What works in the game today? | Normal maps through 256 × 256 and one purpose-built example with two connected sections. |

## The strongest test changed only two bytes

We built two ordinary Brood War scenarios from the same verified solo fixture.
Both have **40,960 tiles**, a flat surface and the same fog mask. Both start
the player near the origin. This test keeps the original timed victory
trigger, so it tests whether the game can start without requiring an edge move.

| Measurement | Control | Wide map |
| --- | --- | --- |
| Dimensions in tiles | 256 × 160 | 320 × 128 |
| Uncompressed scenario size | 156,229 bytes | 156,229 bytes |
| Terrain / fog bytes | 81,920 / 40,960 | 81,920 / 40,960 |
| Width and height bytes, little-endian | `00 01 A0 00` | `40 01 80 00` |
| Map selection / entry error | `0 / 0` | `0x80000001 / 2` |
| Observed simulation | Frames 0–356, victory | No frames, lobby failure |

The [comparison script](#how-to-reproduce-the-equal-area-comparison) reopens both archives and
compares the extracted `staredit/scenario.chk` files byte for byte. Only
zero-based offsets **1,138** and **1,140** differ. Both belong to the four-byte
`DIM ` payload. These offsets refer to the two generated scenarios only.
The compressed SCX archives differ in length.

This rules out total tile count and changes in terrain bytes, units, orders,
triggers and editor settings as explanations for this pair. Changing the
dimensions changes the outcome. The separate one-tile tests below narrow that
observation to each axis. The evidence cannot distinguish a direct size check
from a later calculation inside map selection that depends on those dimensions.

### What Reverse Engineer Anything verified

We ran [Reverse Engineer Anything](https://github.com/morluto/rea) (REA)
7.2.0 locally through its [standalone CLI](https://github.com/morluto/rea/blob/main/docs/getting-started/cli.md).

- **Game identity.** `inspect-pe-resources` identified a 15,734,912-byte x64
  PE32+ file. Its SHA-256 matched the project's [pinned game identity](../../evidence/identity.json).
  REA examined 79 resource entries and reported 39 resources with complete
  inventory coverage. The version resource matched the recorded location.
- **Scenario contents.** REA reported the raw CHK as an unsupported standalone
  format. We therefore exported every section with its header, numbered it in
  file order and verified that joining all 30 files reconstructed the exact CHK.
  REA's `compare-artifacts` reported **29 unchanged sections**. Only
  `007-DIM.bin` and its containing directory changed. There were no additions,
  removals, unknowns or contradictions. The script supplied the byte offsets.
- **Limits.** REA verified file identity and content differences. The private
  game observer supplied the live return values. We did not recover the
  internal validation routine or change the game executable.

SHA-256 values for the uncompressed scenarios allow independent comparison.

| Scenario | SHA-256 |
| --- | --- |
| 256 × 160 | `6fcac3b474e35914770e4af160ed7128582767ca80de1063d67aaca4d7aefb33` |
| 320 × 128 | `2b14571cecb0f142f0abe2a1ac848a1374d85f5e868c8391f09096a768445319` |

## All 15 live solo runs

Windows x64, StarCraft Remastered 1.23.10.13515, framework v0.4.1, matching
Map Kit, private installation copy and disposable profiles. Every run was
C01 Regular, P3 Terran against a P6 computer. Coordinates start at zero, so
column 255 is the last column of a 256-wide map. A lobby failure here occurred
in solo startup without a remote player.

| Map in the game | Test | Client | Runs | Outcome |
| --- | --- | --- | ---: | --- |
| 256 × 256 | Lua checks walkability, orders column 255 and return | Released Lua | 1 | Victory |
| 256 × 128 | Move to column 255 and back | Released + observer | 2 | Both won |
| 255 × 128 | Move to column 254 and back | Observer | 1 | Victory |
| 257 × 128 | Targets remain within columns 0–255 | Observer | 1 | Selection failed |
| 128 × 256 | Move to row 255 | Observer | 1 | Loaded, then defeat |
| 128 × 256 | Move to row 254 and back | Observer | 1 | Victory |
| 128 × 257 | Targets remain within rows 0–255 | Observer | 1 | Selection failed |
| 320 × 128 | Move to column 255 only | Released | 1 | Selection failed |
| 320 × 128 | Move to column 262 | Released + observer | 2 | Both failed selection |
| 256 × 256 | Linked version of the 320-column route | Observer | 2 | Both won |
| 256 × 160 | Equal-area control | Observer | 1 | Victory |
| 320 × 128 | Equal-area wide version | Observer | 1 | Selection failed |

**Totals — eight victories, one in-game defeat and six failures before play.**
No native 512 × 512 game was started. No test used a second human player.

The one-tile tests kept the same unit placements and movement targets as
their respective 256-tile controls. Only the dimensions, terrain and fog
lengths, and Anywhere location bounds changed. The success at width 255
also shows that odd widths alone do not explain the failures. One wide run
reported that the scenario needed the expansion. The successful controls
used the same Brood War format (`RAWB`, version 205), so that message does
not establish a missing expansion.

### What the running game exposed

The offline probe found the campaign table but
missed six relevant queries. The live observer resolved
all six on the same build. They cover loading a map by path, terrain
initialization, region lookup, pathing, tile flags and the synchronization row.
This is consistent with the project's earlier [disk](../../evidence/locators.tsv)
and [loaded](../../evidence/loaded-13515-x86_64.tsv) results. A positive
query only establishes that the analyzer recognized a candidate.

The [pinned ShieldBattery client](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/bw_scr.rs)
calls StarCraft's map selection code during lobby creation. The observer
records the returned status and the entry's error field before the launcher
reports `LOBBY`. Rejected observer cases returned `0x80000001 / 2` and never
reached the first simulation sample. We have no evidence that pathfinding
actually ran on any rejected map.

On the 256 × 128 control the Marine went from pixel (7824, 2064) to
(8176, 2064) by frame 124 and returned by frame 220. Its region changed
287 → 288 → 287. P3 gained sight of the target by frame 56 and lost it by
frame 200. The camera's left edge ranged from 7488 to 7552 pixels.
The vertical course loaded but stopped at y = 8149, short of the row-255
target at 8176. The adjusted target at 8144 succeeded. Why the last row
behaved differently remains open. These are recorded game values, without
visual verification of rendered terrain or fog.

## What worked in a single match

The linked course copies the first 256 columns into the
upper half of a native 256 × 256 map and the remaining 64 into the lower
left. We checked the placement of all 40,960 terrain and mask entries,
including a separate test with varied bytes to expose misplaced rows.

```text
Original 320 × 128                 In-game 256 × 256
┌───────────────────┬──────┐      ┌─────────────────────────┐
│ columns 0–255     │256–  │      │ columns 0–255           │
│                   │319   │      │ physical rows 0–127     │
└───────────────────┴──────┘      ├──────┬──────────────────┤
                                  │256–  │ unused           │
                                  │319   │                  │
                                  └──────┴──────────────────┘
```

The Marine walked to each edge under ordinary move orders. At row 64,
Move Unit and Center View triggers transferred it and the camera. Victory
required visits to both sections and a return to the start. The first run
won but a file lock interrupted trace collection. The recorder now writes
once after exit. The second run won with 98 samples at four-frame intervals.

| Frame | Original column | Physical tile | Event |
| ---: | ---: | --- | --- |
| 0 | 244 | (244, 64) | Start |
| 124 | 255 | (255, 64) | Last column of upper section |
| 128 | 256 | (0, 192) | First sample after transfer |
| 180 | 262 | (6, 192) | Destination reached |
| 248 | 256 | (0, 192) | Return edge |
| 252 | 255 | (255, 64) | Back in upper section |
| 344 | 244 | (244, 64) | Home |

This approach suits a scripted passage between areas. It leaves the minimap,
vision, collision, terrain adjacency and pathfinding in physical coordinates.
The example handles one Marine on one route. It cannot convert arbitrary maps,
route groups across the join or hold 512 × 512 unique tiles in a 256 × 256 grid.

## What the offline prototype proved

The offline harness generated five separate reader fixtures.
All five passed Map Kit inspection and Rust setup. Only the 256 × 256 control
passed the stock terrain decoder. These fixtures omit playable editor data.
**Never launch them in the game.**

| Tiles | Terrain bytes indexed / extracted | Duplicate indices | Outside table | Model steps |
| --- | ---: | ---: | ---: | ---: |
| 256 × 256 | 131,072 / 131,072 | 0 | 0 | 32 |
| 320 × 128 | 81,920 / 81,920 | 8,128 | 0 | 88 |
| 128 × 320 | 81,920 / 81,920 | 0 | 8,192 | 88 |
| 512 × 128 | 131,072 / 131,072 | 32,512 | 0 | 280 |
| 512 × 512 | 131,072 / 524,288 | 65,280 | 131,328 | 528 |

1. **Terrain.** StormLib and the raw Rust stream agreed byte for byte.
   The [pinned terrain index](https://github.com/ShieldBattery/broodmap/blob/4f640ced1eafde4c090eeae6757f80172543cf7e/broodmap/src/chk/chunk_type.rs)
   retains up to 131,072 terrain bytes, one quarter of the 512 × 512 data.
   The [decoder](https://github.com/ShieldBattery/broodmap/blob/4f640ced1eafde4c090eeae6757f80172543cf7e/broodmap/src/chk/terrain.rs)
   also limits each axis independently.
2. **Regions.** The pinned [bw_dat helper](https://github.com/neivv/aise/blob/da4fed681dc09bda7a21c0051f60cdad98cc7226/bw_dat/src/pathing.rs#L33-L47)
   uses `y × 256 + x` in tile coordinates. For example, (256, 0) and (0, 1)
   both select 256. The table above measures that helper on synthetic data.
   It does not establish the layout of every table inside Remastered.
3. **Movement.** The test grid chooses a 256 × 256 page first.
   It checked all 262,144 positions in the largest fixture. Two Lua-controlled
   points moved between (250, 250) and (510, 510) through gates on both axes.
   Reversing input delivery produced the same 528-step
   trace. Steps are four-direction model moves. The model omits real unit
   footprints, collisions, AI, native region links, fog, rendering and networking.
4. **Lua and HUD.** The probe allowed 16,384 pixels. The standard
   [context](../../custom/scripting/src/context.rs) and
   [action parser](../../custom/scripting/src/actions.rs) keep the 8,192-pixel limit. Camera projection round-tripped pixel 16,383
   offline, while Lua world labels rejected coordinates above 12,288.

The [starcraft-match project](https://github.com/nicodlz/starcraft-match)
is useful background on classic x86 Brood War 1.16.1. It is an incomplete
research reconstruction for another build. It cannot establish how the
current x64 Remastered loader handles a wide map.

## What to do next

1. **Resolve native map selection first.** Use the equal-area pair as the
   reproducible case. Determine which supported map-loading path, if any,
   accepts a wider world. A successful return alone would still leave open
   whether the game allocated and retained the requested dimensions.
2. **Verify the world before gameplay.** Check distinct terrain and region
   data on either side of each boundary, including split minitiles, placement,
   vision, path costs and unit footprints. Check camera, minimap and input
   conversions against the same positions. Keep wider coordinates experimental.
3. **Prove native traversal.** Require an ordinary ground unit to walk across
   columns 255–256 and back with no transfer trigger. Repeat vertically and
   around obstacles. Compare positions and visibility, then test mixed groups.
4. **Prove co-op separately.** Compare synchronized frames and outcomes on
   two local clients, then on two PCs. Exercise retries and reconnects. Only
   then evaluate 512 × 512 performance and support claims.

The tests support keeping 256 tiles per axis as the documented ceiling.
The kit could warn earlier when an oversized map passes structural inspection.
No production launcher limit was relaxed in this experiment.

## How to reproduce the equal-area comparison

The investigation used the [v0.4.1 source](https://github.com/daltschu22/StarCraftModFramework/tree/v0.4.1)
and a separate development observer. The observer and the offline prototype
are experimental. This report leaves the shipped client and Lua limits unchanged.

The following steps reproduce the two scenarios and the file comparison
without the observer. Use a disposable checkout on Windows, Python 3.10 or
newer, the [Windows build prerequisites](../../windows/README.md) and the verified
community campaign archive under `local/`. The [solo fixture builder](../../custom/test_maps.py)
uses editor settings from BP02. Supply an extracted matching Map Kit at
`local/kit`. Run from the project root in PowerShell 7 with a fresh fixture
directory.

```powershell
.\windows\get-stormlib.ps1
python -B custom/test_maps.py local/exercise-map-size --live-solo
```

This example creates a fresh output folder, verifies both extracted scenarios,
and prints its path and the two differing offsets. It does not launch StarCraft.

```powershell
@'
import struct, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0, "windows")
from scenario import LOCAL, read, sections

base = LOCAL / "exercise-map-size/victory.scx"
out = Path(tempfile.mkdtemp(prefix="map-size-", dir=LOCAL))
fields = dict(sections(read(base)))
assert fields[b"DIM "] == struct.pack("<HH", 64, 64)
assert fields[b"MRGN"] == bytes(255 * 20)
fields[b"MTXM"] = b"\x20\x00" * 40960
fields[b"MASK"] = b"\xff" * 40960
pair = []
for width, height in [(256, 160), (320, 128)]:
    stem = f"equal-{width}x{height}"
    fields[b"DIM "] = struct.pack("<HH", width, height)
    folder = out / (stem + ".sections")
    folder.mkdir()
    for index, (name, value) in enumerate(fields.items()):
        record = struct.pack("<4sI", name, len(value)) + value
        label = name.decode("ascii").rstrip()
        assert label.isalnum()
        (folder / f"{index:03d}-{label}.bin").write_bytes(record)
    data = b"".join(f.read_bytes() for f in sorted(folder.iterdir()))
    target = out / (stem + ".scx")
    subprocess.run([LOCAL / "kit/bin/coop-inspect.exe", "--variant", base, target],
                   input=data, check=True)
    actual = read(target)
    assert actual == data
    pair.append(actual)
a, b = pair
delta = [i for i, (x, y) in enumerate(zip(a, b, strict=True)) if x != y]
assert delta == [1138, 1140]
print(out, delta)
'@ | python -B -
```

Set `$dir` to the printed folder path. With the REA 7.2.0 CLI available,
compare the two section folders. Choose a fresh output file for each run.

```powershell
$pair = @{
    left  = @{ kind = 'path'; path = "$dir/equal-256x160.sections" }
    right = @{ kind = 'path'; path = "$dir/equal-320x128.sections" }
} | ConvertTo-Json -Compress
rea compare-artifacts $pair --json --evidence_output "$dir/section-evidence.json"
```

For a live comparison, follow the [solo playtest instructions](../../custom/MODS.md#test-a-solo-scenario)
on an idle private game copy with a matching player ZIP. Run the control first,
then the wide scenario. The ordinary playtest reports the outcome or lobby
error. The numeric selection results and four-frame samples in this report
came from the separate observer.

The offline investigation also passed five probe tests, 50 scripting tests,
eight JavaScript mod tests, the default native test run and the probe Clippy
check. Ignored tests and separate-PC play are outside those results.
Keep generated maps, binaries, local profiles, raw logs and REA evidence
bundles out of version control. The bundles may record local paths.

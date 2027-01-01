# Use extended data in a private mission

The experimental x64 client and matching Script Kit share an independent Dat+ reader and mission interpreter. Both require build 13515, a private non-EUD Use Map Settings game and the `engine-dat` capability. Authoring and offline checks can run without starting StarCraft. The regular client declines this capability.

**Imported gameplay still uses StarCraft IDs 0–227.** Scripts can read additional rows and use independent counters for IDs 261 and higher. The importer does not change the game's unit definitions, replace stock units, install native plugins or run AISE, MTL or AICE scripts. The kit checks placements and enabled trigger references for unsupported IDs. The [native Roster test](../native/README.md) enables up to eight infantry types on a separate solo map.

## Try the two-player example

Run from the extracted experimental kit directory. Use a private copy of your own classic units.dat and the 64×64 Crossing Pair fixture. Supply the separately built and reviewed client. Keep the client outside the project. Both players must verify the same SHA-256 and approve the client independently.

~~~powershell
$units = '.\custom\engine\units'
$example = "$units\runtime\example"
$client = 'C:\Lab\engine-client\shieldbattery_64.dll'
Get-FileHash -Algorithm SHA256 $client
.\coop-pack.exe init 'C:\Lab\Crossing Pair.scx' .\Roster
New-Item -ItemType Directory .\source-arr
.\bin\node.exe "$units\author\units.mjs" 'C:\Lab\units.dat' "$units\author\example.json" .\source-arr\units.dat
.\bin\node.exe "$units\author\stage.mjs" .\source-arr .\Roster\assets\scmod\data --mission $example --choice=-700:1
$mod = Get-Content -Raw .\Roster\mod.json | ConvertFrom-Json
$mod | Add-Member -Force -NotePropertyName assets -NotePropertyValue $true
$mod | ConvertTo-Json -Depth 32 | Set-Content .\Roster\mod.json -Encoding utf8NoBOM
.\coop-pack.exe script .\Roster .\Roster.zip --client $client --lua "$example\roster.lua" --config "$example\config.json" --frames 240
.\coop-pack.exe verify .\Roster.zip --sha256 (Get-FileHash .\Roster.zip).Hash.ToLowerInvariant()
~~~

Choice 1 requests one extra stock Marine per player. Custom rows 261 and 262 grant 120 and 90 minerals from their hit points. Their counters start at 7 and 9. At frames 8 and 120 the example writes the incremented counts to gas only if the corresponding stock counters are still zero. Look for two mobile units per player, 120/90 minerals and 8/10 gas at frame 240. The two players' settings differ for one unit, two techs and two upgrades. Choice 2 grants no reinforcements or resources. Use new output paths for each build.

## Import one mission

Use `node custom/engine/units/author/stage.mjs ARR_DIR NEW_DATA_DIR` with Node 24 in the source tree. Supply a folder containing Dat+ units.dat and any other supported tables. Optional families are weapons, flingy, sprites, images, upgrades, techdata, orders, buttons, portdata and mapdata. The reader accepts the implemented columns of Dat+ versions 1.1 through 1.10. The kit performs full validation when rehearsing the script. Classic files need conversion first.

* Target `assets/scmod/data` in a clean project. The importer writes a new directory and leaves source files untouched. Avoid raw `arr/*.dat` and `sd/arr/*.dat` overrides. They conflict with the private data bundle.
* Add `--mission FOLDER` for files under `FOLDER/staredit`. The optional briefing.ini and availability.ini become briefing.bin and availability.bin with identical bytes. These names are private script inputs. The launcher snapshots them alongside engine.json and the declared tables. The importer skips external plugins, maps and other resources.
* Specify one `--choice=CONTROL:NUMBER` for every selectable briefing control. Selections are fixed in the pack before either player joins. The same configuration is used for every map in that project. Use one project per distinct mission setup. Rebuild after changing the selection, map, client or any input.
* Use `{"requires":["engine-dat"]}` in the script configuration. Add `orders` for briefing spawns. The kit binds the staged variants to the script. The launcher separately checks the map, asset snapshot and client identity. A pack never grants permission to run a client.

The reader limits each file to 8 MiB, the staged DAT files collectively to 32 MiB and the decoded columns collectively to 32 MiB. The 18 separately allocated side arrays are bounded by 65,535 rows per table. Each settings file is limited to 64 KiB. Unknown settings, duplicate assignments, invalid selected IDs and missing choices are errors.

## Put starting forces on a map copy

For a large initial wave or supported stock buildings, run the following from the extracted experimental kit. Use a standalone, already playable map. This produces a new project containing the revised map and the staged settings in one operation.

~~~powershell
.\bin\node.exe .\custom\engine\units\author\place.mjs 'C:\Lab\Mission.scx' 'C:\Lab\arr' 'C:\Lab\mission' .\Forces --choice=-700:1
~~~

The tool checks the kit executable, expands the selected briefing with the Rust interpreter and adds 1–64 stock units to active slots in the copied map. The map may have at most 1,700 placements in total. It checks the resulting map bytes, original hash and player slots. The output reports both hashes, selections and placements. Keep this report for comparison.

These units exist during map initialization, earlier than scripted reinforcements. The generated briefing has one fixed selection with the remaining effects. Rebuild from the original map for another choice. Run the usual `coop-pack.exe script` command on the new project with `engine-dat` enabled. Inspect terrain, building behavior and any conditions that depend on the initial unit count in game.

## Script access

| API | Result |
| --- | --- |
| `g.dat_count("units")` | Number of declared rows, including reserved positions. |
| `g.dat("units", 8, 261)` | Field 8 of row 261, in 1/256 HP. Fields and rows are zero-based. For a variable buffer, use its own element index. |
| `g.dat("units", 38, 261, 3)` | Fourth little-endian 16-bit component of the dimension box. |
| `g.dat_rule("unit", 1, 261)` | Declared availability override for P1 or nil when unspecified. Other keys are `level` and `max` for upgrades, `researched` and `tech` for technologies. Values are integers. This reports the initial declaration, not a live query. |
| `g.deaths(1, 261)` and `g.set_deaths(1, 261, n)` | Per-mission extended counter. P1–P8, unsigned 32-bit values. IDs 228–260 are reserved. Native triggers see only stock counters. |

The first successful callback commits the selected setup. Stock unit availability, upgrade levels and limits, and tech availability and research flags enter the native player tables after validation and before requested reinforcements. Existing units may cache earlier upgrade effects. Extended rules remain in script storage. Lua and the briefing share limits of 64 distinct counter writes and eight stock creation requests per tick. Spawn centers must fit the map. Native placement still depends on terrain, blockers and engine capacity. No extended counter is persisted across missions or full battle saves.

# Roster control map

Generate a disposable **solo Use Map Settings** map from a local Crosswind Basin header. Use 64-bit Python on Windows and prepare StormLib with [get-stormlib.ps1](../../../../windows/get-stormlib.ps1). The [generator](generate.py) reads only the input map's VCOD editor header into the new scenario. It builds the stock tables through [the engine lab](../../lab.py) and writes one file, `Roster.scx`, to a new directory.

From the repository root, replace the input path with your own copy.

```powershell
$basin = 'C:\MyMaps\Basin.scx'
python custom/engine/units/scenario/check.py $basin
python custom/engine/units/scenario/generate.py $basin local/roster
coop-pack.exe inspect local/roster/Roster.scx --solo --details
coop-pack.exe triggers local/roster/Roster.scx
```

The [offline check](check.py) reopens fresh maps, compares their scenario bytes, checks that an existing directory is refused and verifies exact placements, markers, resources and endings. Leave generated maps, local game data, host binaries and logs outside Git.

## Control and test runs

The control has one P1 Marine, a Barracks, a Command Center, four Supply Depots and 2,000 each of minerals and gas. The only enemy is P6's unarmed Supply Depot. The four test positions start empty. The map itself loads no extension, spawns no new types and uses no extended trigger IDs.

| Object or location | Pixel center | Intended use |
| --- | --- | --- |
| Camera, L1 | 1024, 1024 | Initial view |
| Stock Marine | 992, 1040 | P1 type 0 |
| Line A, L2 | 1088, 1040 | Host test position for P1 type 261 |
| Line B, L3 | 1184, 1040 | Host test position for P1 type 262 |
| Spare A, L4 | 1088, 960 | Additional type 261 for count checks |
| Spare B, L5 | 1184, 960 | Additional type 262 for count checks |
| Target, L6 | 1616, 1024 | P6 Supply Depot |
| Return to base, L7 | 576, 976 | P1 Command Center |
| Barracks | 832, 976 | Stock training control |

For an isolated host test, use a separate, reviewed plugin and matching extended unit data. A successful map inspection proves only that the control is well formed. Check the following in the host.

1. Confirm that the host exposes at least 263 unit rows and the expected template values before creating anything. P1 and P6 use zero-based player indices 0 and 5.
2. Compare P1 total and completed counts for types 0, 261 and 262. Before training, expect `(1,0,0)` on the control and `(1,1,1)` after finishing the line. For a separate increment and decrement check, finish one spare of each type, then remove each spare in turn. Expect `(1,2,2)`, `(1,1,2)`, then `(1,1,1)`. Verify types 5 and 6 stay unchanged to catch byte truncation.
3. Select each soldier individually and together. Compare identity, HP, armor, portrait and command buttons. Train a regular Marine, check its own count, then move and attack east. Verify that the three types can act independently.
4. Destroy the enemy Depot and inspect survivors. Return a regular Marine to the Command Center for victory. Losing the Command Center causes defeat.

## Why the map stays stock

[UnitId::optional](https://github.com/neivv/aise/blob/da4fed681dc09bda7a21c0051f60cdad98cc7226/bw_dat/src/lib.rs#L711-L721) excludes the reserved interval through 260 and checks the loaded entry count. [Tatti3](https://github.com/neivv/tatti3/blob/eb940dab410e9e197db9634322e91fb67a0b7f0f/GameData/GameData.cs#L394-L409) treats 228–260 separately. SAMASE exposes optional [creation and completion functions](https://github.com/neivv/samase_plugin/blob/c01a88f00b1aaf6286f96940b0f04498cea6c7b7/src/lib.rs#L159-L169) and [extended table access](https://github.com/neivv/samase_plugin/blob/c01a88f00b1aaf6286f96940b0f04498cea6c7b7/src/lib.rs#L200-L205). These interfaces do not establish support for placing 261 or 262 in a stock CHK unit record, a Create Unit action or a Command condition. Only the separate host should handle those IDs.

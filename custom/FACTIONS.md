# Build two armies for one UMS map

Use `factions` when two commanders need different rosters, combat stats and starting squads. A project unit ID can stay the same across maps even when the underlying unit slot changes. The project race groups players that share a roster. Each player keeps the map's Terran, Zerg or Protoss base.

This tool edits a **new map**. It does not expand the engine tables or add entries to the race picker. Names and stats affect every instance of a native slot, including CPU units, later trigger spawns, conversions and units outside the roster. Existing weapons, animation, production buildings and prerequisites still belong to that slot. Check those dependencies before choosing one.

## First run

In the Map Kit directory, copy `doctrines\crosswind-factions.json` to your project. It assumes fixed Terran players P1 and P2, open ground around the listed positions, and no preplaced Firebats or Vultures. Adjust it to your map. Keep the recipe outside the distributed pack.

```powershell
$map = 'C:\Maps\Crossing.scx'
$recipe = 'C:\Maps\armies.json'
(Get-FileHash -Algorithm SHA256 -LiteralPath $map).Hash.ToLowerInvariant()
```

Paste that digest into `sourceSha256`. Preview without an output path, review the bindings, warnings and placements, then choose an unused destination with the same extension.

```powershell
.\coop-pack.exe factions $map $recipe
.\coop-pack.exe factions $map $recipe C:\Maps\Border.scx
.\coop-pack.exe inspect C:\Maps\Border.scx --before $map
.\coop-pack.exe check C:\Maps\Border.scx
```

The compiler verifies the source digest, builds a disposable archive and reopens it before copying. It refuses to replace an existing output. If the source changed, review the changes before updating the digest. Use conventional UMS maps without EUDs and with one ordinary STR or STRx string table.

## Roster rules

- Each project unit uses a unique ID from 256 through 65535, a unique native slot from 0 through 175 and an ASCII display name of up to 48 characters. Provide all six stats in the example, including the build time in frames. The normal unit-rule limits apply.
- If the chosen slot already appears in the map's placements, review **all** owners before setting `replacePlaced` to true on that unit. The preview counts existing placements. It cannot determine every future trigger or AI use.
- Each race uses a unique ID from 16 through 65535. Set `base` to `terran`, `zerg` or `protoss`. Assign active player slots 1 through 8 once each. Names identify rosters in the recipe and report.
- The race's `units` list enables those project units for its players and disables the other project units for them. Stock units keep existing permissions unless listed under `disable` by native ID. Unassigned players keep their production permissions. Production permissions alone never prevent a trigger from placing a unit.
- Optional `formations` use **project IDs** for `type` and must belong to that player's roster. The other fields follow FORMATIONS.md. Choose open ground and leave room for buildings and exit paths.

In the example, P1 trains Survey Pyros through the Firebat slot. P2 gets Dune Runners through the Vulture slot. Check the names, resources, tech gates, queue and spawn location on each side. Test a defeat and retry on the actual campaign too.

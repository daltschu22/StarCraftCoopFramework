# Balance production, research and resources

Use the `rules` object in [mod.json](MODS.md#rules) to change a Use Map Settings scenario. These settings use the game's existing unit types, buildings, upgrades and technology IDs. They work without Lua. Native melee uses the game's standard rules.

## Give two commanders different starting options

This example assumes P1 and P2 are Terran. It disables the factory for P1, starts P1 with Stim Packs and lets P2 research them. P2 starts with level 1 infantry armor. Both commanders use the same prices. Every mineral field holds 1,800 and every bare geyser holds 6,000.

Merge this object into the existing `rules` object in your mod. Leave out any settings you want the map to control.

```json
{
  "availability": [
    { "slot": 1, "id": 113, "enabled": false }
  ],
  "research": [
    { "slot": 1, "id": 0, "available": true, "researched": true },
    { "slot": 2, "id": 0, "available": true, "researched": false }
  ],
  "upgradeLevels": [
    { "slot": 2, "id": 0, "start": 1, "max": 3 }
  ],
  "techCosts": [
    { "id": 0, "minerals": 75, "gas": 75, "time": 900, "energy": 0 }
  ],
  "upgradeCosts": [
    { "id": 0, "minerals": 100, "mineralFactor": 50, "gas": 100, "gasFactor": 50,
      "time": 1200, "timeFactor": 150 }
  ],
  "deposits": { "minerals": 1800, "gas": 6000 }
}
```

### Per-player settings

Give each row a physical map `slot` from 1 through 8 and a numeric `id`. Both human and computer players use these settings. Check the slot assignment on every mission. The first commander may occupy a different slot on the next map. Each list accepts one row per slot and ID. Supply every field in that row.

| List | Required fields | Effect |
| --- | --- | --- |
| `availability` | `enabled` | Set production availability for unit or building ID 0–227. Existing placements stay intact. The game's command cards, builder types and prerequisites still apply. |
| `research` | `available`, `researched` | Set permission to research and the initial researched state independently. Use true or false for both. |
| `upgradeLevels` | `start`, `max` | Set the initial and maximum upgrade levels. Both are integers 0–255 with `start` at most `max`. Use 0 for both to disable the upgrade. |

### Prices and map resources

- `techCosts` accepts `minerals`, `gas`, `time` and `energy`. The first three set the research cost and duration. The last sets the casting cost for abilities that consume energy.
- `upgradeCosts` accepts `minerals`, `mineralFactor`, `gas`, `gasFactor`, `time` and `timeFactor`. The factors are increments for successive levels. In the example, level 2 costs 150 minerals and 150 gas.
- Each cost list takes one row per ID. Prices, increments, energy and times are integers 0–65,535. Time uses the map editor's raw time units. If a row still uses game defaults, set every price field. For a custom row, omitted fields retain that map's values. Check both difficulties.
- `deposits` accepts either or both resource types in the range 1–65,535. Each requested type must be present. This replaces the amount in **every** placed mineral field (176–178) or bare geyser (188), including those near enemy bases. Extractor buildings and harvest rates stay unchanged. To give players starting funds, use `resourceBonus`.

### Map requirements

| Setting | Original StarCraft | Brood War |
| --- | --- | --- |
| Production | `PUNI` | `PUNI` |
| Technologies | IDs 0–23 in `PTEC` and `TECS` | IDs 0–43 in `PTEx` and `TECx` |
| Upgrades | IDs 0–45 in `UPGR` and `UPGS` | IDs 0–60 in `PUPx` and `UPGx` |
| Placed resources | `UNIT` | `UNIT` |

The kit edits existing sections in a temporary copy. If a map has both layouts, it updates each layout that contains the ID. To resolve a missing table error, export the corresponding settings from your map editor. The [CHK format reference](https://www.starcraftai.com/map-making/chk-format) lists technology and upgrade IDs. Some IDs are unused and some effects have engine-specific limits.

Run `coop-pack.exe check MyProject` before [packing and verification](MODS.md#test-and-share). Review the slots and staged hashes. Play both variants privately. Try each build command, inspect the research buttons and prices, then confirm resource amounts at a starting base and an expansion. Triggers can change gameplay after the initial setup.

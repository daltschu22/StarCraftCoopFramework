# Write an extended units.dat

This standalone Node 24 tool creates a SAMASE Dat+ table for an author using a compatible reader. It writes a new file and refuses to overwrite an existing one. It includes no game data. Use private copies of your own input files and keep generated assets out of Git.

## Play a native infantry recipe

For [the controlled solo map](../native/README.md), the authoring kit accepts one to eight entries with template names and whole hit points. Pass `--roster` to check that subset and write the table offline. The solo runner does this automatically.

```powershell
node custom/engine/units/author/units.mjs local/author/units.dat custom/engine/units/author/infantry.json local/output/infantry.dat --roster
```

The [Barracks trial](../native/README.md#train-units-at-the-barracks) accepts a [production recipe](barracks.json) for one or two Marine variants. It writes prices, supply and build times to the new rows. The experimental client supplies the queue integration separately.

## Add two unit IDs

Run from the repository root. Put the source table in local/author/ and create local/output/ first.

~~~powershell
node custom/engine/units/author/units.mjs local/author/units.dat custom/engine/units/author/example.json local/output/units.dat
node --test custom/engine/units/author/units.test.mjs
~~~

[The recipe](example.json) starts with a classic table or a Dat+ base with 261 rows. It appends IDs 261 and 262 from row 0 with 120 HP and 3 armor, then 90 HP and 5 armor. The source row stays independent. IDs 228–260 are reserved. For an already expanded base, start at its current entry count. Each id must be the next consecutive ID. Use an existing non-reserved row as from.

- **Classic input.** Supply a 19,876-byte units.dat. The writer expands all 54 columns, fills the seven partial ranges, reserves the special rows and adds wireframe mode, wireframe ID and icon ID. It emits Dat+ 1.4 so Tatti3 can apply later defaults. A classic file lacks creation programs and command sets. Tatti3 can populate stock requirements from Firegraft and stock command sets when no separate buttons.dat is present. The new rows have no active training program or new producer buttons. The JSON summary reports null for missing fields.
- **Extended input.** Supply Dat+ 1.4 through 1.10 with all 54 classic columns and fields 0x41–0x43. The writer retains the version, field widths, previous rows and AI guard lists. Where available, it copies the source command set and linked unit indices. Each enabled creation requirement gets its own owner ID, word offset and opcode list. Keep the matching buttons.dat, strings, wireframes and other resources with your project.
- **Combined input.** Start from a compatible Dat+ table and append `--classic local/author/stock.dat` to the command to overlay classic stock data before cloning. Existing extended creation offsets take precedence when the base includes a requirement buffer. A field that cannot hold the supplied values causes an error.

### Recipe fields

| Options | Values |
| --- | --- |
| id, from | Required integer destination and existing source IDs |
| hitPoints256, armor | Positive HP in 1/256 units up to 2,147,483,647. Armor 0–255 |
| shieldsEnabled, shields | 0 or 1, and 0–65,535 |
| groundWeapon, airWeapon, groundHits, airHits | Weapon 0–130 where 130 means none. Hit counts 0–255 |
| acquireTiles, sightTiles, armorUpgrade | 0–255, 1–11, 0–61 |
| minerals, gas, buildTime | 0–65,535 for costs. Build time 1–65,535 |
| supplyProvidedHalf, supplyRequiredHalf | 0–255 in half-supply units |
| buildScore, destroyScore | 0–65,535 |
| wireframeFrom, iconFrom | Existing unit whose wireframe mode and frame, or command icon, should be reused |
| buttonsFrom, requirementsFrom | Existing donor with button references or an enabled creation program, respectively. Both require the corresponding Dat+ fields |

An inherited button set controls the selected unit. Training it from a building requires a separate command entry on the producer. The writer cannot establish whether an external icon, button set or game client exists. The reader must support these fields and extended IDs across selection, commands, AI, targeting, counts and synchronization. The stock framework and its read-only unit probe do not install the output into a running game.

## Implementation and checks

[units.mjs](units.mjs) exports expandUnits(baseBuffer, recipe, optionalClassicBuffer), describeUnits(outputBuffer, ids) and writeUnits(basePath, recipePath, outputPath, optionalClassicPath). The reader accepts the explicit Dat+ header, 8/16/32-bit scalars, u16 rectangles, canonical unit-owned requirements and the documented guard lists. It rejects unsupported field IDs, unknown flags, overlapping fields, truncated lists and invalid row references. Keep input and output below 64 MiB. [Tests](units.test.mjs) use synthetic tables and an independent directory decoder. They check stock values, partial columns, reserved defaults, rectangle bytes, references, word offsets, list boundaries and existing-file protection. No external program is needed for these checks.

The format follows the public [SAMASE specification](https://github.com/neivv/tatti3/blob/eb940dab410e9e197db9634322e91fb67a0b7f0f/datspec.md), [Tatti3 reader and writer](https://github.com/neivv/tatti3/blob/eb940dab410e9e197db9634322e91fb67a0b7f0f/GameData/DatTable.cs), [classic unit layout](https://github.com/neivv/tatti3/blob/eb940dab410e9e197db9634322e91fb67a0b7f0f/GameData/LegacyDatDecl.cs#L76-L230), [missing-field defaults and companion loaders](https://github.com/neivv/tatti3/blob/eb940dab410e9e197db9634322e91fb67a0b7f0f/GameData/GameData.cs) and [opcode parameter counts](https://github.com/neivv/tatti3/blob/eb940dab410e9e197db9634322e91fb67a0b7f0f/GameData/Requirement.cs#L64-L73). The code accepts minor versions through 10 even though the specification's introductory version example predates several later changes.

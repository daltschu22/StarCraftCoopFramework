# Customize an existing unit, building or weapon

Start with a mod that declares its own classic DAT tables in `assets/arr`. Use files you have permission to edit and share. The Map Kit reads only the selected project. It never extracts the installed game's tables. For basic prices, damage and health without custom tables, use the [balance editor](editor/index.html) and [map rules](TECH.md).

## Preview and export

1. Run `.\coop-pack.exe arsenal .\MyMod` to list the available tables, supported fields and full `sourceSha256`. Use a folder, mod.json or a kit ZIP.
2. Save the recipe below outside the project as `balance.json`. Replace the placeholder with the full hash and remove any table you do not supply. Check the unit IDs against your own assets.
3. Preview the effect. The command edits a temporary project and reports the original and edited table hashes, IDs and new campaign hash. If a checksum list no longer matches, stop and check the source.
4. Export to a new ZIP. Compare its campaign hash with the preview and verify the archive hash.

```json
{
  "sourceSha256": "FULL_PACK_HASH",
  "units": [
    { "id": 0, "groundWeapon": 0, "supplyRequiredHalf": 3 },
    { "id": 109, "supplyProvidedHalf": 20, "buildTime": 480 }
  ],
  "weapons": [
    { "id": 0, "maxRange": 144, "cooldown": 16 }
  ]
}
```

```powershell
$plan = .\coop-pack.exe arsenal .\MyMod --edits .\balance.json | ConvertFrom-Json
if ($LASTEXITCODE) { throw $plan.error }
$zip = .\coop-pack.exe arsenal .\MyMod .\Balance.zip --edits .\balance.json | ConvertFrom-Json
if ($LASTEXITCODE -or $zip.campaignSha256 -ne $plan.campaignSha256) { throw 'Review the source and recipe.' }
.\coop-pack.exe verify .\Balance.zip --sha256 $zip.archiveSha256
```

## Choose fields

IDs start at zero. Change only the fields you need. Use whole numbers. The format references below describe the binary layouts.

| Table | Edits |
| --- | --- |
| [units.dat](https://github.com/poiuyqwert/PyMS/blob/master/PyMS/FileFormats/DAT/UnitsDAT.py) · 19,876 bytes | IDs 0–227. Supply values use half points, so 3 means 1.5 supply. `hitPoints256` uses 256 per HP. Weapon 130 means none. `groundHits` and `airHits` are independent of the weapon assignment. `shieldsEnabled` is 0 or 1. |
| [weapons.dat](https://github.com/poiuyqwert/PyMS/blob/master/PyMS/FileFormats/DAT/WeaponsDAT.py) · 5,460 bytes | IDs 0–129. Ranges and splash radii use pixels. The cooldown must be positive. Changing a shared weapon affects every unit using it. Splash requires a compatible explosion type. |
| [flingy.dat](https://github.com/poiuyqwert/PyMS/blob/master/PyMS/FileFormats/DAT/FlingyDAT.py) · 3,135 bytes | Movement IDs 0–208, independent of unit IDs. `speed256` uses 256 per pixel per frame. Acceleration, halt distance and turn radius use raw table values. Animation-controlled movement may ignore the speed setting. |

Use `appearanceFrom` to reuse another unit's movement/graphics ID and portrait, and `voiceFrom` for its sound ranges. Both refer to the initial project, even if the source unit also has edits. Choose compatible units with matching animation, weapons and shadows. Buildings, ground units and air units must each stay within their own group. These changes leave production, prerequisites, orders, collisions and footprints in place.

The kit rejects other table sizes and arbitrary offsets. A structurally valid table can still produce unintended gameplay or incompatible graphics. The game may use alternate resource paths. Review the asset receipt with `coop-pack assets`, test both graphics modes and check training, attacks and movement in game. Map-specific stats can override DAT defaults. Keep the previous ZIP for existing saves.

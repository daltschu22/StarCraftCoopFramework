# Native Roster on StarCraft x64 build 13515

Create one to eight new infantry types in a private solo game. Each type gets a native ID starting at 261. Change the recipe and rerun the test with the same client. The map contains only classic placements. The client creates each additional unit on frame 2 beside the stock Marine.

## Write a recipe

Copy [infantry.json](../author/infantry.json) into a scratch folder or start with this file.

```json
{
  "units": [
    { "from": "marine", "hitPoints": 85, "armor": 2, "sightTiles": 8 },
    { "from": "firebat", "hitPoints": 165, "armor": 4 }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `from` | Required template. Use `marine` (0), `ghost` (1), `firebat` (32) or `zealot` (65). |
| `id` | Optional. When present it must match the row in order from 261 to 268. IDs 228 through 260 are reserved. |
| `hitPoints` | Whole HP from 1 to 9999. The older `hitPoints256` field also works for whole HP. Supply at most one of these fields. |
| `armor` | Base armor from 0 to 255. |
| `sightTiles` | Sight radius from 1 to 11 tiles. |

Omitted stats come from the selected template. Its weapons, animations, shields and other behavior stay inherited. Each row describes a new type and creates one soldier. The eight-type ceiling matches the test formation on this map.

## Reproduce the test

Use PowerShell 7 from the repository root. Follow the [engine build instructions](../../README.md#build-and-check) for the experimental Script Kit and client. Prepare [StormLib and a Basin.scx template](../scenario/README.md), a local StarCraft installation and a matching extracted mod-capable launcher. Keep the client DLL outside the game and the mod. Review the client and supply the SHA-256 of the binary you approved.

~~~powershell
$run = @{
    Install = 'E:\Program Files\StarCraft'
    Template = 'C:\MyMaps\Basin.scx'
    Kit = (Get-Content -Raw local\script-kit.json | ConvertFrom-Json).kit
    Launcher = 'C:\Lab\Coop-Player-Preview'
    Client = 'local\engine-client\shieldbattery_64.dll'
    TrustSha256 = 'REPLACE_WITH_REVIEWED_CLIENT_SHA256'
}
.\custom\engine\units\native\play.ps1 @run -Recipe .\custom\engine\units\author\infantry.json
~~~

[The runner](play.ps1) reads the classic data, applies the recipe, builds a new solo map and verifies the ZIP. Omitting `-Recipe` selects [the original two Marines](../author/example.json). Each run saves the requested stats in `definitions.json` and the live report in `result.json` under a new ignored `local` directory. It does not launch Samase or load a separate host plugin.

- The default run orders every new unit east on frame 24 and attacks the P6 Supply Depot on frame 168. ID 0 stays put. Each new unit must advance more than 128 pixels and the target must lose HP.
- Add `-Control` to run the same map with only the read-only preview. The report should contain `unitTableCopy` alone.
- Add `-Manual` to leave orders to the player. Keep the squad stationary through frame 24. The observer expects the whole squad alive at starting HP. Use `-Seconds 120` for a longer run.

Inspect `players[0].script.engine.nativeRoster` in the result. The report requires matching frame 2 and frame 24 or later readings. The runner requires at least frame 240 and checks IDs, templates, HP, armor and sight against the recipe. The client checks the active list, ownership, completion and native counts for the squad and each low-byte alias. For example, IDs 261 and 262 would become 5 and 6 if the high byte were lost. The depot HP is recorded in 1/256 HP units. The separate `unitTableCopy` always checks the original private 263-row preview before binding the actual roster.

## How the client creates the units

Static inspection of Samase 0.10.28 x64 showed its creation wrapper checking the reserved range 228–260, the loaded unit count, the 16-bit ID limit and the player number. It forwards the full ID to the underlying creation routine. The framework uses its existing pinned [samase_scarf](https://github.com/tec27/samase_scarf/tree/30120b9db7eba99b7d8d6c4efee6e74aa995db5f) dependency to locate game data and routines. The standalone [host experiment](../host/README.md) is a different path.

1. [The layout analysis](plan.rs) matches the 54 classic columns, wireframes, button sets, status entries, four counter arrays and all three lifecycle functions. Unknown reference forms, counts or descriptor origins stop setup.
2. The runner sets `SB_COOP_UNIT_PROBE=1` and `SB_COOP_ROSTER=1` only for the trial. The runner pins the generated table with `SB_COOP_ROSTER_DAT_SHA256` for this process and restores the previous settings after the run. The client requires one P1 human, a non-EUD UMS game, the exact staged map, observer and table digests, and build 13515. It skips replays. The ordinary client and packs alone cannot enable the trial.
3. On frame 1 [the client](roster.rs) checks the initial counters, translates the [authored rows](columns.rs) to native field widths and preserves each template’s live acquisition range. It verifies the existing game references before publishing the expanded tables and refreshing the typed reader. Storage lasts for one game process. The executable on disk stays unchanged.
4. On frame 2 the client invokes the native creation function with P1's default skin owners. It checks the returned pool entry and ID before either completion phase. It re-reads the game's active units and counters after each completion. The Lua observer only logs data.

## Local evidence

The [mixed infantry run](../../../../evidence/infantry-13515-x86_64.json) used the four-template recipe in C01 Regular. The client checked each ID after creation, then reported live health, armor, sight and counters for the squad. The stock Marine stayed in place while the four new units moved east and attacked the depot.

The [original two-Marine reports](../../../../evidence/native-roster-13515-x86_64.json) summarize two separate solo C01 Regular runs on one PC. Both used the same ZIP and optimized client. In the enabled run all three soldiers were still active at frame 960. The two new units moved east and the enemy depot fell from 500 HP to zero. The control enabled only the table preview. Both tests ended at their time limits. Neither result establishes a campaign victory.

An early development run crashed when creation received a null skin pointer. Passing a two-byte P1 skin record fixed that call. Another check rejected a byte-for-byte copy of the file's acquisition range. The game calculates that field during loading, so the test preserves the inherited live value.

## Scope

Only the reviewed solo map and observer are supported. All templates use existing visuals. The framework still restricts general placement, training, scripting and co-op to stock types. The experiment relocates unit totals, completed counts, kills and deaths, but only verifies the first two in live play. It does not expand every availability, AI, strength, trigger or UI table. Production, selection and status displays, death attribution, ownership changes, saves, rollback and replay playback require further checks. Do not use this client for general campaigns or multiplayer with extended IDs.

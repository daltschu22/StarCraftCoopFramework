# Native Roster on StarCraft x64 build 13515

The experimental framework client can create two new unit types in a solo Use Map Settings game. Both use Marine art, orders and weapons. The map contains only classic placements. The engine creates the two additional units on frame 2.

| Native ID | HP | Base armor | Initial position |
| ---: | ---: | ---: | --- |
| 0 | 40 | 0 | 992, 1040 |
| 261 | 120 | 3 | 1088, 1040 |
| 262 | 90 | 5 | 1184, 1040 |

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
.\custom\engine\units\native\play.ps1 @run
~~~

[The runner](play.ps1) reads the installed classic data, applies [the example recipe](../author/example.json), builds a new solo map and verifies the ZIP. Each run uses a new ignored directory under `local` and saves its report there. It does not launch Samase or load a separate host plugin.

- The default run orders 261 and 262 to move east on frame 24 and attack the P6 Supply Depot on frame 168. ID 0 stays put. The test requires both units to move and the target to lose HP.
- Add `-Control` to run the same map with only the read-only preview. The report should contain `unitTableCopy` alone.
- Add `-Manual` to leave orders to the player. Keep the squad stationary through frame 24. The observer expects all three units alive, at starting HP, for the test. Use `-Seconds 120` for a longer run.

Inspect `players[0].script.engine.nativeRoster` in the result. The report requires a matching frame 2 reading and another at or after frame 24. The runner requires at least frame 240. Each observation checks the active list, three raw IDs, HP, ownership, completion and the totals and completed counts for all five IDs. The two alias checks cover IDs 5 and 6, which would appear if the high byte were lost. The depot HP is recorded in 1/256 HP units. The separate `unitTableCopy` describes a check before the native binding.

## How the client creates the units

Static inspection of Samase 0.10.28 x64 showed its creation wrapper checking the reserved range 228–260, the loaded unit count, the 16-bit ID limit and the player number. It forwards the full ID to the underlying creation routine. The framework uses its existing pinned [samase_scarf](https://github.com/tec27/samase_scarf/tree/30120b9db7eba99b7d8d6c4efee6e74aa995db5f) dependency to locate game data and routines. The standalone [host experiment](../host/README.md) is a different path.

1. [The layout analysis](plan.rs) matches the 54 classic columns, wireframes, button sets, status entries, four counter arrays and all three lifecycle functions. Unknown reference forms, counts or descriptor origins stop setup.
2. The runner sets `SB_COOP_UNIT_PROBE=1` and `SB_COOP_ROSTER=1` only for the trial. The client requires one P1 human, a non-EUD UMS game, the exact staged map, observer and table digests, and build 13515. It skips replays. The ordinary client and packs alone cannot enable the trial.
3. On frame 1 [the client](roster.rs) checks the initial counters, translates the [authored rows](columns.rs) to native field widths and preserves the live Marine's calculated acquisition range. It verifies the existing game references before publishing the expanded tables and refreshing the typed reader. Storage lasts for one game process. The executable on disk stays unchanged.
4. On frame 2 the client invokes the native creation function with P1's default skin owners. It checks the returned pool entry and ID before either completion phase. It re-reads the game's active units and counters after each completion. The Lua observer only logs data.

## Local evidence

The [paired reports](../../../../evidence/native-roster-13515-x86_64.json) summarize two separate solo C01 Regular runs on one PC. Both used the same ZIP and optimized client. In the enabled run all three soldiers were still active at frame 960. The two new units moved east and the enemy depot fell from 500 HP to zero. The control enabled only the table preview. Both tests ended at their time limits. Neither result establishes a campaign victory.

An early development run crashed when creation received a null skin pointer. Passing a two-byte P1 skin record fixed that call. Another check rejected a byte-for-byte copy of the file's acquisition range. The game calculates that field during loading, so the test preserves the inherited live value.

## Scope

This is a fixed solo experiment. The two types share existing visuals. The framework still restricts general placement, training, scripting and co-op to stock types. The experiment relocates unit totals, completed counts, kills and deaths, but only verifies the first two in live play. It does not expand every availability, AI, strength, trigger or UI table. Production, selection and status displays, death attribution, ownership changes, saves, rollback and replay playback require further checks. Do not use this client for general campaigns or multiplayer with extended IDs.

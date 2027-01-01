# Crosswind Basin

Mine, train infantry and choose a shore to attack along. Destroy the P6 Barracks in the north while keeping at least one completed Command Center alive. The example leaves construction, training, combat, gathering and movement to StarCraft. Lua controls the garrison, Field aid, an Easy income bonus and two objective switches.

The [mission script](examples/rts.lua) configures [four reusable functions and a unit lookup](examples/rts-kit.lua). The [configuration](examples/rts.json) embeds the module with the script. The [battle fixture](examples/rts-field.json) supplies synthetic input only during offline rehearsal. No extra DLL or artwork is needed when using the matching Lua-capable launcher.

## Rehearse with the Map Kit

Open PowerShell in the extracted Map Kit. Run this check without StarCraft or a map.

```powershell
.\scmod-script.exe check .\examples\rts.lua 1500 --config .\examples\rts.json `
    --units .\examples\rts-field.json --humans 1,2 --width 2048 --height 2048
```

In the fixture both players use Field aid at frame 16. P1's wounded Marine reaches 28 HP and P2's reaches 40 HP. Both retain 25 gas. Two invalid clicks are ignored. Two defenders hold the Barracks. The other troops receive orders toward P1 at frame 720 and P2 at frame 1440. The fixture removes the Barracks at 1480 and Lua sets switch 251 at 1488. With `--difficulty easy`, expect one raid at 960. Rehearsal checks commands and switches. Test movement, construction, gathering and each ending in the game.

## Use your own map

1. Start with a copy of an ordinary Use Map Settings scenario. Place one or two allied human players with one completed Command Center per player, workers, a Barracks, infantry and mineable resources. Set P6 as a hostile computer with a completed Barracks, defenders and open ground five tiles south of it. Keep the computer's scripted infantry under Lua control. Avoid assigning a second AI to the same force.
2. Reserve four switches. On startup give each human a budget, for example 150 minerals and 50 gas, and set switch **250**. Set **249** to force Easy tuning on a standalone map. Leave **251** and **252** clear. The script waits for all starting bases and hostile ownership.
3. Add a shared Victory trigger for **251** and a shared Defeat trigger for **252**. Lua checks completed structures every 24 frames. Losing all human Command Centers takes precedence over destroying the last enemy Barracks in the same interval. The native triggers deliver the result to the launcher. Keep these numbers free of other uses.
4. Run the following from the matching Map Kit with a fresh ZIP name. For co-op you can also use a campaign folder. Check the mission order and slot numbers before playing. Avoid adding the rehearsal fixture to the project.

```powershell
$source = 'C:\Maps\MyBasin.scx'
$argsForScript = @('--lua', '.\examples\rts.lua', '--config', '.\examples\rts.json')
$preview = .\coop-pack.exe script $source @argsForScript | ConvertFrom-Json
if (!$preview.ok -or !$preview.canPackage) { throw 'Check the preview and map warnings.' }
$zip = 'C:\Maps\Basin-v1.zip'
$built = .\coop-pack.exe script $source $zip @argsForScript | ConvertFrom-Json
if (!$built.ok -or $preview.campaignSha256 -ne $built.campaignSha256) { throw 'Review changed inputs.' }
.\coop-pack.exe verify $zip --sha256 $built.archiveSha256
```

Without a fixture the offline script waits for switch 250 because the checker does not run map triggers. Select the **scripted ZIP** with **Open file…** on each PC. The plain source map alone waits for Lua to set an outcome. Check the pack codes and review each local script setting before launch.

## Tune a force

The numbers near the top of `rts.lua` bind this faction to existing engine unit types. Players train Marines with the normal Barracks and support them with SCVs. Changing these IDs changes which existing units have the ability or take part in raids. Supply compatible controllable units, graphics and map settings separately. The module does not allocate new engine IDs.

| Component | Default behavior |
| --- | --- |
| Field aid | Target your own wounded Marines within 96 pixels of the point and one of your active SCVs within 160. At most 12 Marines gain up to 16 HP each. Spend 25 gas and start a 240-frame cooldown only after a successful heal. Both games check the synchronized sender slot at delivery. |
| Defense and raids | The first two P6 Marines within 320 pixels of the Barracks hold position. Every 720 frames up to five more attack-move toward a surviving Command Center. Later raids alternate between commanders. Easy sends up to three every 960 frames. |
| Production | Request one P6 Marine every 144 frames, or every 240 on Easy. Stop at 30 active Marines. Five blocked exits delay the request. This is a scripted reinforcement budget independent of the computer's bank. |
| Income | Easy credits 25% of positive net mineral increases after activation. Fractional credits carry over. Native refunds and trigger gifts count too. Spending in the same frame can reduce the bonus. This leaves the engine's cargo size and harvesting orders unchanged. Set `bonus=0` if your map already scales income. |

The wave timers use multiples of 24 simulation frames. Keep the default scan and edit bounds when composing effects. Ability selection checks up to 32 nearby workers and 64 nearby Marines in unit ID order. If a unit's ownership changes, the next cast checks its new slot.

## Add a production choice at an existing building

The separate [production script](examples/rts-production.lua) adds a targeted Scout order to a selected, completed Barracks. Select your own grounded Barracks, choose **Order + rally** and pick walkable ground. The Vulture starts outside the Barracks and travels to the chosen point. The normal command card remains available.

```powershell
.\scmod-script.exe check .\examples\rts-production.lua 340 `
    --config .\examples\rts-production.json --units .\examples\rts-production-field.json
```

The [production fixture](examples/rts-production-field.json) selects both Barracks. At frame 8 each commander pays 75 minerals and 25 gas. P2 cancels at 24 for a full refund. P1 requests a Vulture at 248 and gives it a move order at 249. Each player finishes with 100 minerals and 50 gas.

- Adjust `recipe` in the Lua file to change the name, unit type, production building, required technology building, support building, costs, duration and cap. Use a supported mobile ground unit and a positive duration in frames. Match the explanatory text to the new requirements.
- Each commander can reserve one job. The sample needs a completed Academy and allows one active Vulture per grounded Supply Depot, up to four. This separate cap counts active Vultures from every production source. The Lua roster omits units in transports. The API does not expose the native supply balance, queued training slots or research state. Configure native availability and prerequisites separately.
- Cancellation before release or loss of the producer returns the payment. At completion a missing prerequisite or lost capacity also refunds the player. The script retries blocked exits for 120 frames. Leave five tiles of clearance south of the Barracks.
- A successful creation request has no authoritative receipt. For 24 frames the script looks for a single new unit of the expected type and owner near the exit. Keep that type exclusive to this exit when testing. If multiple candidates appear, rally manually. With no observed arrival, the script reports uncertainty and avoids issuing a duplicate or refund. Test crowded maps and the engine unit limit in game.

### Combine both scripts

The battle script runs the optional production callback only while the mission is active. It records balances after production so scripted refunds earn no Easy bonus. Copy the examples to an editable directory and save this wrapper as `combined.lua` beside them.

```lua
local battle, train = import("basin"), import("production")
return function(frame, game, ui)
    battle(frame, game, ui, train)
end
```

Save this as `combined.json` in the same directory. Pass the wrapper and configuration as `--lua` and `--config` when building the map. Keep both the native mission endings and the reserved switches.

```json
{
  "requires": ["info", "helpers", "modules", "hud", "world", "orders", "nearby",
               "switches", "soft-edits", "targeting", "selection", "diagnostics"],
  "sources": {"rts": "rts-kit.lua", "basin": "rts.lua", "production": "rts-production.lua"}
}
```

## Generate an original test map from the checkout

Use Windows x64, Python, the repository's pinned StormLib and the verified community campaign ZIP in `local/`. The generator reads only the editor validation table from the verified BP02 scenario. It creates fresh terrain, placements, resource fields, triggers and player settings. From the repository root, choose an unused destination.

```powershell
.\windows\get-stormlib.ps1
python -B custom/scripting/examples/rts-map.py local/crosswind
```

Use the generated `coop` directory as the source for a one-mission campaign with Regular and Easy variants. For solo, select `solo/Basin.scx` or `solo-easy/Basin.scx`. Both solo files launch as standalone Regular scenarios. The second map sets switch 249 and starts with extra resources and infantry. Rehearse the co-op map with the fixture above, then test both players healing and both branches of the ending triggers before sharing.

The generator also writes an editable two-mission co-op campaign under `showcase`. The second mission swaps commander roles, adds a second target and starts each player with an Academy. Build the project from the generated directory using the full path to your extracted Map Kit.

```powershell
Set-Location local/crosswind
$kit = 'C:\Tools\Map Kit\coop-pack.exe'
& $kit check .\showcase
& $kit script .\showcase .\Crosswind-Command.zip --lua .\combined.lua --config .\combined.json
& $kit verify .\Crosswind-Command.zip
```

Only the scripted ZIP contains both the battle and production logic. When testing The Causeway, confirm that destroying the first Barracks leaves the mission running. Destroy both while keeping a Command Center to win.

To run the offline regression suite with Node 24, set `$env:SCMOD_SCRIPT` to the matching `scmod-script.exe` and run `node --test custom/scripting/examples/rts*.test.mjs` from the checkout. The suite also recognizes the local debug tool under `custom/scripting/target/debug/`.

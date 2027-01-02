# Native engine experiments

Use private UMS missions on Windows x64 build 13515. The separate client runs native code with the player's permissions. Review its source and verify its SHA-256 independently on both PCs. Keep the DLL separate from maps and out of the installed game. The normal downloads do not enable these experiments. Replay playback and EUD maps are unsupported.

| Experiment | What changes |
| --- | --- |
| [Move orders](movement.rs) | `engine-routes` plans a ground route in the synchronized native order handler. |
| [Shared objects](pools/README.md) | `engine-pools` requests 5,760 shared sprites, 11,520 shared images and 800 bullets. A mismatched layout stops startup. |
| [Dat+ and mission settings](units/runtime/README.md) | `engine-dat` reads eleven table families, handles preselected briefing choices and applies classic player rules in private UMS games. Extended IDs are available as data and script counters. |
| [Extra unit types](units/native/README.md) | The private Roster test spawns up to eight infantry types from [a JSON recipe](units/author/infantry.json). The [Barracks trial](units/native/README.md#train-units-at-the-barracks) tests two Marine variants in the native production queue. Co-op still uses stock IDs. |

## Build and check

Use PowerShell 7 from the repository root with the [Windows prerequisites](../../windows/README.md#optional-standalone-development-build). Pick fresh output paths. Both players need the same resulting DLL.

```powershell
. .\windows\env.ps1
.\custom\engine\check.ps1
.\windows\build-custom.ps1 -KitOnly -Scripts -Engine
.\windows\build-client.ps1 -Lua -Engine -Output local\engine-client
$kit = (Get-Content -Raw local\script-kit.json | ConvertFrom-Json).kit
$client = (Resolve-Path local\engine-client\shieldbattery_64.dll).Path
Get-FileHash -Algorithm SHA256 $client
```

The checks cover the router, pool layout, unit table model, Dat+ reader and writer, mission interpreter, solo plugin with a simulated host, and script loader with and without the engine feature. The optional timing benchmark and tests requiring private data are ignored by default. The build applies the engine patches to a disposable client source tree. A pack can request a named capability, never supply a client or authorize one. Use the [separate client procedure](../MODS.md#require-a-separate-game-client) on each player.

## Run the fixtures

Prepare StormLib as described in the [Windows guide](../../windows/README.md) and supply your own Crosswind Basin map for its editor validation header. The [generator](lab.py) creates fresh terrain, placements and triggers in an empty destination. The [observer](observer.lua) only reads state and logs observations. Select `Pair` for two players or `Solo` for one.

```powershell
python custom/engine/lab.py 'C:\Maps\Basin.scx' local/engine-maps
& "$kit\coop-pack.exe" script 'local\engine-maps\Crossing Pair.scx' local\crossing.zip `
  --client $client --lua custom/engine/observer.lua --config custom/engine/both.json
```

Use the reported archive digest with `coop-pack.exe verify ZIP --sha256 DIGEST`. Open the same ZIP with both launchers. The [control](control.json) requests neither feature. Use [routes](routes.json) for movement alone, [pools](pools.json) for object capacity alone or [both](both.json) to combine them. Rebuild the ZIP after changing the client or config.

* **Crossing.** Select the Marine and right-click across the water. Compare the two clients' `SCMOD_ROUTE` records and the final position. Walk back and issue Stop partway through. Check a direct move on clear ground as well.
* **Volley.** Watch 640 stock Missile Turrets engage 640 enemy Overlords. Inspect both native bullet counters. An observed count above 400 is evidence that the extra slots were used.
* **Ceiling.** The same setup uses 820 turrets and 820 Overlords to exercise the 800-slot limit.
* **Pressure.** The 820-turret battle shares the map with 1,700 Marines and 990 map sprites. Compare this map against a control using the same client and terrain.
* **Grid.** Allow 2,600 completed Pylons to initialize their fields. Check shared sprite usage on both sides. Inspect local rendering and field overlays separately.

### Record both clients

For an automated local pair, review the separate DLL, compare its full SHA-256 against a trusted independent value and supply that value to the kit. Use a launcher matching the current framework. Set the optional environment flags in a disposable PowerShell session. The pool flag also samples standard limits in a control run. The unit flag enables a read-only check of the loaded tables. Leave both unset for normal play.

```powershell
$env:SCMOD_POOL_PROBE = '1'
$env:SB_COOP_UNIT_PROBE = '1'
& "$kit\coop-pack.exe" playtest local\crossing.zip --launcher $launcher --install $install `
  --client $client --trust-sha256 $verifiedHash --frames 1920
```

Use the same command with the stress maps and `--frames 240`. Check both players' `lastSynced` and `script.engine` in the JSON report. The optional fields `observedBullets` and `observedSprites` are samples, so the true peak may be higher. `moves` and `waypoints` count recorded detours for at most 48 logged route decisions. `unitTableCopy.published` stays false. These diagnostics do not enter the synchronization comparison.

## Movement behavior

The [router](paths/mod.rs) uses the unit's footprint and 8-pixel terrain cells. It checks straight lines, searches at coarse and fine resolutions, then removes unnecessary turns. Integer work limits are shared by a synchronized command batch. Movement never depends on the camera, local input timing or wall clock.

For an eligible human ground Move, the client reserves up to five engine order records before inserting any turns. The original destination stays last. A direct path, insufficient work or order budget, too many turns or no safe path leaves the ordinary order intact. Formation movement, changing blockers, unit collision and short-range steering stay with StarCraft. Queued moves, targeted orders, attacks, air units and AI orders are outside this change.

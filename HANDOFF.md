# StarCraft Mod Framework architecture

Use the [player guide](PLAY.md) to start a game, the [mod guide](custom/MODS.md) to build a project and the [Windows guide](windows/README.md) to compile and test the launcher. [AGENTS.md](AGENTS.md) maps common tasks to source files and checks.

## How the game runs

| Component | Responsibility |
| --- | --- |
| [Windows Forms](runtime/Window.cs), [home screen](runtime/Start.cs) and [desktop worker](runtime/launcher.mjs) | Show the selected content, check the player build and route UI commands. Node ships with the launcher. |
| [Rust backend](native/src/main.rs) | Verify the game installation, stage reference maps, check the final map bytes, build player slots, evaluate observations and manage SQLite checkpoints. The [adapter](runtime/native.mjs) sends bounded requests through local pipes to `bin/coop-desktop.exe`. |
| [Rust room process](native/src/channel.rs) and [relay](relay/README.md) | Keep the private TLS room open across missions. Verify the relay endpoint and [check the connection](native/src/preflight.rs) before the briefing and again at launch. Fall back through the room when direct UDP is unavailable. |
| [Session coordinator](runtime/session.mjs) and [game bridge](runtime/game.mjs) | Coordinate votes, difficulty, rounds and synchronized observations. Start a fresh StarCraft process for each mission through the pinned ShieldBattery add-on and local WebSocket. |

The desktop requires the Rust backend. The JavaScript store and room implementations remain available to controlled tests. The [Python rehearsal](route/README.md) runs offline.

## How a project loads

1. The player and Map Kit share the [project reader](custom/pack.mjs). One human slot opens a solo scenario. A campaign needs two. A folder with `mod.json` selects the enclosing project. A folder with `campaign/campaign.json` and `assets/` also loads directly. Selecting just the inner campaign skips the mod and uses the campaign's own saves.
2. An ordinary co-op map or campaign keeps its format 1 digest. For mods, the pack identity also covers the normalized manifest, rules and [asset snapshot](custom/mod.mjs). The **APP** code identifies the entire build. The **CO-OP** code covers shared runtime inputs and, for custom content, the complete pack. See [build verification](runtime/launcher.mjs) and [custom campaign identity](custom/player.mjs).
3. The launcher rechecks the source at startup and stages each map on a disposable copy. [Rule edits](custom/rules.mjs) apply to that copy. Rust checks the staged digest before building the player setup. Both co-op clients must agree on the map, briefing, player order and difficulty.
4. The [game patch](coop-session.patch) validates the snapshot structure, size and hash. A resource name selects a byte range in that snapshot. Other requests use the game's ordinary file handler. Session cleanup removes staged files. Private logs remain in `GameLogs`.

## Solo and co-op progress

- **Solo** starts one human with the map's computer opponents. It skips room setup and co-op checkpoints.
- **Co-op** keeps the two identities across retries and derives their slots anew on each mission. Changing difficulty clears both votes. The host's [checkpoint store](native/src/store.rs) records the difficulty actually played. A disconnect, inconsistent result or uncertain branch leaves the mission available.
- **Custom campaigns** use a separate database per pack. [Custom route checks](custom/player.mjs) and [Rust campaign verification](native/src/campaign.rs) check both reports and the observed branch before advancement.
- **Reference campaigns** use the [Rust planner](route/) and community pack scripts. The launcher stages compatibility fixes for P07, P10, BP02, BT06, BT08 and BZ02. Five maps offer extra story cameras. Both players must opt in. See the [campaign comparison](SINGLE-PLAYER.md) and [balance review](BALANCE.md) before changing objectives.

## Extending the framework

Use Lua first for new scripted gameplay. For external native builds, the desktop’s **Developer options…** page requires a separate SHA-256 for the current pack. The [desktop worker](runtime/launcher.mjs) checks that local input for both a file selection and a room download. The [player](custom/player.mjs) then verifies the DLL bytes, API and pack identity. The kit passes the developer’s explicit `--trust-sha256` through the same check. A room offer, settings file or mod manifest cannot grant access.

The [Lua client](custom/scripting/README.md) uses the extension hooks and the existing asset snapshot. The release includes the ordinary client and a separate `bin/lua/shieldbattery_64.dll` built with `build-client.ps1 -Lua`. The author tool and game share the same Rust runtime. The [unit adapter](custom/scripting/client/roster.rs) keeps engine pointers on the simulation thread. The [weapon adapter](custom/scripting/client/impacts.rs) records hits during combat and resolves participants against the previous and current rosters. Scripts see per-mission IDs, stage unit and counter writes and publish a read-only drawing list. The [PNG loader](custom/scripting/src/images.rs) validates the same assets at rehearsal and game startup. Only the renderer creates textures. The [button adapter](custom/scripting/client/buttons.rs) reserves `SCMOD-ACTION/1 ` and `SCMOD-ACTION/2 ` in fixed-length turn text records for button and map-point input. It excludes local notifications and chat delivery, binds requests to the engine sender, and consumes the records before native display. The [shared action checks](custom/scripting/src/actions.rs) enforce button availability and order accepted requests by map slot. The [Map Kit](windows/README.md#build-the-script-kit) uses [the script command](custom/scripts.mjs) to rehearse on a disposable copy. [Kit packaging](windows/kit-lua.mjs) records the exact launcher client hash and capabilities in `custom/lua.json`. The launcher offers **Allow scripts** only when the local manifest, required API, full hash and script path agree. Neither selection nor download grants permission. Keep the normal player, Rust extensions and data-only packing independent of the script client.

For packs declaring `campaignValues: 1`, the [room](runtime/session.mjs) includes a canonical, bounded snapshot in the offer. Both Ready messages confirm its hash. The [game bridge](runtime/game.mjs) passes `scenarioSaved` to the optional client and collects one `SCRIPT_SAVED` proposal on the ordered result path. The room checks both proposals and confirms the next digest. Both the [Rust](native/src/store.rs) and [JavaScript](runtime/checkpoint.mjs) stores write `campaign_values` in the same transaction as an agreed victory. Old checkpoints start empty. Keep the [Rust format](custom/scripting/src/values.rs) and [JavaScript validation](runtime/values.mjs) synchronized with [these tests](windows/values.test.mjs). The guest download uses the newly selected pack's store contract.

Keep project-specific behavior in data or an [optional extension module](custom/extensions/README.md). A new rule needs a map representation or tested game integration. Test its limits, staged bytes, pack identity, player agreement, cancellation and the next ordinary launch. Exercise folder and ZIP imports using the [packaged checks](windows/README.md#scenario-mod-checks).

`custom/client.mjs` validates the optional client requirement. Its API and full SHA-256 enter the normalized mod identity, which separates rooms and saves. `runtime/launcher.mjs` keeps approval in memory for the current selection. `custom/player.mjs` stages just the approved client and bundled support files for each attempt. The stock game launch remains the default. Keep all native files outside data packs. The directory adapter is limited to legacy co-op clients and has no game-side snapshot receipt.

Use private games only. Keep personal profiles, third-party assets, working copies, game archives, raw logs and invitations outside Git. [Build 13515 research](docs/BUILD-13515.md) records earlier experiments. Use the [audit](AUDIT.md) for current coverage.

## Verification priorities

1. Check the [game fingerprints](evidence/identity.json) before testing another build. Both [x86](evidence/loaded-13515-x86.tsv) and [x64](evidence/loaded-13515-x86_64.tsv) startup probes resolved 32 queries on build 13515. Only the 64-bit player package is distributed by the build scripts.
2. Exercise both sides of any affected objective. Include a delayed second player, the wrong order, or an interrupted sequence when relevant. Confirm the original mission trigger, its visible consequences and both players' results.
3. Preserve the T02 retry and transition to T03, all BZ03 ownership splits, both BT04 target choices and the BZ09 bonus threshold. A disagreement must leave the current checkpoint available.
4. Run the release checks against independent player copies. Loopback exercises do not establish connectivity on two separate computers. Record the difference between controlled mission progress and a human playthrough.

## Reproduce from a fresh checkout

Use a normal local Windows checkout. Verify the installed game version and compare SHA-256 values against [identity.json](evidence/identity.json). If the build changed, record the difference and recheck compatibility before relying on the earlier table. Inspect Git, Rust/Cargo, Visual Studio C++ tools and the prerequisites in the pinned ShieldBattery documentation. The following PowerShell is for a fresh sibling directory, from this repo's root.

~~~powershell
$pin = 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6'
$patches = (Resolve-Path .\coop-locators.patch, .\coop-session.patch).Path
git clone --filter=blob:none --no-checkout https://github.com/ShieldBattery/ShieldBattery.git ..\ShieldBattery-coop-dev
git -C ..\ShieldBattery-coop-dev checkout --detach $pin
git -C ..\ShieldBattery-coop-dev apply --check @patches
if ($LASTEXITCODE) { throw 'Patch check failed' }
git -C ..\ShieldBattery-coop-dev apply @patches
~~~

Follow [windows/README.md](windows/README.md) and the [pinned upstream instructions](https://github.com/ShieldBattery/ShieldBattery/tree/a8fc361d18ae3c10fad631b82c830fbba11fc7b6) to build the Windows client. Use the private runner for live checks. Do not use this development build with Battle.net.

After an installation update, rerun the startup and behavior checks against the new build. Save only the build, architecture, query names and booleans from the probe. Full logs can contain unrelated personal data. Use isolated test profiles and avoid public matches.

## Local inputs

Verify the exact campaign with `python route/verify_pack.py PATH_TO_ZIP`. Keep the original download outside Git.

| Archive | SHA-256 |
| --- | --- |
| CoopCampaign_v1.2.3.35.zip | `977e0364b308d15e4b213a360f4a59dadd8552799a814d85f75e9d4a921e2953` |
| CoopCampaign_v1.2.2.zip, earlier comparison only | `3ffdd99abf22c6048239173deaf3c1d9ca4eba134762686d59b306234b3ce294` |

# StarCraft Mod Framework architecture

Use the [player guide](../PLAY.md) to start a game, the [mod guide](../custom/MODS.md) to build a project and the [Windows guide](../windows/README.md) to compile and test the launcher. [AGENTS.md](../AGENTS.md) maps common tasks to source files and checks.

## How the game runs

| Component | Responsibility |
| --- | --- |
| [Windows Forms](../runtime/Window.cs), [home screen](../runtime/Start.cs), [room status](../runtime/Lobby.cs) and [desktop worker](../runtime/launcher.mjs) | Show the selected content, check the player build and route UI commands. Node ships with the launcher. |
| [Library](../runtime/Library.cs) and [local history](../runtime/library.mjs) | Store recent custom pack paths, display hints and the last successful host adapter in the local profile. Recheck the pack and load saves from the host store on selection. Generate map previews on disposable copies. |
| [Rust backend](../native/src/main.rs) | Verify the game installation, stage reference maps, check the final map bytes, build player slots, evaluate observations and manage SQLite checkpoints. The [adapter](../runtime/native.mjs) sends bounded requests through local pipes to `bin/coop-desktop.exe`. |
| [Rust room process](../native/src/channel.rs) and [relay](../relay/README.md) | Keep the private TLS room open across missions. Verify the relay endpoint and [check the connection](../native/src/preflight.rs) before the briefing and again at launch. Fall back through the room when direct UDP is unavailable. |
| [Session coordinator](../runtime/session.mjs) and [game bridge](../runtime/game.mjs) | Coordinate votes, difficulty, rounds and synchronized observations. Start a fresh StarCraft process for each mission through the pinned ShieldBattery add-on and local WebSocket. |

The desktop requires the Rust backend. The JavaScript store and room implementations remain available to controlled tests. The [Python rehearsal](../route/README.md) runs offline.

## How a project loads

1. The player and Map Kit share the [project reader](../custom/pack.mjs). One human slot opens a solo scenario. A campaign needs two. A folder with `mod.json` selects the enclosing project. A folder with `campaign/campaign.json` and `assets/` also loads directly. Selecting just the inner campaign skips the mod and uses the campaign's own saves.
2. An ordinary co-op map or campaign keeps its format 1 digest. For mods, the pack identity also covers the normalized manifest, rules and [asset snapshot](../custom/mod.mjs). The **APP** code identifies the entire build. The **CO-OP** code covers shared runtime inputs and, for custom content, the complete pack. See [build verification](../runtime/launcher.mjs) and [custom campaign identity](../custom/player.mjs).
3. The launcher rechecks the source at startup and stages each map on a disposable copy. [Rule edits](../custom/rules.mjs) apply to that copy. Rust checks the staged digest before building the player setup. Both co-op clients must agree on the map, briefing, player order and difficulty.
4. The [game patch](../windows/patches/coop-session.patch) validates the snapshot structure, size and hash. A resource name selects a byte range in that snapshot. Other requests use the game's ordinary file handler. Session cleanup removes staged files. Private logs remain in `GameLogs`.

## Solo and co-op progress

- **Solo** starts one human with the map's computer opponents. Standalone scenarios skip persistence. A mod whose entry is `campaign.json` uses a local store under `Solo/<pack digest>`. The [launcher](../runtime/launcher.mjs) submits one result with the observed branch records and optional script proposal. The SQLite transaction validates that attempt independently of the co-op protocol.
- **Co-op** keeps the two identities across retries and derives their slots anew on each mission. Changing difficulty clears both votes. The host's [checkpoint store](../native/src/store.rs) records the difficulty actually played. A disconnect, inconsistent result or uncertain branch leaves the mission available.
- **Custom campaigns** use a separate database per pack. For co-op, [custom route checks](../custom/player.mjs) and [Rust campaign verification](../native/src/campaign.rs) check both reports and the observed branch before advancement. A hub tracks unique victories in `campaign_wins`. Both players confirm the set at Ready. The last required victory takes the hub exit in the same transaction.
- **Compatible updates** retain the pack digest for room matching. An author can [declare older versions](../custom/AGENTS.md#compatible-updates) with the same save schema and route. The [migration code](../native/src/migration.rs) reads the old database in a read-only transaction, checks the preview again and copies the checkpoint into a new campaign. It leaves history and mid-mission autosaves with the original. Compatible co-op versions share the same local player identity.
- **Reference campaigns** use the [Rust planner](../route/) and community pack scripts. The launcher stages compatibility fixes for P07, P10, BP02, BT06, BT08 and BZ02. Five maps offer extra story cameras. Both players must opt in. See the [campaign comparison](SINGLE-PLAYER.md) and [balance review](BALANCE.md) before changing objectives.

## Lua and native clients

The ordinary client handles data packs. The [Lua client](../custom/scripting/README.md) ships separately in `bin/lua/shieldbattery_64.dll`. Both use the same asset snapshot. The [Map Kit](../windows/kit-lua.mjs) records the Lua client hash and capabilities in `custom/lua.json`. The [desktop worker](../runtime/launcher.mjs) identifies scripted snapshot packs pinned to the included client. For a different hash it [checks](../custom/lua.mjs) the API 1 document, required capabilities and campaign save declaration against the included build. The [window](../runtime/Window.cs) uses the local **Ask before running Lua scripts** setting when opening a pack or completing an accepted download. By default it requests the verified bundled client automatically. With the setting on, it waits for **Allow scripts**. Only the preference persists. Revocation holds until the player grants access again or reopens the pack.

For a compatible alternative, only the local play session uses the included DLL’s manifest hash. Approval and staging verify those bytes. The CO-OP code also includes that hash so both players must use the same client. Exports, downloads, pack codes and saves keep the original pack identity.

| Component | Responsibility |
| --- | --- |
| [Rehearsal](../custom/scripts.mjs) | Run scripts on disposable copies with the same Rust runtime and [PNG validation](../custom/scripting/src/images.rs) as the game. Only the renderer creates textures. |
| [Unit roster](../custom/scripting/client/roster.rs) and [weapon impacts](../custom/scripting/client/impacts.rs) | Keep engine pointers on the simulation thread. Resolve hits against the previous and current rosters. Scripts use per-mission IDs, stage writes and publish a read-only drawing list. |
| [Buttons and map points](../custom/scripting/client/buttons.rs) | Bind `SCMOD-ACTION/1` and `SCMOD-ACTION/2` turn records to the engine sender and consume them before chat display. [Shared checks](../custom/scripting/src/actions.rs) validate availability and order requests by map slot. |

[External clients](../custom/client.mjs) have a separate approval path. Their API and full SHA-256 enter the pack identity. Each player supplies the reviewed hash in **Developer options…** for that selection. The kit takes an explicit `--trust-sha256`. The [player](../custom/player.mjs) verifies and stages only the approved DLL and its support files. Native files stay outside packs. The legacy directory adapter lacks a game-side snapshot receipt.

## Saved campaign values

For packs declaring `campaignValues: 1`, the [room](../runtime/session.mjs) includes a canonical, bounded snapshot in the offer. Both Ready messages confirm its hash. The [game bridge](../runtime/game.mjs) passes `scenarioSaved` to the optional client and collects one `SCRIPT_SAVED` proposal on the ordered result path. The room checks both proposals and confirms the next digest. Both the [Rust](../native/src/store.rs) and [JavaScript](../runtime/checkpoint.mjs) stores write `campaign_values` in the same transaction as an agreed victory. Old checkpoints start empty. Keep the [Rust format](../custom/scripting/src/values.rs) and [JavaScript validation](../runtime/values.mjs) synchronized with [these tests](../windows/values.test.mjs). The guest download uses the newly selected pack's store contract.

## Build and verification

See the [Windows guide](../windows/README.md#build) for the pinned checkout and the [gameplay audit](AUDIT.md) for current coverage. Check the [game fingerprints](../evidence/identity.json) and repeat the [startup probe](../windows/README.md#probe) after an installation update. Verify the campaign archive with `python route/verify_pack.py PATH_TO_ZIP` before running a pair. Use isolated profiles and private games.

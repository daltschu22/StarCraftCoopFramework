# From co-op launcher to StarCraft modding framework

**Proposal on hold.** Finish the smaller Windows launcher first. Revisit a ShieldBattery fork when we have a specific mod that needs a change inside StarCraft.

## What works today

The released launcher handles two-player maps and campaigns. It uses Node.js to coordinate play. The [Rust library](../native/src/) already handles saves, map preparation, private connections and mission results in tests. It still needs to drive the desktop and start a real game.

We already customize ShieldBattery. The [Windows build](../windows/player-build.ps1) checks out a fixed version and applies [compatibility changes](../coop-locators.patch) and [session changes](../coop-session.patch). Those changes touch nine files under `game/`. We can keep using that setup until maintaining the patches costs more than maintaining a fork.

## Finish the launcher first

1. Connect the existing Windows interface to Rust. Check the connection before preparing a mission and again when both players are ready. Preserve short invitations, useful errors on both PCs and logs that survive closing the room.
2. Resolve the main dependency. The [launcher](../runtime/launcher.mjs) uses ShieldBattery’s Node.js add-on to start StarCraft. Confirm a supported way to launch without Node.js before promising a smaller download. A fork alone won’t remove that dependency.
3. Run the packaged launcher on two PCs. Test a custom map and a campaign. Change difficulty, lose, retry, win, advance, disconnect and resume from a copy of an existing save. Check both players’ results and measure the final download.
4. Investigate the reported Microsoft Defender detection separately. Preserve the affected build’s hash and detection details for review. Removing Node.js does not establish that the alert is resolved.

## First milestone when modding resumes

**Make a standalone solo scenario work alongside co-op.** A player should be able to select the scenario and play without opening a room, inviting a friend or creating a campaign save. Their existing co-op progress should still be there when they switch back.

- Keep installation checks, package selection, version checks, logs and game startup in the launcher.
- Let each mode decide how many players it needs, whether to use a room and how to handle results. Keep shared victory, branching, retries and both ready votes in co-op.
- Start with a small data-only mod description. Include an ID, version, supported game builds, mode, player count and starting map. Keep existing `campaign.json` packs working unchanged. Give each mod its own saves and settings.
- Give authors one example and a checker that explains missing files or incompatible versions before launch. For multiplayer, compare the selected content on both PCs.

## When a ShieldBattery fork earns its upkeep

First write down one specific behavior the launcher and map format cannot provide. Demonstrate the limitation with a small test scenario. If it requires lasting changes in [ShieldBattery’s game code](https://github.com/ShieldBattery/ShieldBattery#project-structure), make a separate fork and keep the launcher here.

1. Start from the exact revision in the build script. Bring over the two existing patches as separate commits and preserve upstream notices.
2. Reproduce current co-op behavior before adding a new feature. Pin the framework build to the tested fork commit and retain the previous revision for rollback.
3. Limit changes to the game integration the example needs. Keep the website, accounts and matchmaking outside the project.
4. Test upstream updates against the solo example and a two-player campaign before changing the pinned revision.

Success means an author can add another scenario through its files without rebuilding the launcher, and existing co-op players can still finish and resume a campaign.

# Scenario mods and the Rust launcher

> Historical starting point for this branch. See [current architecture](MODDING-PLAN.md), [the mod guide](../custom/MODS.md) and [Windows checks](../windows/README.md) for the implemented behavior.

Continue work on `feature/scenario-mods` and open a ready-for-review pull request against `main`. The first playable milestone is a solo scenario alongside the existing two-player campaigns. Use the Rust backend for the new launch path and keep the existing game-start bridge until a replacement has passed a live test.

## Where work stopped

At branch creation, [the base commit](https://github.com/daltschu22/StarCraftModdingFramework/commit/89963e620176aaacd4238ea44bf5f932318e0074) already contained the five Rust milestones in [native/](../native/). [PR #2](https://github.com/daltschu22/StarCraftModdingFramework/pull/2) is a review copy against a separate historical base. Build on the code already in this branch. Merging that review branch would duplicate work.

The [original plan](MODDING-PLAN.md) proposed waiting for the smaller launcher. The current direction is to connect the Rust backend while adding the first scenario mode. The Windows UI still uses [the Node launcher](../runtime/launcher.mjs). [v0.1.4](https://github.com/daltschu22/StarCraftModdingFramework/releases/tag/v0.1.4) shipped persistent game logs. Preserve them for both modes.

This commit contains documentation only. On the original development PC, two uncommitted prototypes may be available under the ignored `local/mod-pr/custom/` directory. `scenario.mjs` adds an optional solo inspection flag. `mod.mjs` tries manifest checks, asset hashing and a temporary asset snapshot. Both passed Node syntax checks only. Compare them individually with the branch before reusing anything. The remaining scratch files may be stale. No integrated build or live playtest has verified these prototypes.

## First playable change

A player opens a local folder or ZIP, sees the scenario and clicks **Play solo**. The launcher verifies the installed game, stages a disposable map copy, starts a one-human Use Map Settings game and returns to setup when it ends. The player can switch back to co-op and resume the same checkpoint.

1. Extend [scenario inspection](../native/src/scenario.rs) and [game setup](../native/src/maps.rs) to support exactly one human in solo mode. Retain the two-human checks for co-op. Test a human outside P1, a computer opponent, an invalid race and a missing start location.
2. Connect the desktop to Rust for validation and setup of the staged map. Recheck the staged bytes before starting the game. Keep the interface small enough to test independently of StarCraft. Record any remaining Node dependencies in the PR.
3. Use the [pinned ShieldBattery solo path](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_state.rs). For a single participant, omit `netcodeV2Setup` and handle native transport. [The current game bridge](../runtime/game.mjs) expects relay status, two slots and matching simulation reports. Keep those checks on the co-op path. Solo needs no room, relay, second vote or campaign save.
4. Handle cancellation, startup failure and clean exit. Remove disposable game data while retaining private game logs. Keep solo settings separate from co-op progress.

## Proposed data format

This example describes the intended authoring interface. The current launcher does not read it yet. Place a one-human map named `Signal.scx` next to `mod.json`.

```json
{
  "format": 1,
  "id": "signal",
  "version": "1.0.0",
  "title": "Signal",
  "gameBuild": 13515,
  "mode": "solo",
  "players": 1,
  "entry": "Signal.scx"
}
```

For co-op, use `"mode": "coop"`, two players and a relative map path or `campaign.json`. Preserve the identity of existing format 1 campaigns that have no mod manifest. Have the [authoring kit](../custom/AGENTS.md) and player agree on the mode, build, map contents and pack identity. Explain incompatible builds or missing files before launch.

## Asset support and boundaries

A campaign with custom art, sound and gameplay currently needs its own modified game client. The goal is to distribute supported changes as data. Keep executable code out of packs and avoid campaign-title checks. A private client’s compiled rules cannot be inferred from its assets.

- Extend the [ZIP reader](../custom/ReadScenario.cs) and [pack loader](../custom/pack.mjs) together. Bound file count, expanded bytes and individual sizes. Reject traversal, links, duplicate Windows paths and undeclared files. Include normalized asset paths, bytes and gameplay options in the multiplayer and save identities.
- Check the [upstream file hook](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/bw_scr/file_hook.rs) before designing a new engine interface. The shipping client has no general asset loader. Reject unsupported overrides before play. Verify actual asset use in-game and isolation on the next ordinary launch.
- Update [player packaging](../windows/package.mjs), [kit packaging](../windows/build-custom.ps1), [distribution checks](../windows/prepare-downloads.ps1), launcher compatibility inputs and notices when adding runtime files.

## Verification before opening the PR

Follow [the project handoff](../HANDOFF.md), [Windows build guide](../windows/README.md) and [audit](../AUDIT.md). Start with these checks from a clean feature worktree using Node 24 and the locked Rust dependencies.

```powershell
cargo test --locked --manifest-path native/Cargo.toml
.\windows\build-custom.ps1 -Base $ExtractedPlayer
.\windows\check-custom.ps1 -Install $StarCraftFolder
git diff --check
```

Set `$ExtractedPlayer` to a verified, extracted Windows player and `$StarCraftFolder` to the local installation. The preview exercises use synthetic game results. Add coverage for folder and ZIP equivalence, asset mismatch, a changed staged map and a solo launch that never creates a room or save. Run a live solo scenario and a separate two-PC co-op retry, win, disconnect and resume. Report which checks ran, which relied on fixtures and which remain outstanding. Keep personal logs, maps, installations, invitations and third-party assets out of the PR.

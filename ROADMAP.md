# StarCraft Mod Framework roadmap

**Goal** An author can build a campaign with custom art, units, dialogue and controls, then share one pack that runs in the standard launcher. A player can start alone or invite a friend and pick up where they left off.

This plan started from [v0.4.1](https://github.com/daltschu22/StarCraftModFramework/releases/tag/v0.4.1). The headings below identify work in the original plan. Published patch numbers have moved on independently. See the [release history](https://github.com/daltschu22/StarCraftModFramework/releases) for the contents of each download.

| Priority | Milestone | What changes for people using the framework |
| --- | --- | --- |
| In review | [v0.4.2 · Reliability](#v042-reliability) | Busy battles, interrupted rooms and mission endings behave predictably. |
| Now | [v0.5.0 · Mod development](#v050-mod-development) | Authors can edit a script, replay an encounter and share a verified pack without rebuilding unchanged artwork. |
| Deferred | [v0.6.0 · Campaigns](#v060-campaigns) | Solo players can save across missions. Authors can build branching campaigns and carry progress across compatible updates. |

## v0.4.2 Reliability

**First test** Run the same battle with a HUD-only script and a script that reacts to weapon hits. Both should survive ordinary combat. A busy frame should never silently change what a script sees.

### Fix issues confirmed in the code

See the [development checks](AUDIT.md#reliability-checks-in-development) for the first implementation pass and its test coverage.

| Work | Acceptance check |
| --- | --- |
| [Weapon impacts](custom/scripting/src/events.rs) | Exercise 512 and 513 impacts in a single tick. A HUD-only script continues. Reading an overflowing list fails on both clients unless the script explicitly checks `game.hits_dropped()` first on that tick. |
| [Result confirmation](runtime/Window.cs) | Cancel or close during **Comparing results**. Staying lets the result settle once. Leaving before agreement preserves the previous checkpoint. |
| [Game settings](runtime/game.mjs) | Muting audio leaves the frame-rate limit unchanged. |
| [Room errors](native/src/network.rs) and [relay health](relay/src/main.rs) | Preserve the cause of a timeout, bound stalled writes and detect an unexpected relay exit. Both players can return to setup and retry. |

### Investigate before choosing a fix

- [ ] **Unit lifetime.** Exercise a linked unit disappearing while an attack order or kill credit still refers to it. Verify the engine checks the original unit identity before acting on it.
- [ ] **Audio.** Review buffer ownership while the Windows driver is playing sound. Test overlapping voice cues, cancellation, retry and shutdown with actual audio output.
- [ ] **Saved choices.** Trigger a victory in the same frame as a scripted choice. Verify both players submit the final agreed values. A missing or stale submission must still [hold the mission](windows/values.test.mjs). Never substitute the previous frame’s proposal.
- [ ] **Slow connections.** Test simultaneous traffic during LAN/VPN fallback and an interrupted pack transfer. Distinguish a recoverable delay from a disconnected peer.

### Release checks

1. Add pull request checks for the Rust backend and Lua runtime, Node tests, Windows UI compilation and documentation links. Run them independently of release build caches. Report tests that need a local game installation separately.
2. Verify the [packaged downloads](windows/README.md#check-an-update-without-starting-a-game) against the intended source and binary inventory. Investigate the v0.4.1 Defender detection before recommending an affected download. Keep flagged files [blocked](PLAY.md#if-a-download-is-blocked). Track signing and build provenance separately.
3. Run a [two-player encounter](custom/MODS.md#test-a-two-player-encounter) through download, defeat, retry, victory and host restart. Compare both players’ outcomes and the [saved choices](windows/README.md#test-saved-campaign-choices). Repeat an ordinary co-op mission without scripts.

**Ready when** the confirmed fixes pass, each suspected issue has a documented finding, and the tested release has no unresolved safety or save-integrity blocker. Record which checks used separate PCs.

## v0.5.0 Mod development

**Target workflow** Change one Lua file, rehearse the same encounter, inspect the result, then export a single ZIP when ready to share. See the [measured edit times and two-player results](AUDIT.md#mod-development-checks).

Follow the [edit and replay walkthrough](custom/scripting/QUICKSTART.md#edit-and-replay-a-fight), the [balance rules](custom/MODS.md#rules) and the [staged trigger report](custom/MODS.md#test-a-two-player-encounter). The [relay example](custom/scripting/examples/relay.lua) uses the included client.

1. **Shorten the edit cycle.** Rebuild a disposable development copy from editable sources. Reuse unchanged assets after verifying their contents. Show the failing file, line, frame and peak instruction count. Measure elapsed time and bytes copied before and after a script-only edit.
2. **Expand Lua around real gameplay.** Start with switches, map locations and nearby-unit queries. Add deterministic examples and declare new [capabilities](custom/scripting/README.md#choose-capabilities). Measure large list operations before changing the instruction budget.
3. **Simplify balance changes.** Let authors change a single field, such as a unit’s health, while preserving every unspecified value. Verify that Regular and Easy maps remain distinct after applying rules.
4. **Improve art and map reports.** Identify missing assets by path, distinguish Classic and HD requirements, and show readable trigger names and locations for the map that will actually run.

**Ready when** an author can [port one encounter](custom/AGENTS.md#port-a-custom-client-to-lua) with a weapon reaction, timed recovery, portrait dialogue and a clickable ability. Verify both players see the intended outcome, then repeat after a script edit. The guest receives the final pack through the room and approves scripts locally. No separate DLL is required for the example.

## v0.6.0 Campaigns

**Target workflow** Build a three-mission story, choose a route, close the game and resume on the correct mission after an update.

1. **Solo campaigns.** Allow a one-human campaign to use mission order, difficulty variants, saved choices and local checkpoints. Keep standalone **Play solo** available without creating a campaign save or room.
2. **Flexible routes.** Add a mission hub with explicit return paths and completion rules. Validate missing destinations and unreachable endings. Support mission-specific rules and assets without duplicating the whole project.
3. **Compatible updates.** Keep exact pack matching for multiplayer. Define a separate, explicit save compatibility policy. Preview migrations on a copy, preserve the original checkpoint and explain why an incompatible save cannot load.

**Ready when** a solo campaign and a two-player campaign both pass branching, retry, restart and completion checks. Test an Easy-to-Regular-only transition, a compatible update and a rejected migration. Confirm that solo progress never changes a host’s co-op save.

## What stays consistent

- **Lua is the first choice for scripted gameplay.** Keep ordinary maps and data packs independent of Lua. Retain [native extensions](custom/extensions/README.md) for advanced engine work with independent local approval.
- **Progress requires agreement.** Preserve player identities across slot changes. Only the host advances a co-op checkpoint after both players agree. Keep the six community campaigns working.
- **Compatibility is verified.** Keep game build 13515 as the supported baseline until another build passes the engine checks. Document when a changed Lua client requires authors to rebuild packs.
- **Evidence is specific.** Separate code review, automated tests, two clients on one PC and separate-PC play in the [audit](AUDIT.md). Keep private projects, logs and invitations out of published reports.

## Future ideas

These ideas are outside the planned releases. Neither has a target version or delivery date.

- Internet multiplayer without a VPN.
- Rooms for three to eight players.

The planned multiplayer work focuses on reliable two-player games over an existing LAN or private VPN.

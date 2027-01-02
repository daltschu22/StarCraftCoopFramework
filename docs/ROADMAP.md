# StarCraft Mod Framework roadmap

**Goal** An author can build a campaign with custom art, units, dialogue and controls, then share one pack that runs in the standard launcher. A player can start alone or invite a friend and pick up where they left off.

See the [release history](https://github.com/daltschu22/StarCraftModFramework/releases) for shipped changes and the [gameplay audit](AUDIT.md) for completed checks.

## Playable custom units

**Next milestone** Train a new infantry type from the normal Barracks command card, rally it, select it alongside stock Marines and fight with the squad. Prove this in a private solo scenario before repeating it with a friend.

Keep the open-source framework focused on StarCraft's economy, production and combat. Put reusable definitions in the pack, use synchronized Lua for mission behavior and extend the native client where the game owns the rules. Support existing mod formats when they help an author bring a real project over. Samase plugin compatibility is outside this plan.

### What works today

- [The experimental roster in PR #34](https://github.com/daltschu22/StarCraftModFramework/pull/34) accepts [one to eight infantry definitions](../custom/engine/units/native/README.md) with IDs 261–268. They inherit weapons and art. The separate x64 client creates them on frame 2 of a private solo scenario on build 13515.
- The [recorded C01 Regular run](../evidence/infantry-13515-x86_64.json) demonstrated movement and combat against a depot. The timer stopped the run at frame 960 before a mission result.
- The [Barracks experiment](../custom/engine/units/native/README.md#train-units-at-the-barracks) uses a Lua panel to submit two Marine variants to StarCraft's production queue. Both units and a normal Marine completed in the same queue with correct costs and supply. In the [manual trial](AUDIT.md#barracks-production-in-the-experimental-client), the mixed squad rallied, moved together and destroyed an enemy depot. Only the controlled solo map supports this path.

### Next three changes

1. **Finish the production UI.** Add native card slots, hotkeys and prerequisites to the [production recipe](../custom/engine/units/author/barracks.json). Reject occupied slots and missing requirements. Verify icons, names, health and actions in single and mixed selections.
2. **Exercise the full lifecycle.** Extend the manual rally and queued refund checks to cancellation during training, blocked exits and producer destruction. Each completed order must create exactly one unit. Repeat the checks for accidental ID truncation to stock types 5 and 6 and run with the feature off.
3. **Train 261 and 262 in co-op.** Package the recipe with the map. Require independent client approval and compare pack, generated table and client hashes before launch. Change one player's recipe to verify that a mismatch blocks launch. With matching copies, train, kill and replace both types, then retry the mission. Compare orders, ownership, counts and outcomes at matching frames on a local pair and then on two PCs.

### From one unit to a playable faction

| Order | What the author can build | In-game test |
| --- | --- | --- |
| 1 | **A custom squad on an author’s map.** Support initial placement, trigger creation, Lua queries and orders, ownership changes and death counts. | Place one squad, train another and spawn reinforcements. Transfer a survivor and replace a casualty. Verify the objective counts each death once and an old unit handle cannot command its replacement. |
| 2 | **A distinct combat role.** Give a unit its own name, icon, wireframe, animations, weapon and projectile. | Fight beside the template unit in Classic and HD. Compare range, hit timing, damage and visuals. The template keeps its original attack. |
| 3 | **A tech tree.** Add research, upgrades, production requirements and an ability with a cost and cooldown. | Deny early training, unlock the unit, then upgrade it for one player. Check existing and newly trained troops, button states and the other player's unchanged stats. |
| 4 | **An AI opponent.** Build a faction within an existing race. Give the computer an economy, build order and attack plan using the new types. | Scout the enemy base, interrupt production and watch it recover. Verify that the AI pays for its army and can win or lose through normal objectives. |
| 5 | **A shareable two-mission showcase.** Extend the [visual editor](../custom/map-editor/README.md) as each definition stabilizes. Package the missions, rules and art together. | A second author changes a unit without rebuilding the client. Two players receive the pack, finish a defense, then use the new tech in a counterattack. Verify defeat, retry, host restart and the final result. |

### Release checks for custom units

- [ ] Repeat each milestone solo, with a local pair and on separate PCs before calling it co-op ready. Record the build, pack digest, mission, difficulty, roles, key frames and result in the [audit](AUDIT.md).
- [ ] Run the showcase through the packaged launcher on two PCs. Verify pack transfer, local permissions, both difficulties and recovery after a disconnect. Keep the [experimental client](../custom/engine/README.md) separate from the pack. Check an ordinary mission with all extensions off.
- [ ] Complete a full reference campaign on two PCs. Verify both players' results and the host's saved route after each mission. Track this playthrough separately from the showcase.

### Parallel engine work

- **Shared capacity.** Stress the [larger sprite, image and bullet pools](../custom/engine/pools/README.md) during sustained combat. Measure active objects above the stock limits, reuse after cleanup and missing local effects on both PCs. A new projectile type and more simultaneous projectiles need separate tests.
- **Pathfinding.** Compare the [ground Move experiment](../custom/engine/README.md#movement-behavior) with stock movement on open terrain, chokepoints and changing blockers. Measure stuck units and frame time before extending routing to attack orders or AI.
- **Full battle saves.** [Mission summaries](../custom/scripting/README.md#resume-a-mission-from-a-summary) restart the map. Save during a firefight with an active production queue. Restore units, orders, queues, timers, random state and Lua state. Compare state hashes and the final result with an uninterrupted run.
- **Scripted playback.** Begin recording repeatable fights during production work. Extend [replay archiving](../custom/rehearsal/README.md#preserve-a-native-replay) to reproduce native commands and scripted decisions on the same build and pack. Compare state hashes at fixed frames and report the first divergence.

**Later research** Revisit native race IDs after the faction works within an existing race. Prove race selection, starting workers, supply, UI, AI and victory rules with a distinct race ID before exposing it to authors.

## Reliability follow-up

The [development checks](AUDIT.md#reliability-checks-in-development) cover impact overflow, result confirmation, frame rate settings and room recovery. The [client tests](AUDIT.md#unit-identity-and-audio-buffers) cover linked units and Windows playback.

- [x] **Unit lifetime.** Exercise removal and reuse of a linked unit's slot in the command dispatcher. Check the unit's original identity before dispatching an attack or credited kill.
- [x] **Audio.** Wait for the Windows driver to return each buffer. Exercise overlapping clips, cancellation, retry and shutdown using silent samples on an output device.
- [ ] **Saved choices.** Trigger a victory in the same frame as a scripted choice. Verify both players submit the final agreed values. A missing or stale submission must still [hold the mission](../windows/values.test.mjs). Never substitute the previous frame’s proposal.
- [ ] **Slow connections.** Test simultaneous traffic during LAN/VPN fallback and an interrupted pack transfer. Distinguish a recoverable delay from a disconnected peer.

### Release checks

1. Verify the [packaged downloads](../windows/README.md#check-an-update-without-starting-a-game) against the intended source and binary inventory. Investigate the v0.4.1 Defender detection before recommending an affected download. Keep flagged files [blocked](../PLAY.md#if-a-download-is-blocked). Track signing and build provenance separately.
2. Run a [two-player encounter](../custom/MODS.md#test-a-two-player-encounter) through download, defeat, retry, victory and host restart. Compare both players’ outcomes and the [saved choices](../windows/README.md#test-saved-campaign-choices). Repeat an ordinary co-op mission without scripts.

## Mod development

The [edit and replay walkthrough](../custom/scripting/QUICKSTART.md#edit-and-replay-a-fight) covers asset reuse. See the [measured edit times and two-player results](AUDIT.md#mod-development-checks) for the relay encounter.

- Validate [partial stat changes](../custom/MODS.md#rules) on Regular and Easy maps. Check for missing art in Classic and HD and verify trigger names and locations on the staged map.
- Use the [Lua regression checklist](../custom/scripting/README.md#regression-checklist) when expanding capabilities. Measure large queries before changing the instruction budget.

**Ready when** an author can [port one encounter](../custom/AGENTS.md#port-a-custom-client-to-lua) with a weapon reaction, timed recovery, portrait dialogue and a clickable ability. Verify both players see the intended outcome, then repeat after a script edit. The guest receives the final pack through the room and approves scripts locally. No separate DLL is required for the example.

## Campaigns in the v0.6.0 preview

**Target workflow** Build a three-mission story, choose a route, close the game and resume on the correct mission after an update.

1. **Solo campaigns.** The [launcher](../PLAY.md#mods-and-solo-scenarios) supports one-human stories with checkpoints, alternate difficulties and saved choices. Standalone **Play solo** stays separate.
2. **Flexible routes.** [Playable hubs](../custom/AGENTS.md#playable-hubs) use observed branch triggers, direct returns and required victories. A mission can [override shared rules and assets](../custom/MODS.md#mission-overrides).
3. **Compatible updates.** [Opt-in save copies](../custom/AGENTS.md#compatible-updates) preserve the original checkpoint and keep exact multiplayer pack matching. Mid-mission snapshots stay with their original version.

The [local campaign audit](AUDIT.md#campaign-preview) covers the solo and two-player routes, difficulty fallback, restarting and finishing a story. The save tests also cover retries, a compatible update, rejected migrations and separate solo and co-op databases. Separate-PC play still needs verification.

## Future ideas

These ideas are outside the planned releases. Neither has a target version or delivery date.

- Internet multiplayer without a VPN.
- Rooms for three to eight players.

The planned multiplayer work focuses on reliable two-player games over an existing LAN or private VPN.

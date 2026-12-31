# StarCraft Mod Framework roadmap

**Goal** An author can build a campaign with custom art, units, dialogue and controls, then share one pack that runs in the standard launcher. A player can start alone or invite a friend and pick up where they left off.

See the [release history](https://github.com/daltschu22/StarCraftModFramework/releases) for shipped changes and the [gameplay audit](AUDIT.md) for completed checks.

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

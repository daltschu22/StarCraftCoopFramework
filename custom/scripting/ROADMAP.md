# Lua scripting roadmap

The shared client should let authors ship their own rules, art, interactions and story without maintaining a game DLL per project. The launcher still approves a separate native client by its full hash. See the [API guide](README.md) for what works in the current preview and the [walkthrough](QUICKSTART.md) for creating a pack.

## What each change must preserve

- **Existing projects.** Keep API 1 documents, identities and saves readable. Require named capabilities for behavior changes. Reject an unknown requirement before starting play. A compatibility marker cannot establish trust.
- **Room agreement.** Lua runs once per simulation frame. Both players use the same inputs and staged effects. Camera, audio output, clocks, local selection and display size stay out of mission logic. Validate the entire frame before committing any changes.
- **Performance.** Bound script time, memory, scans, edits, rendering and host callbacks separately. Test spread-out and tightly clustered groups of 100 units. Prefer event-driven reactions and bounded searches. Measure before raising the instruction budget.
- **Recovery.** Preserve the failing frame, source and line where available. Stop both players cleanly on a broken callback. An error, disconnect or disagreement must leave the checkpoint recoverable. Never publish raw logs or private projects.
- **Native extensions.** Keep [reviewed Rust clients](../extensions/README.md), ordinary maps and data-only packs independent of Lua. A pack selects one client. Preserve the original project when porting.

## Milestones and acceptance checks

All eleven areas have an implementation in the preview. The [API guide](README.md#choose-capabilities) lists the available calls and limits. Passing a simulation or local pair only covers that exercise. Recheck each project's own behavior in the game.

- The checker covers bounded scripts, player-specific rendering, unit actions, poses, audio, damage, targeting, card declarations and saved choices.
- Controlled local pairs checked P1/P2, a later P3/P8 pairing, and a solo P3 exercise. A test client simulated a P2 selection and ground click. Both games received the same position at frame 114. Repeat with two people for input feel and cancellation.
- The [campaign checks](../../windows/README.md#test-saved-campaign-choices) cover a fresh guest download, a discarded defeat and a host save reopened on the next map. The older launcher can still play packs without the `save` requirement. Downloads and saved choices need matching new players.
- Check separate PCs, actual audio quality, moving camera alignment, art in both graphics modes, hotkeys and queued actions before claiming a complete port.

### A · Authoring and compatibility

| Area | Scope | Evidence |
| --- | --- | --- |
| 1 · Scripts | Bounded diagnostics, recoverable stale targets, deterministic math, text and list helpers, fixed imports and declared JSON data | A bad call at frame 96 identifies the cause and source line. Sorted results agree in repeated runs. Old scripts retain their behavior. |
| 2 · HUD | Tint, wrapped text, alignment, anchors, player-specific drawing, higher bounded drawing capacity | Display a fading portrait card to one player at 4:3, 16:9 and 21:9. Hidden buttons cannot grant actions. |
| 8 · Mission context | Mission, difficulty, physical human slots and solo mode | One script distinguishes two missions and Easy. Verify a solo P3 and a campaign switching from P1/P2 to P3/P8. |

### B · Units and effects

Start with a disposable encounter. Move an enemy, react to one weapon, show a linked marker, stage a finishing action and check a single credited death. Compare both roles at frame 480 and repeat after retry. Prove lethal-hit protection early, before depending on it for a complete mission.

| Area | Scope | Evidence |
| --- | --- | --- |
| 3 · Map drawing | Project lines, images, text, circles and arcs through the local camera. Clip to the playfield and respect visibility. | A line follows two units during scrolling and zoom on both PCs. |
| 4 · Unit actions | Exact state, map queries, orders, energy, movement, credited death, removal and creation | Redirect a unit to a target. Verify unit identity, death triggers, credit and score. Reserve trigger counters for any operation the current engine cannot provide safely. |
| 5 · Unit appearance | Facing, elevation, sprite lift and validated animation changes | Show a 58-frame pose, restore movement and compare HD with Classic. Animation can affect simulation. |
| 6 · Sound | Validated game cues and declared pack audio, duration, stop and audience control | Play three timed cards with independent voice cues. Exercise skipping, retry and cleanup. |

### C · Combat and control

| Area | Scope | Evidence |
| --- | --- | --- |
| 7 · Damage | Predeclared type and weapon rules, raw impact data and survival floors | Test a lethal hit against a 20 HP floor, 12% damage, shield spill, overkill and simultaneous attackers. Document uncovered paths. |
| 9 · Targeting | Synchronized point actions, cancellation, bounds, owner and age checks | Both PCs accept P2's point on the same frame. Reject stale and unauthorized input. Expose selection only after verifying agreement. |
| 10 · Command cards | Validate per-type allowlists and avoid version-specific memory guesses | Both players see the same available commands. Test hotkeys and queued commands separately from presentation. |

### D · Campaign state

**11 · Saved values.** Require a compatible launcher. Keep a fixed start-of-mission snapshot. Compare bounded, canonical proposals from both clients. Commit agreed values with host progression in the same transaction. Confirm the state digest with the guest before the next launch. Never promote values on defeat, retry, interrupted setup, disconnect or inconsistent reports. Test old databases, resumed rooms and the JavaScript and Rust stores. Solo play continues to skip campaign saves.

## Verification and rollout

Check [kit packaging](../../windows/README.md#build-the-script-kit), [solo](../../windows/check-script-solo.ps1), [HUD and actions](../../windows/check-script-hud.ps1) and [unit encounters](../../windows/check-script-units.ps1). Rehearse new fixtures without a game, compare the extracted kit with the source helper, then use isolated local profiles. Check a plain map and an existing native pack after scripted play. Report two-PC play and live display checks separately. Keep the draft open until the remaining limits and test gaps are explicit.

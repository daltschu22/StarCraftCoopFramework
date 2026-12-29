# Native campaign co-op in StarCraft 1

## Rehearse a campaign with checkpoints

Build the Rust planner once. Use Python 3.9 or later and the v1.2.3.35 archive. The default pack location is `Downloads\CoopCampaign_v1.2.3.35.zip` under your home directory. To override it, pass `--pack PATH` before the command. Run from the repository root in PowerShell.

```powershell
. .\windows\env.ps1
cargo build --offline --locked --manifest-path route\Cargo.toml
python route\session.py new terran T02 1001 1002
python route\session.py report terran 1 T02 1002 win
python route\session.py show terran
python route\session.py report terran 1 T02 1001 win
python route\session.py show terran
```

The first win leaves the run waiting. The second moves 1001 from P1 to P2 and 1002 from P2 to P3. The displayed UMS player IDs are zero-based. Each report takes the run name, attempt number, current mission, player ID and trace. Reports can arrive in either order, across separate invocations. Two losses retry the same map under a fresh attempt number. An episode ending closes the run.

```powershell
python route\session.py new zerg BZ03 1001 1002
python route\session.py report zerg 1 BZ03 1001 'win,9:170'
python route\session.py report zerg 1 BZ03 1002 'win,9:175'
python route\session.py retry zerg 1 BZ03
python route\session.py report zerg 2 BZ03 1001 'win,9:175'
python route\session.py report zerg 2 BZ03 1002 'win,9:175'
```

Disagreement holds BZ03. A manual retry starts a fresh attempt on BZ03. The two matching reports then choose BZ04h (P4 owns one center, P8 owns two). Retry also lets you abandon an attempt if only one player reported. A repeated identical report is a no-op. Replacing a recorded report or submitting a new one for a closed attempt fails.

The local coordinator keeps SQLite state and verified copies of selected maps under `local/sessions/`. Use `--store DIRECTORY` before each command for an isolated run collection. Each run name must be unique within a collection. The coordinator checks the current map bytes, calls the Rust planner with both role IDs and the measured digest, then verifies the destination before committing. On a missing or invalid destination, restore the expected map or archive and resubmit the last report. The previous checkpoint survives.

This is a **single-machine rehearsal**. Both reports use the local map and manually supplied outcomes and action IDs. No player is authenticated and no match launches. A live coordinator still needs separately measured peer digests, authenticated reports, committed game events and match setup.

## Design notes

The notes below describe the planned integration. Version 0.2 reads the generated bridge.tsv to preview candidate interludes and the P4/P8 split. See the package README and report.html for the build 13515 findings and verification limits.

**Recommendation** — Add a campaign session to a modified PC client. Keep the two-player mission scripts and the normal multiplayer simulation. Start with a native Continue button in the victory dialog. Prove that two machines can agree on the destination and keep their roles before investing in a main menu or save system.

The working part of the accompanying source package is a small Rust library for mission selection, compiled and exercised offline. It has no game hooks, server or launcher. It does not modify StarCraft. The proposed integration targets StarCraft 1 Remastered on Windows in a controlled private session. The classic 1.16.1 executable would require a different engine adapter.

## What the files tell us

The catalog covers all 78 maps in the supplied v1.2.3.35 archive. There are 20 distinct pairs of human player slots. Keep a persistent ordered pair of player identities for the run. Map those identities to new slots for each mission. Never use a slot number or connection order as a permanent player ID.

| Transition | Decision already in the map | Native action |
|---|---|---|
| Brood War Zerg 3 → 4 | 21 possible outcomes determined by who owns each infested Command Center | Remember the selected variant and preserve the P4 and P8 roles. Do not silently mirror them. |
| Brood War Terran 4 → 5 | Physics labs or nuclear silos | Select 5a or 5b and move the roles from P7/P8 to P4/P7. Both outcomes have the same final victory record. |
| Brood War Zerg 9 → bonus or finale | The timer controls a bonus switch | Respect the late branch decision. Ignore the default next scenario at mission start and restart actions on defeat. |
| Terran 2 → 3 | Linear completion | Move the two roles from P1/P2 to P2/P3. Reserve P1 for the scenario. |

**Timing matters.** The Zerg 3 victory scripts display the chosen file, set the objectives and wait for 2,000 ms before Victory. Terran 4 waits 3,000 ms after the branch message before setting the common win switch. Capture the branch when it executes. Sampling unit counts after the result can give a different answer. Reading every action in the file at startup would produce every possible outcome.

The library recognizes numeric action types and map-local string IDs, scoped by the verified map. It never parses chat or translates screen text. In Zerg 3 the display action with string ID 175 signals one center for P4 and two for P8. ID 170 signals the opposite. Both paths are already playable in the supplied maps.

## First client experiment

Use a private development build based on [ShieldBattery, revision a8fc361](https://github.com/ShieldBattery/ShieldBattery/tree/a8fc361d18ae3c10fad631b82c830fbba11fc7b6). The project uses the real StarCraft client. This is a source-level feasibility assessment. No Windows session was available to observe live behavior. Keep the modified client out of public matches.

1. **Start with Brood War Zerg 3 on two PCs.** Have both players choose their roles once. Verify both have the exact map bytes in the catalog. Start a private Use Map Settings game. Preserve all AI slots, player types and forces. First check that the mission briefing, transmissions, human slot assignments and victory conditions work on this path. The [initialization code](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_thread.rs#L641-L653) initially sets Brood War mode. Verify original rules separately before promising parity for the original 30 missions.
2. **Observe a branch with no change to play.** There is an existing [trigger step integration](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/bw_scr/patching.rs#L1019-L1024). A step callback alone does not identify the action that ran. The [pinned analysis dependency](https://github.com/tec27/samase_scarf/blob/30120b9db7eba99b7d8d6c4efee6e74aa995db5f/src/analysis.rs#L2101-L2107) exposes a trigger action table locator. The proposed adapter needs to establish whether it can observe actual dispatch before presentation and preserve the original action unchanged. Record the committed frame, acting slot, action type and string ID. Confirm that suppressing text or using two different views does not change the event on either PC. Start in deterministic lockstep. Never feed speculative frames to the prototype.
3. **Handle the special case of action 41.** [Blizzard documents that Set Next Scenario cannot synchronize multiplayer games](https://classic.battle.net/scc/faq/other.shtml). It is unproven that the dispatcher even receives action 41 in multiplayer. For Zerg 9, first check for 41/69 or 41/71. If filtered, identify execution of the common Set Switch action (raw switch index 7) in each branch by matching the containing record against CHK triggers 22 and 23. An alternative is to emit explicit branch markers in private derived copies of only those maps. Do not infer the bonus from silence. Never assume the per-player runtime list index equals the source record number.
4. **Commit one result.** [The result dialog reports a result before closing the game loop](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/bw_scr/dialog_hook.rs#L509-L524). Freeze the already recorded branch at confirmed victory, before any local post-game activity. The [ordinary result message](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_state/reporting.rs#L13-L28) does not carry campaign decisions. Send a separate campaign report over a private control channel tied to the run. Compare both clients, then atomically save the next mission before enabling Continue. A run is allowed to resume even if one player closes the game at this point.
5. **Make the next mission feel native.** Show the partner’s readiness and Continue or Retry beside [End Mission](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/bw_scr/draw_overlay.rs#L1508-L1516). After both are ready, automatically prepare a fresh private match and apply [the destination’s UMS slots](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_state.rs#L1748-L1760). In the first experiment allow a fresh game process between missions. This still requires implementing a private match coordinator. The end goal is an uninterrupted in-client transition.

## The expensive part

A single uninterrupted game process needs a real lifecycle change. The inspected client stores [match setup and player mappings in one-time cells](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_thread.rs#L45-L64), [warns on a second setup](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_thread.rs#L258-L262), and [shuts down the match transport before reporting that the game finished](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/game_state.rs#L873-L899). Simply calling the game loop again risks retaining old slots, results and network state.

For a same-process prototype, give each match its own lifetime. Keep party and checkpoint state outside it. Drain old network messages, release mission data and dialogs, clear player mappings, result flags, AI, triggers and replay state, then initialize the new session. Compare the new mission against a cold start on both PCs. The replay-seek loop does not prove arbitrary map switching works. If the engine cannot reset safely, retain fresh matches and keep both players in the campaign UI between launches.

**Decision gate.** Prove these transitions twice in a row with no lobby interaction, including a retry and a close between missions. Verify both clients agree on map digest, slot assignment and opening state. If either misses a branch, fix observation first. Leave mid-mission save restoration, drop-in play, camera policy, difficulty tuning and one-faction shared control for later work. All require separate in-game verification.

## Data flow for integration

- **Run** holds pack identity, episode, ordered persistent player IDs, next map, last committed attempt and decision history. New matches and retries get new attempt IDs. Match IDs and session credentials belong to their own transport.
- **Observe** by creating an Attempt with the local file’s measured SHA-256 and passing committed executed action IDs. Use executed_chk_action only for a verified [32-byte CHK action](https://docs.scmjs.dev/triggers/the-trigger-record/). Live layouts and string remapping need verification.
- **Agree** on the run, attempt, map digest, role order, result and branch using authenticated peer identities. Repeated identical markers are harmless. An unresolved win, conflicting markers or a disconnect must keep the last checkpoint. Both losses allow a retry. Host commit must be idempotent per attempt. After commit, verify both target files and role assignments before starting.
- **Catalog policy** uses ascending occupied human slots for initial roles, numeric order for linear missions, bonus back to Zerg 10, and an episode stop after each finale. The game should show who controls each race before launch and permit an agreed swap where appropriate. The two asymmetric race maps especially need playtesting.

## Run the offline prototype

Use Rust with Cargo. No third-party crates, installation of the game or network access are required to run the examples. The optional verifier uses Python 3.9 or later and reads the ZIP without extracting it.

```sh
python3 verify_pack.py /path/to/CoopCampaign_v1.2.3.35.zip
cargo run --offline -- BZ03 win,9:175 win,9:175
cargo run --offline -- BZ03 win,9:170 win,9:175
cargo run --offline -- BT04 win,9:61 win,9:61
cargo run --offline -- BZ09 win,41:83,41:69 win,41:69
cargo run --offline -- T02 win win
```

The two traces represent simulated clients. A trace begins with win, loss, drop or unknown, then contains zero or more comma-separated action-type and string-ID pairs. The examples produce H, hold, Terran 5a, bonus and Terran 3 respectively. The CLI simulates roster IDs and matching local file hashes. The library has no disk persistence, game access, IPC, menu rendering or networking.

**Verification.** All 78 map-file SHA-256 hashes matched the supplied ZIP. The 25 branch identifiers were extracted from each source scenario’s TRIG section and checked for uniqueness inside that map. All 21 Zerg outcomes matched the variant guide and placed unit ownership. The offline walkthrough used those action fields as synthetic inputs and produced 94 next-map decisions and six episode stops. This measures catalog consistency. Live dispatch and player experience remain unverified.

- `maps.tsv` contains relative filenames, scenario and full-file digests, human slots, races and progression.
- `events.tsv` lists branch markers with one-based source trigger records and action positions. String IDs are local to the exact map revision.
- `decisions.tsv` records the offline walkthrough. Expected destinations come from the same manifest. Scripted decision inputs do not establish that the game fired those events.
- `src/lib.rs` contains the portable Rust decision code. `src/main.rs` is the trace player. No game assets or executable patches are bundled.

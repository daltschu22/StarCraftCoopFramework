# Campaign route planner

The [Rust library](src/lib.rs) compares two reports for the same mission and attempt. It can advance, retry, hold the checkpoint or end the episode. The [desktop backend](../native/src/store.rs) saves agreed results on the host. See the [gameplay audit](../docs/AUDIT.md) for two-client checks.

## Try a decision without game files

Run these examples from the repository root in PowerShell. The [command-line tool](src/main.rs) supplies two simulated player IDs and matching map hashes. It leaves saves untouched.

~~~powershell
cargo run --offline --locked --manifest-path route/Cargo.toml -- T02 win win
cargo run --offline --locked --manifest-path route/Cargo.toml -- T02 loss loss
cargo run --offline --locked --manifest-path route/Cargo.toml -- T02 win loss
cargo run --offline --locked --manifest-path route/Cargo.toml -- BZ03 win,9:175 win,9:175
cargo run --offline --locked --manifest-path route/Cargo.toml -- BZ03 win,9:170 win,9:175
cargo run --offline --locked --manifest-path route/Cargo.toml -- BT04 win,9:61 win,9:61
cargo run --offline --locked --manifest-path route/Cargo.toml -- BZ09 win,41:83,41:69 win,41:69
~~~

Expect T03, retry, hold, BZ04h, hold, BT05a and BZbonus in order. Each trace starts with `win`, `loss`, `drop` or `unknown`. Append comma-separated action and string ID pairs or one-based trigger records. For BZ03, `win,9:175` and `win,record:25` identify the same branch in [events.tsv](events.tsv).

## Rehearse a campaign with checkpoints

Use Python 3.9 or later and the v1.2.3.35 archive. The [local rehearsal](session.py) uses manually supplied reports and its own SQLite store. It starts no game. The default pack location is `local\CoopCampaign_v1.2.3.35.zip` under the repository root. To override it, pass `--pack PATH` before the command. Run from the repository root in PowerShell.

```powershell
. .\windows\env.ps1
cargo build --offline --locked --manifest-path route\Cargo.toml
python route\verify_pack.py local\CoopCampaign_v1.2.3.35.zip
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

## Mission slots and branches

The [catalog](maps.tsv) covers all 78 maps in the v1.2.3.35 archive. There are 20 distinct pairs of human player slots. Keep a persistent ordered pair of player identities for the run. Map those identities to new slots for each mission. Never use a slot number or connection order as a permanent player ID.

| Transition | Decision already in the map | Planner decision |
|---|---|---|
| Brood War Zerg 3 → 4 | 21 possible outcomes determined by who owns each infested Command Center | Remember the selected variant and preserve the P4 and P8 roles. Do not silently mirror them. |
| Brood War Terran 4 → 5 | Physics labs or nuclear silos | Select 5a or 5b and move the roles from P7/P8 to P4/P7. Both outcomes have the same final victory record. |
| Brood War Zerg 9 → bonus or finale | The timer controls a bonus switch | Respect the late branch decision. Ignore the default next scenario at mission start and restart actions on defeat. |
| Terran 2 → 3 | Linear completion | Move the two roles from P1/P2 to P2/P3. Reserve P1 for the scenario. |

**Timing matters.** The Zerg 3 victory scripts display the chosen file, set the objectives and wait for 2,000 ms before Victory. Terran 4 waits 3,000 ms after the branch message before setting the common win switch. Capture the branch when it executes. Sampling unit counts after the result can give a different answer. Reading every action in the file at startup would produce every possible outcome.

The library recognizes numeric action types and map-local string IDs, scoped by the verified map. It never parses chat or translates screen text. In Zerg 3 the display action with string ID 175 signals one center for P4 and two for P8. ID 170 signals the opposite. Both paths are already playable in the supplied maps.

[bridge.tsv](bridge.tsv) ties map IDs to candidate indices and interludes from the [offline probe](../investigation/probe/README.md). The launcher selects maps by verified pack identity and mission ID. The [original design and simulated walkthrough](../investigation/README.md) explain the early experiments.

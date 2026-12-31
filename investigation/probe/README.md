# Historical notes on build 13515

This page records the original offline experiment. The later [Windows startup check](../../windows/README.md) resolved all 32 queries with both the [32-bit](../../evidence/loaded-13515-x86.tsv) and [64-bit](../../evidence/loaded-13515-x86_64.tsv) clients loaded. See the [gameplay audit](../../docs/AUDIT.md) for current results. Run the historical commands below from the repository root.

The [offline probe](src/main.rs) reads executables from disk. The [comparison script](link_campaign.py) checks the results against the campaign catalog. The [current planner](../../route/README.md) uses the checked-in table and runs independently of the probe.

## What worked

The two supplied Battle.net executables report 1.23.10.13515. I compared all 79 entries in the separate x86 ZIP with the copies in the larger archive. They matched. I read the PE version resources and ran the same 32 queries through [ShieldBattery's pinned analyzer](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/scr-analysis/Cargo.toml) on each file. Both returned the campaign table. The other 31 queries were unresolved on disk. See the [analyzer limitation](https://github.com/tec27/samase_scarf/blob/30120b9db7eba99b7d8d6c4efee6e74aa995db5f/Readme.md) and [ShieldBattery's loaded-image initialization](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/game/src/bw_scr/init.rs#L38-L82).

The two normalized tables matched across all 79 nonterminal records. The [table locator](https://github.com/tec27/samase_scarf/blob/30120b9db7eba99b7d8d6c4efee6e74aa995db5f/src/campaign.rs) identifies the root. The row layout and mission labels are a working interpretation. The second field in the 64 rows with a zero third field covers 1 through 64. I treated the other 15 rows as potential interludes. I assumed the first Terran row is training, expansion Terran indices 44–45 are the two versions of mission 5, Zerg indices 52–57 are the six versions of mission 4 and 63 is the bonus. I did not infer an internal order within either variant group. Actual asset paths and video playback require confirmation with the full installation. The mission filenames in the pack remain authoritative for co-op.

## Reproduce the table comparison

Use only the two executables matching the SHA-256 values in evidence/identity.json. The probe takes a path to each locally extracted file. Initial compilation needs the pinned public dependencies and a Rust 2024 toolchain. I used Rust 1.93.1 on x86-64 Linux. The following uses a POSIX shell.

~~~sh
cargo build --locked --manifest-path investigation/probe/Cargo.toml
investigation/probe/target/debug/scprobe x86 x86/StarCraft.exe >x86.tsv 2>x86.hits
investigation/probe/target/debug/scprobe x86_64 x86_64/StarCraft.exe >x86_64.tsv 2>x86_64.hits
python3 investigation/probe/link_campaign.py x86.tsv x86_64.tsv >candidate.tsv
diff -u route/bridge.tsv candidate.tsv
~~~

The script rejects a changed table fingerprint. The route library consumes the provided bridge.tsv at compile time. It uses the exact co-op scenario and player slots for routing. It never uses guessed native indices to launch a mission.

## Probe a private Windows build

The [two-file patch](../../windows/patches/coop-locators.patch) adds opt-in reporting at the end of ShieldBattery's existing analysis step. The change only queries whether the library found each item. It does not call the candidate functions, install new game hooks or write either game file. The report contains only build number, architecture, query name and a Boolean. It has no separate network transport. The normal application logging policy still applies.

1. Use a separate development checkout at [a8fc361](https://github.com/ShieldBattery/ShieldBattery/tree/a8fc361d18ae3c10fad631b82c830fbba11fc7b6). From its root run `git apply --check path/to/coop-locators.patch`, then `git apply path/to/coop-locators.patch`.
2. Follow the project's build instructions for the game component. Set `$env:SB_COOP_PROBE = '1'` in PowerShell before starting the development client so the game inherits it. Use the complete Battle.net installation locally. Run a private development session. Keep the stock installation intact.
3. Look for `SC1_COOP_LOCATOR` in the game log. Expect 32 records once the ordinary initialization checks succeed. If there are zero lines check the environment, build, logging and earlier startup failures. A false result is an unresolved query. Even a true result needs validation in play.
4. First check the mission dialogs, trigger actions, active player, both player mappings and map initialization. Verify both simulated players can finish Terran 2 and retain their roles on the way to Terran 3. Then verify opposite ownership splits on Zerg 3. A session should stop on disagreement. Use a separate co-op checkpoint, keeping the solo campaign profile untouched.
5. To turn off reporting remove the environment variable and restart. The source change can be removed with `git apply -R path/to/coop-locators.patch` on the same checkout.

## Verification and limits

- REA archive and PE resource identifiers, executable hashes and resource offsets are in evidence/identity.json. Version fields were decoded locally. The table, probe and route results come from separate local Rust and Python work.
- The source patch passed forward and reverse application checks against the two pinned files. The actual patched scr-analysis crate compiled on Linux. A standalone caller with console output exercised the same reporting block on the supplied x64 disk image, producing 32 lines when enabled and zero when disabled. This does not verify Windows startup, whether the environment is inherited, or the complete game client build.
- Both disk probes agreed on all 32 results. The normalized campaign lists matched. The original pack verifier matched all 78 hashes. The rebuilt planner reproduced the existing 100 simulated outcomes, with 94 advances and six episode ends. Existing catalog expectations and the simulated signals share the same source. The walkthrough demonstrates consistency only.
- This experiment did not test Windows multiplayer, saves, interludes or shared control of solo maps. See the [first design](../campaign/SC1-native-first-pass.html) for the proposal and the [current audit](../../docs/AUDIT.md) for subsequent tests.

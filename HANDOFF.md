# StarCraft Modding Framework developer handoff

Start with the [player guide](PLAY.md) to run a packaged build. For changes to the launcher or mission logic, use the [Windows guide](windows/README.md) and [gameplay audit](AUDIT.md).

## How the game runs

- The [Rust desktop backend](native/src/main.rs) owns install and staged map checks, player setup, SQLite and result verification. Its [room process](native/src/channel.rs) checks the connection before briefing and launch. [The desktop worker](runtime/launcher.mjs) coordinates the Windows interface, reviews custom packs and still needs Node and the pinned ShieldBattery add-on to start StarCraft. [The game bridge](runtime/game.mjs) cross-checks co-op outcomes before the host commits.
- [Scenario mods](custom/MODS.md) wrap an ordinary map or a custom co-op campaign. The kit and player use the same [project loader](custom/pack.mjs). [Rule changes](custom/rules.mjs) apply to disposable copies. The [game patch](coop-session.patch) verifies an indexed asset snapshot for one game process. A one-human scenario uses native sessionless transport, without a room or save. See [implementation notes](docs/MODDING-PLAN.md).
- The [Windows application](runtime/) hosts a private two-player room. Each computer verifies its own game installation, map archive and player build. A fresh StarCraft process loads each mission. The host and guest can stay in the room across changes of slot, retries and mission transitions.
- The [Rust relay](relay/) carries the game connection. Each side reports the observed result and simulation history. The host stores the mission checkpoint in SQLite. The older Python coordinator is a separate [offline rehearsal](route/README.md).
- **Custom maps** work independently of the community pack. [The pack reader](custom/pack.mjs) checks the campaign and builds its identity. [The custom planner](custom/player.mjs) verifies both reports, including any branch trigger, before advancing. Each campaign identity has its own save database. The [optional kit](custom/AGENTS.md) lets authors inspect, adapt and package maps.
- **Reference campaigns** use the [Rust planner](route/) and the community pack's scripts. The launcher stages temporary compatibility copies for P07, P10, BP02, BT06, BT08 and BZ02. Five maps use extra story camera cues by default. If either player disables them in **Game settings**, both use the pack's camera moves. See the [solo comparison](SINGLE-PLAYER.md) and [balance review](BALANCE.md) before changing an objective.
- The host can choose Regular or Easy before opening a room and at each briefing if the mission has an Easy variant. A change clears both ready votes. The checkpoint and attempt history remember the last difficulty actually played.
- Use a private game only. Keep all working copies, personal profiles, game assets, archives, full logs and invitations outside Git. The [earlier offline research](docs/BUILD-13515.md) is preserved for reference.

## Verification priorities

1. Check the [game fingerprints](evidence/identity.json) before testing another build. Both [x86](evidence/loaded-13515-x86.tsv) and [x64](evidence/loaded-13515-x86_64.tsv) startup probes resolved 32 queries on build 13515. Only the 64-bit player package is distributed by the build scripts.
2. Exercise both sides of any affected objective. Include a delayed second player, the wrong order, or an interrupted sequence when relevant. Confirm the original mission trigger, its visible consequences and both players' results.
3. Preserve the T02 retry and transition to T03, all BZ03 ownership splits, both BT04 target choices and the BZ09 bonus threshold. A disagreement must leave the current checkpoint available.
4. Run the release checks against independent player copies. Loopback exercises do not establish connectivity on two separate computers. Record the difference between controlled mission progress and a human playthrough.

## Reproduce from a fresh checkout

Use a normal local Windows checkout. Verify the installed game version and compare SHA-256 values against [identity.json](evidence/identity.json). If the build changed, record the difference and recheck compatibility before relying on the earlier table. Inspect Git, Rust/Cargo, Visual Studio C++ tools and the prerequisites in the pinned ShieldBattery documentation. The following PowerShell is for a fresh sibling directory, from this repo's root.

~~~powershell
$pin = 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6'
$patches = (Resolve-Path .\coop-locators.patch, .\coop-session.patch).Path
git clone --filter=blob:none --no-checkout https://github.com/ShieldBattery/ShieldBattery.git ..\ShieldBattery-coop-dev
git -C ..\ShieldBattery-coop-dev checkout --detach $pin
git -C ..\ShieldBattery-coop-dev apply --check @patches
if ($LASTEXITCODE) { throw 'Patch check failed' }
git -C ..\ShieldBattery-coop-dev apply @patches
~~~

Follow [windows/README.md](windows/README.md) and the [pinned upstream instructions](https://github.com/ShieldBattery/ShieldBattery/tree/a8fc361d18ae3c10fad631b82c830fbba11fc7b6) to build the Windows client. Use the private runner for live checks. Do not use this development build with Battle.net.

After an installation update, rerun the startup and behavior checks against the new build. Save only the build, architecture, query names and booleans from the probe. Full logs can contain unrelated personal data. Keep solo saves separate and avoid public matches.

## Local inputs

Verify the exact campaign with `python route/verify_pack.py PATH_TO_ZIP`. Keep the original download outside Git.

| Archive | SHA-256 |
| --- | --- |
| CoopCampaign_v1.2.3.35.zip | `977e0364b308d15e4b213a360f4a59dadd8552799a814d85f75e9d4a921e2953` |
| CoopCampaign_v1.2.2.zip, earlier comparison only | `3ffdd99abf22c6048239173deaf3c1d9ca4eba134762686d59b306234b3ce294` |

# Building and testing on Windows

[Players](../PLAY.md) and [mod authors](../custom/AGENTS.md#share-an-existing-mod-folder) can use the packaged downloads directly. Both include Node.js. The build and test commands below run from the repository root in PowerShell.

- [Build the launcher and release packages](#build-player-downloads)
- [Verify the downloads](#check-an-update-without-starting-a-game)
- [Test solo, a mod folder or a co-op campaign](#scenario-mod-checks)
- [Review the Windows, Rust and Node.js components](../docs/ARCHITECTURE.md#how-the-game-runs)

The [release build](#build-player-downloads) is the normal path for players and authors. It includes the script client in both launcher formats and the checker and examples in the Map Kit. The smaller development builds below let contributors change individual components without compiling the entire project.

## Build the map kit and player preview

For map authoring on a fresh 64-bit Windows checkout, run `.\windows\build-custom.ps1 -KitOnly`. This downloads the pinned map reader, StormLib, portable Node and license sources. The JSON result gives the extracted kit folder and ZIP path. The [conversion playbook](../custom/MAP-READINESS.md) covers map preparation and verification. No game build or launcher download is required for this path.

On Windows x64, extract a trusted, matching launcher ZIP into a fresh directory containing `build.json`. Use its path with `-Base`, or put the extraction under `local\base`. The preview build compiles the map reader, CLI and window with the .NET Framework compiler. It checks the copied runtime files against the base manifest and verifies both new ZIPs after extraction.

The preview needs the current Rust desktop executable and its notices. Run `player-build.ps1 -Step launcher` and `player-build.ps1 -Step helpers` as described below before using an older base. Preview and release packaging test the supplied desktop helper against the campaign save format. An earlier game DLL can exercise map rules and the desktop, but asset packs require a build with the updated game patch. The [mod guide](../custom/MODS.md) ships in the kit.

```powershell
.\windows\build-custom.ps1 -Base 'C:\Builds\Campaign Co-op'
Get-Content -Raw .\local\custom.json
.\windows\check-custom.ps1 -Install 'C:\Program Files (x86)\StarCraft'
```

Use `-KitOnly` to build just the agent kit. The check needs the full preview and Python 3 x64. Without `-Install` it skips the installed game check. It creates synthetic SCM and SCX fixtures, runs the packaged CLI and two loopback clients, simulates game results and checks the desktop selectors. It never starts StarCraft. Test gameplay separately with two players and the author's maps.

The [map kit guide](../custom/AGENTS.md) ships beside `coop-pack.exe`. The [preview player guide](../custom/PLAY.md) ships in the player ZIP. Custom saves in the preview use a separate local profile.

### Build the Script Kit

The normal [Windows build](#build-player-downloads) compiles the Lua game client, checker, notices and example portrait once with `player-build.ps1 -Step lua`. The package step puts the DLL under `bin/lua` in the launcher and writes its exact hash and capabilities to the Map Kit’s `custom/lua.json`. It includes `SCRIPTING.md` and generates `LUA-API.md` from the [API guide](../custom/scripting/README.md). The authoring ZIP needs no game DLL. Run these checks on the [prepared downloads](#check-an-update-without-starting-a-game).

```powershell
$player = Get-Content -Raw .\local\release-package.json | ConvertFrom-Json
$client = Join-Path $player.host 'bin\lua\shieldbattery_64.dll'
node windows/check-script-kit.mjs $player.kit $client
```

The full kit check builds playable fixtures using the verified local campaign archive. For offline rehearsal without that archive use the examples in [the quick start](../custom/scripting/QUICKSTART.md).

For local iteration, use `.\windows\player-build.ps1 -Step lua-client` for the DLL or `.\windows\player-build.ps1 -Step lua-tools` for the checker and portrait. Use `-Step lua` after changing the shared runtime. Editing a mod’s Lua files only requires rebuilding the pack with the matching Map Kit.

The Lua client uses ThinLTO and 16 code generation units. Each build compares a fresh export of the patched source, including the overlay translation catalogs, with the saved tree under `local/client-*`. When the files match, Cargo sees the same source paths and timestamps and can reuse compiled work in `local/client-target`. The ordinary game client keeps its upstream release settings.

#### Optional standalone development build

For private x64 tests of native Move orders, shared object pools and unit table layouts, follow the [engine experiment guide](../custom/engine/README.md). These experiments require a separate client and development kit built with `-Engine`.

Use `windows\get-runtime.ps1` to prepare the pinned notice generator before sharing an optional client. `build-client.ps1 -Lua` includes `DEPENDENCIES.txt` when the generator is installed. Keep it with the framework, ShieldBattery and Lua notices. The [system exercises](check-script-systems.ps1) cover unit orders, damage, poses, command cards, audio and targeted orders in the [API guide](../custom/scripting/README.md#check-gameplay-and-presentation-together).

For a standalone [Lua development kit](../custom/scripting/README.md), install the Rust and C++ build tools listed below. Use PowerShell 7.3 or later. The build includes a standalone rehearsal tool, scripts, a sample portrait and notices. It leaves the normal Map Kit and launcher unchanged. The offline check uses Node 24 and Python 3 to drive the extracted kit. The kit itself provides its own runtime. Select a Lua DLL built with `build-client.ps1 -Lua`. This check reads the DLL without starting it. The scripting builds remap Rust source paths. The check also flags Windows user profile paths embedded in the client or script checker.

```powershell
.\windows\build-custom.ps1 -KitOnly -Scripts
$result = Get-Content -Raw .\local\script-kit.json | ConvertFrom-Json
$kit = Join-Path (Split-Path $result.kit) 'verify-Coop-Script-Kit'
node windows/check-script-kit.mjs $kit .\local\lua-client\shieldbattery_64.dll
```

With an extracted player, supply `-Base` as above and run `.\windows\get-runtime.ps1 -MapKitOnly -WithCargoAbout` once to prepare the pinned license tool. See [the author guide](../custom/scripting/QUICKSTART.md) for packaging and [live tests](../custom/scripting/README.md) for the two-player checks.

### Scenario mod checks

For a live edit and replay test, prepare the matching player and Map Kit with `prepare-downloads.ps1`. Use a reviewed checkout and the verified bundled Lua client hash. Close other games and sweeps before starting.

```powershell
node windows/desktop-audit.mjs release encounter --bundled-lua $hash
```

This runs C01 Regular twice on loopback using the kit's relay example. Both launchers independently approve the included Lua client and the guest downloads each ZIP through the room. The audit checks portrait animation, a weapon reaction near location 1, a trigger reading a Lua switch and recovery after 13 then 17 frames. Append `--clicks` and click **Send 25 gas** once in each game in both runs. This also compares action delivery and both gas balances at frame 960. The command uses disposable test profiles and maps.

After preparing the Windows downloads, run `node windows/desktop-audit.mjs release download` with the test installation configured. The two extracted launchers exercise opt-out, consent, mid-transfer cancellation, retry, file filtering, cache reuse and an updated pack. The checks stop at the briefing. Append `--bundled-lua SHA256` with the verified included client’s hash to test separate Lua permission. Use `--trusted-client PATH SHA256` for an independently reviewed alternate build. For a development player substitute `preview` for `release`. Run `node --test windows/sharing.test.mjs` for malformed transfers and cleanup.

For a real private pair with an existing trusted two-player project, use `node windows/desktop-audit.mjs release project "C:\Maps\Signal.zip" --download`. Only the host opens the source. The guest accepts the room transfer, verifies the archive and starts C01. For trusted matching Lua content, append `--bundled-lua SHA256`. If the mod requires a separate DLL, append `--trusted-client PATH SHA256` only after independently reviewing that build. The test stops at frame 240 by default. Set `$env:COOP_TEST_FRAMES = '1440'` to check a longer opening. Use multiples of 240 through 1920 and clear the variable afterwards. Do not publish raw logs or private packs.

Use Node 24 for source tests. Set the example installation path to your own StarCraft folder. The Node tests use generated data only. The custom check uses the prepared player and kit ZIPs from [the portable release checks](#portable-release). It opens real private rooms with synthetic game outcomes.

```powershell
$StarCraftFolder = 'C:\Program Files (x86)\StarCraft'
node --test custom/mod.test.mjs custom/art.test.mjs custom/playtest.test.mjs windows/diagnostics.test.mjs
.\windows\check-custom.ps1 -Release -Install $StarCraftFolder
```

The next commands start real games. Use an idle installation and isolated profiles. The fixture generator needs Python 3 x64, StormLib and the verified campaign ZIP under `local/` for standard editor sections. Set `COOP_TEST_INSTALL` when the game lives outside the default folder.

```powershell
$env:COOP_TEST_INSTALL = $StarCraftFolder
node windows/desktop-audit.mjs release solo
node windows/desktop-audit.mjs release hub
node windows/desktop-audit.mjs release mod
node windows/desktop-audit.mjs release reconnect
```

The co-op hub check sends both players west on Easy, applies that mission’s resource bonus, restarts the room at the hub and takes the east route on Regular with new slots. It uses a private local pair.

To check a three-map solo campaign with the reviewed bundled Lua client, run `node windows/desktop-audit.mjs release solo-story --bundled-lua HASH` with its independently checked SHA-256. The test plays the Easy branch, returns from the east, restarts the launcher, copies the checkpoint to a compatible update, then loses the west mission on Easy and retries it on Regular. It checks the original and new Lua values in separate databases. Close other games and audits first.

The solo test runs P3 against a computer, checks a real resource lookup, then opens the plain map and cancels it. The mod test opens a folder and a ZIP, checks both clients' asset reads and mineral and gas bonuses at frame 240, retries on Easy, takes a branch and changes human slots. The reconnect test interrupts a reference mission. These local pairs still need a separate-PC check. Set `COOP_KEEP_AUDIT=1` only for local investigation if you need to keep the disposable profiles. They contain private logs.

To test a trusted author's data with both packaged clients, set `$project` to the parent of `campaign/` and `assets/`, a mod folder or a kit ZIP. Optionally append a second source to test folder and ZIP equivalence. The audit plays C01 on Regular until both clients synchronize at frame 240. It checks the game's asset report before closing the disposable profiles. Play through the mission separately to check the objectives, commands and custom mechanics.

```powershell
$project = 'C:\Maps\My Mod'
node windows/desktop-audit.mjs release project $project
```

To check the packaged game bridge and private room without running a game, use the commands below. The bridge checks the installed game fingerprint and uses a simulated game client. The network suite also needs the [locally compiled helpers](#two-isolated-development-copies). The version check uses two packaged Rust processes and verifies both sides receive the same rejection before probing the network.

```powershell
$env:COOP_TEST_INSTALL = $StarCraftFolder
$env:COOP_PACKAGE = 'release'
node --test windows/game.test.mjs windows/large-maps.test.mjs windows/network.test.mjs
```

For a one-human map, [run one isolated game](../custom/MODS.md#test-a-solo-scenario) with `playtest --solo` and a time limit. For two-player missions, the [Map Kit playtest guide](../custom/MODS.md#test-a-two-player-encounter) covers the packaged commands for trigger inspection, placing units in a copy, running a live pair and comparing existing game logs. Only `playtest` starts StarCraft.

For experimental x64 maps above 256 tiles on either axis, see the [native large-map tests](../investigation/large-maps/CLIENT.md). They use the built-in client with classic or HD graphics.
The [native melee examples](../investigation/large-maps/CLIENT.md#native-melee) cover solo play against up to seven computers and two-player Top vs Bottom with shared vision. The game supplies starting bases and calculates the results.

### Test a native extension

For the opt-in Lua client, use the [script build, packaging and live audit](../custom/scripting/README.md). It uses a different game client and a versioned script asset. The Rust example has its own commands below.

The [solo check](check-script-solo.ps1) requires the extracted Map Kit with scripting, a reviewed Lua client, a prepared player, Python and the same editor fixtures as the co-op checks. It starts four games in sequence. The last game deliberately stops a test script at frame 96 to check the error report. For solo, HUD, unit and system checks, pass `-Launcher PATH_TO_EXTRACTED_PLAYER` to test a particular preview. Without this option the scripts use the prepared release player.

```powershell
$player = Get-Content -Raw .\local\release-package.json | ConvertFrom-Json
$kit = $player.kit
$client = Join-Path $player.host 'bin\lua\shieldbattery_64.dll'
$hash = (Get-FileHash -LiteralPath $client -Algorithm SHA256).Hash.ToLowerInvariant()
.\windows\check-script-solo.ps1 -Kit $kit -Client $client -TrustSha256 $hash -Install $StarCraftFolder
```

The [unit encounter tests](../custom/scripting/README.md#compare-a-live-encounter-with-and-without-stun) compare two local players' observations of HP, shields, attack delays, movement, weapon hits and recovery after a stun. They require a Map Kit with `playtest` support. The [HUD check](../custom/scripting/README.md#test-a-custom-hud) uses the branch kit to confirm that both clients drew frames from an authored sheet. Add `-Actions` for the [interactive transfer check](../custom/scripting/README.md#test-two-real-clicks).

Use the [Rust extension example](../custom/extensions/README.md), a source-matched Map Kit and two packaged launcher copies. Run the following only for the reviewed example. The last command starts two real game processes and runs native code.

```powershell
.\windows\build-client.ps1 -Source .\custom\extensions\example -Output .\local\supply-client
$client = '.\local\supply-client\shieldbattery_64.dll'
$hash = (Get-FileHash -LiteralPath $client -Algorithm SHA256).Hash.ToLowerInvariant()
node windows/desktop-audit.mjs release mod --trusted-client $client $hash
```

The test rejects unapproved play, verifies both snapshot receipts and checks for 275 minerals on P1 and 250 on P2 at frame 240. The final mission changes slots to P3 and P8. Their balances stay at 250. The logs must show one drop per attempt. The regular `mod` test without the option still checks the stock client.

For an independently trusted project, supply both source paths before `--trusted-client`. Use the same path twice to check a single ZIP. Verify the publisher and supply the approved full SHA-256 separately. Never automate consent based on a hash taken from a pack. Directory clients lack a snapshot receipt, so verify their behavior in game.

For a trusted HD project, set `$env:COOP_TEST_HD = '1'` before the `project` audit with a matching source build. This keeps campaign progress, logs and settings in isolated launcher profiles while allowing StarCraft to use the player's normal Windows profile for Remastered. Default audits isolate the whole local data folder and may show classic graphics. Confirm graphics on screen. A snapshot receipt alone cannot confirm the rendering mode.

```powershell
node windows/desktop-audit.mjs release project $project $project --trusted-client $client $hash
```

## Test saved campaign choices

[Prepare the matching downloads](#check-an-update-without-starting-a-game) and verify their source first. Run these checks from the repository root with Node 24, Python, a trusted client path and its independently verified SHA-256. The Node suite tests both transaction implementations when `COOP_TEST_DESKTOP` is set. It creates disposable databases, including a pre-feature database and a forced rollback.

```powershell
$player = Get-Content -Raw .\local\release-package.json | ConvertFrom-Json
$env:COOP_PACKAGE = 'release'
$env:COOP_TEST_DESKTOP = Join-Path $player.host 'bin\coop-desktop.exe'
$client = Join-Path $player.host 'bin\lua\shieldbattery_64.dll'
$hash = (Get-FileHash -LiteralPath $client -Algorithm SHA256).Hash.ToLowerInvariant()
node --test windows/values.test.mjs
cargo test --locked --manifest-path native/Cargo.toml --test checkpoints
cargo test --locked --manifest-path custom/scripting/Cargo.toml --test saving
```

The next two commands start actual games in isolated local profiles. Close other games and run one command at a time. Each guest starts without the pack, downloads it and approves scripts with the included client. C01 Regular proposes 10 supplies and loses. The Easy win records 25. Check 275 minerals per human in the next mission at frame 240, a final amount of zero and an empty guest history. The first command continues into C03 with slots P3/P8. The second restarts both launchers before C02 and exchanges folder and ZIP.

```powershell
node windows/desktop-audit.mjs release values --bundled-lua $hash
node windows/desktop-audit.mjs release values-resume --bundled-lua $hash
```

The [reserves example](../custom/scripting/examples/reserves.lua) and [offline instructions](../custom/scripting/README.md#keep-choices-across-missions) use the same script. A single kit playtest never opens a player's existing checkpoint.

## Build player downloads

Open a 64-bit Visual Studio developer PowerShell at the repository root. Install Git, the C++ build tools, a Windows SDK and Rust stable for x86_64 Windows MSVC. Leave space for an independent release checkout.

```powershell
.\windows\player-build.ps1 -CheckOnly
.\windows\player-build.ps1
```

The first command checks tools and existing checkout revisions. The second prepares the pinned sibling checkout and a release worktree at `local/sb-play` when absent. It verifies dependencies, builds the x64 launcher and native components and packages both launcher formats in `local/releases`. It builds the matching Map Kit in `local/author-download`. An existing sibling checkout must already be at the pinned revision with both patches applied. Only gameplay checks require local copies of the game and map archive.

### GitHub Actions

Pull requests run `.github/workflows/checks.yml` without release caches. The jobs run locked Rust tests for the desktop, Lua runtime and relay, compile the Windows UI and run Node tests including checkpoint compatibility across Rust and JavaScript. Run `node windows/check-links.mjs` from the repository root to check relative links and Markdown headings against files in the Git index.

**Local checks** need additional inputs. The [scenario checks](#scenario-mod-checks) cover packaged launchers, game installation checks, downloads and live pairs. The [Script Kit checks](#build-the-script-kit) use the matching client. Report local and separate-PC results individually.

**A merged pull request to `main` publishes a Windows release.** The workflow checks GitHub’s merged PR record against the pushed commit. Merge commits, squash merges and rebase merges work. A direct push without a merged PR skips the build. Merge only when the change is ready to ship.

For player-facing highlights, add a `## Release notes` section to the PR description. Keep it to a few bullets covering changes and any limits players need to know. The release copies that section up to the next heading. Without it, the workflow uses `## What changed`, `## What changes` or `## Changes`, then falls back to the PR title.

The workflow queues merges, increments the patch number of the highest stable version tag (for example, `v0.4.1` becomes `v0.4.2`) and ignores prerelease suffixes when selecting the base. It tests the exact merge commit, stages the four downloads in a draft, compares their GitHub SHA-256 digests with the tested files, then publishes the release as Latest. Failed checks leave the current release in place. A rerun recognizes an already tagged commit and can resume its own interrupted upload. Check the [workflow runs](https://github.com/daltschu22/StarCraftModFramework/actions/workflows/release.yml) and [published assets](https://github.com/daltschu22/StarCraftModFramework/releases) after merging.

#### Launcher updates

For stable desktop releases, [the update worker](../runtime/update.mjs) checks GitHub Releases. The GitHub Actions release job on `main` uses [actions/attest](https://github.com/actions/attest) to sign the exact versioned EXE name and SHA-256. It verifies the attestation and appends its base64 bundle as a comment in the existing checksums file. Preserve that line when copying a release. Tag-only drafts lack this proof and require manual installation. No long-lived signing secret is needed. The EXE itself remains unsigned by Windows Authenticode.

The bundled Sigstore verifier requires the GitHub Actions issuer, repository ID, `release.yml` on `main` and matching SLSA subject. It uses the public Sigstore [trusted root](trusted-root.json) offline. When rotating trust material, refresh it with `gh attestation trusted-root`, select only the public Sigstore entry with `https://rekor.sigstore.dev`, and review changes before shipping. For an independent check run `gh attestation verify PATH_TO_EXE --repo daltschu22/StarCraftModFramework --signer-workflow daltschu22/StarCraftModFramework/.github/workflows/release.yml --source-ref refs/heads/main`.

To check a real upgrade, start a prior update-capable stable release under an isolated Windows profile. Review **Updates**, cancel a download, retry, and confirm the new title version and saved settings. Reopen the old shortcut offline and repeat with **Shift** held to exercise fallback. Confirm that entering a private room hides the button. Untagged branch artifacts, previews and desktop audit workers skip these checks.

#### Test a branch before merging

Run [Build Windows release](https://github.com/daltschu22/StarCraftModFramework/actions/workflows/release.yml) manually and leave **version** empty for a candidate from the selected branch or tag. **Campaign-Coop-Windows-x64** contains the EXE, player ZIP and SHA-256 list. The separate **Coop-Map-Kit** artifact contains the authoring ZIP and its checksum. Both artifacts remain available for 14 days.

#### Prepare a manual draft

For a draft release, select **main** and enter a new **version** such as `v1.2.0` or `v1.2.0-rc.1`. This builds once, verifies both downloads and creates the tag at the exact commit tested. The workflow uses its [repository token](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) to create the tag without triggering another build. An existing tag is never moved.

Pushing a version tag directly also builds a draft. Use one method per version. Add player-facing Markdown in **changes** for manual release highlights. Drafts without highlights use the commit subject. Manual drafts require the maintainer to publish them.

#### Build and verify the downloads

Only the release job can write to Releases. The Windows jobs have read-only repository access. Each release contains `StarCraftCoopLauncher-<version>.exe`, `StarCraftCoopLauncher-<version>.zip`, `StarCraftCoopMapKit-<version>.zip` and `Checksums-<version>.txt`. Test the release rules offline with `python -m unittest discover -s .github/scripts`.

Six Windows jobs build the regular client, the Lua client, the script tools, the desktop backend, the relay and the mission planner in parallel. Only the packaging job downloads Node and the map libraries. Native jobs that generate notices fetch just the pinned notice tool. If one component fails, the others can finish for a retry. Each job restores its own release files when the toolchain, build scripts and component inputs match. Otherwise it restores Cargo dependencies and rebuilds that component.

The Lua client job caches dependencies from the patched game workspace. The tools job runs the locked script tests. Changes to examples, tests or checker-only modules can reuse the client DLL. A shared game patch rebuilds both game clients. Relay changes only rebuild the relay. Route changes rebuild the planner and the desktop backend that uses it.

The packaging job collects all six components from the same run, verifies dependencies, recompiles the launcher and map tools, then checks the EXE, ZIP, kit and checksums. It runs the tests that need no real installation, including the packaged custom room and offscreen launcher checks. The temporary component artifacts expire after one day. Use the two 14-day artifacts above for testing. To measure reuse, run twice on the same branch with a blank version and check that all six compilation steps were skipped on the second run.

When editing ShieldBattery game code, run `.\windows\build.ps1 -FullChecks` with the development prerequisites below. This runs the upstream Rust checks and builds both debug targets for local gameplay testing.

For local testing, use the branch artifacts before merging or the downloads from a manual draft. The hosted runner checks the build, extractions and file integrity. Gameplay requires StarCraft and the campaign pack. Live checks wait for open player rooms to close before starting a pair. A launcher sitting on its setup screen can stay open.

1. Download the player and map kit artifacts from a trusted run of this repository. Extract the outer artifacts into separate empty directories. Keep the EXE, player ZIP and player checksum list together. Keep the map kit ZIP and its checksum list together. Compare the lists with the hashes printed in the completed workflow.
2. Check out the matching source revision. Run `.\windows\prepare-downloads.ps1 -Directory <player-folder> -KitDirectory <kit-folder>`. This verifies both packages, extracts two player copies and tests the EXE unpacker in an isolated profile. It selects the copies in `local/release-package.json`. Omit `-KitDirectory` for player-only checks. For [static checks](#check-an-update-without-starting-a-game) alone, use `.\windows\verify-downloads.ps1 -Directory <player-folder>`.
3. With StarCraft closed, run `.\windows\audit.ps1 -Mode Release`. It uses the selected binaries and your local game and map files. With a kit selected, it also exercises both branches of a custom campaign. One run covers a retry, difficulty change and slot change. The other restarts both launchers, swaps the folder and ZIP between players and resumes the host checkpoint.
4. To exercise the six mission corrections on Easy, run `.\windows\audit.ps1 -Mode ReleaseEasy` separately. For a single retry, add `-Only easy-landing`. List the plan names with `node windows/room-audit.mjs --list-easy`. The launcher stages the actual Easy map, including both camera votes on P10. The runner adds only the inputs from the matching Regular exercise. Both launchers must agree on the mission triggers, results and checkpoint. Follow-up openings end with a deliberate disconnect.

### Check an update without starting a game

If Windows flags a download, leave it blocked and follow the [reporting steps](../CONTRIBUTING.md#if-windows-blocks-a-download). Skip the unpacker and desktop checks until the alert is resolved.

`verify-downloads.ps1` checks the download hashes and inspects the player ZIP without executing its contents. Both the packager and verifier use the [player binary list](player-binaries.json). It fixes the paths of the launcher, helpers and two clients built from source, and pins SHA-256 values for Node, StormLib, the startup helper, the native bridge and the map reader. Review dependency changes against the original pinned inputs. Passing these checks establishes consistency with the checkout and download hashes. It cannot establish that a binary is safe.

For a draft or published release, download all four files into one clean folder. Use the checkout for that release. `prepare-downloads.ps1` verifies the three SHA-256 checksums, compares the extracted files with the matching source and exercises the EXE unpacker and repair behavior. The player ZIP and EXE supply independent copies for the UI checks. The map kit is unpacked separately.

Run the desktop checks one at a time with StarCraft closed. The launcher checks for a running game before opening a room, including tests that stop at the briefing.

Before preparing a new version, save a copy of the previous `local/release-package.json` in `local/previous-package.json` and keep its extracted files. Set `$Downloads` to the directory containing those four files. For separate Actions artifacts use the two-directory command above in place of the first command. The last check runs both trusted builds in disposable profiles. It checks the original pair's settings, reopens a retry and an interrupted mission, then backs out of both briefings and compares the saved attempts.

```powershell
$Downloads = 'C:\Builds\Release'
$env:COOP_TEST_INSTALL = 'C:\Program Files (x86)\StarCraft'
.\windows\prepare-downloads.ps1 -Directory $Downloads
.\windows\check-custom.ps1 -Release -Install $env:COOP_TEST_INSTALL
.\windows\audit-ui.ps1 -Mode release -Installed -Briefing -Install $env:COOP_TEST_INSTALL
node windows/desktop-audit.mjs release upgrade .\local\previous-package.json
```

The custom check needs the map kit. The UI check pairs a ZIP extraction with the EXE's installed copy and exercises difficulty selection from setup through the shared briefing. The upgrade check needs both releases.

### Retry a failed room check

Look in `local/room-release-<name>.log`. A timeout reports the last synchronized frame, the last observed mission record and any pending test step from each client when available. Confirm the test actually produced the required game state before changing the mission. For example, a computer that can rebuild a Nexus can legitimately prevent a retreat.

After the other games finish, rerun the affected plan with `.\windows\audit.ps1 -Mode Release -Only retreat` or `.\windows\audit.ps1 -Mode ReleaseEasy -Only easy-retreat`. The runner replaces the log for that plan. A previous table may still exist after a failure, so check the latest pass message and match its build digest to `local/release-package.json`.

To repeat just one custom branch, use `node windows/desktop-audit.mjs release custom` for the retry and slot change, or `node windows/desktop-audit.mjs release custom-resume` for the restart and save check. Both use disposable profiles and require the selected map kit.

## Build

Run `.\windows\player-build.ps1 -Step source` to prepare `..\ShieldBattery-coop-dev` and the release worktree without compiling. For an existing checkout, use revision `a8fc361d18ae3c10fad631b82c830fbba11fc7b6` with [coop-locators.patch](patches/coop-locators.patch), [coop-session.patch](patches/coop-session.patch) and [coop-large-maps.patch](patches/coop-large-maps.patch) applied in that order. The script verifies the revision and checks that Git can reverse all three patches.

Use x64 Node 24, Git, Rust stable MSVC with rustfmt and both Windows MSVC targets, plus Visual C++ and a Windows SDK. On a fresh machine follow the [pinned setup guide](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/docs/GETTING_STARTED.md). The scripts also recognize a project-local toolchain under the ignored `local/` directory.

From the co-op project root in PowerShell, run the following. Omit `-Offline` for the initial Cargo fetch.

```powershell
.\windows\build.ps1 -Offline
.\windows\build-maps.ps1 -Audit
node .\windows\probe.mjs x86_64 x86
```

The build uses the upstream `game/gates.mjs` formatting and debug build steps. Both builds run through `game/build.bat` to refresh `game/dist`. Pass `-FullChecks` for upstream's extra Clippy and test gates. The script defaults to three compiler jobs and disables debug symbols to limit memory pressure. To work on the planner in this shell, run `. .\windows\env.ps1`.

## Desktop launcher

Run `.\windows\build-ui.ps1` for the native x64 Windows Forms application and icon. The Windows .NET Framework compiler builds the inner application. That executable requires its complete portable directory, including the manifest, map reader, helper binaries and game runtime. The release packager also builds a standalone executable that contains the entire player ZIP.

### Two isolated development copies

Use the pinned, patched ShieldBattery checkout and both debug builds described above. Run these commands from the project root. Leave the co-op archive outside the project.

```powershell
.\windows\get-runtime.ps1
.\windows\build-maps.ps1 -Audit
.\windows\build-ui.ps1
.\windows\build-helpers.ps1
. .\windows\env.ps1
$env:Path = "$coopTools\about\cargo-about-0.9.3-x86_64-pc-windows-msvc;$env:Path"
Push-Location -LiteralPath .\relay
try {
    cargo about generate --locked --fail -o "$coopTools\RELAY-NOTICES.txt" about.hbs
} finally { Pop-Location }
Push-Location -LiteralPath .\native
try {
    cargo about generate --locked --fail -o "$coopTools\DESKTOP-NOTICES.txt" about.hbs
} finally { Pop-Location }
node windows/package.mjs lab
node windows/desktop-audit.mjs lab files
.\windows\audit-ui.ps1 -Mode lab
$copies = Get-Content -Raw .\local\lab-package.json | ConvertFrom-Json
node windows/room-audit.mjs briefing x86_64 $copies.host $copies.guest
```

The development build produces two separate local directories and no ZIP. The desktop audit runs the bundled Node executable in each copy, rejects bad inputs and checks preferences after restart. The native window audit loads the actual Windows application in a temporary harness, visits all six episodes, checks all 78 selections and recovers from a bad archive. It uses a temporary profile and leaves the real campaign history alone.

After running `node windows/sweep.mjs defense x86_64`, add `-Report` to the window audit command. It replays each commander's local observations through the extracted application's report view. It checks all 121 simulation comparisons, 240 commander samples, 40 original trigger changes and the mission decision. It also checks the previous mission was cleared and only allowlisted fields appear in the report.

With StarCraft closed, run the following separately. Each uses its own local Windows profiles inside temporary directories. The two launches share only a loopback connection. The harnesses set ShieldBattery's background flag and mute game audio.

```powershell
.\windows\audit-ui.ps1 -Mode lab -Live
node windows/desktop-audit.mjs lab reconnect
node windows/desktop-audit.mjs lab connection
```

The live window check loads the application in each independent extraction, clicks through host and guest setup and passes the invitation over a local pipe. Both clients play T07 without orders. It checks the actual mission objectives, initial economy, synchronization and natural defeat, then uses the return and retry buttons. The two exported reports must agree on the army samples, trigger sequence, verdict and retry decision. At the next briefing the guest readies up, the host changes the difficulty to Easy, and the check requires both votes to clear without losing either report. The reconnect check interrupts T02 on Easy after a shared simulation sample, restarts the desktop workers, rejects a different guest and reopens the saved mission on Easy with the original guest. Use `release` in place of `lab` for the packaged version.

The connection check rejects an invalid invitation, then starts BP01 with P3 and P7. It requires both clients to reach frame 240 and verifies that both connection logs survive room cleanup without including the invitation or address. Run `node --test windows/diagnostics.test.mjs` for error classification and log rotation.

With the helpers and a lab package built, set `$env:COOP_PACKAGE = 'lab'` (or `'release'` for the prepared downloads) and run `node --test windows/network.test.mjs`. It tests real TLS rooms, pinned QUIC handshakes, an unresponsive UDP socket, a failed second check and credential renewal. The game launch is simulated. For the installed game, run `node windows/network-play.mjs release` with the prepared downloads. This controlled test uses the JavaScript room path to send the guest’s first probe to a silent loopback socket. It requires both game clients to play BP01 through the private room without changing any firewall rules. The `recovery` room plan also uses the fallback through a defeat, difficulty change, retry and transfer to T03.

The reconnect and connection checks use loopback by default. To exercise the launcher's private-network settings on one computer, append the exact adapter name, for example `node windows/desktop-audit.mjs release reconnect "VirtualBox Host-Only Network"`. Choose an isolated adapter on your machine. The test requires one matching private IPv4 address, binds the room and relay to it and keeps the invitation inside the test. A pass still leaves the [two-PC check](../docs/AUDIT.md#remaining-two-pc-check) open.

### Portable release

After fetching the runtime and building the reader and desktop application, use `.\windows\build-release.ps1` to build the x64 release DLL, statically link the desktop, relay and planner C runtimes and generate notices. Both the build script and the package command accept a different pinned ShieldBattery checkout.

```powershell
.\windows\build-release.ps1
node windows/package.mjs release
node windows/desktop-audit.mjs release files
node windows/desktop-audit.mjs release compatibility
.\windows\audit-ui.ps1 -Mode release
```

The packager uses an explicit file list and verifies two independent ZIP extractions against a SHA-256 manifest. It checks the original startup helper, notices and game DLL build output. Only the x64 release goes into the player downloads. The packager compiles a single-file executable from the same ZIP. Its integration check verifies a first run, reuse, repair of changed or unexpected files and a final comparison with every manifest entry.

The **APP** code identifies the full package manifest. The **CO-OP** code identifies the shared game client, game adapter, transport, planner, map reader, catalogs and session logic. Each side verifies all its local files. A scripted pack pins the original Lua client hash in its pack code. When players approve a different compatible included build, its full hash also enters the CO-OP code. Changing that client alone leaves ordinary rooms compatible. The room compares the full multiplayer digest and then checks the exact staged map, slot order and briefing before a game starts. The [compatibility exercise](../evidence/package-compatibility.tsv) uses two independently verified packages with differing guides, then changes the route catalog and requires rejection before loading. Run this check with StarCraft closed.

Find the matching EXE, ZIP and checksum list in `local/releases`. The first ten characters of the manifest digest identify the same launcher in both formats. The EXE also names the unpacker revision. The private `local/release-package.json` records all output paths and hashes. Keep all notices with the binaries. Exclude debugging tools, game files, map archives, profiles, credentials and workspace folders.

Run `.\windows\audit-ui.ps1 -Mode release -Installed` to pair a ZIP copy with the unpacked executable in a disposable profile. Add `-Live` to start two game processes. The launcher checks the saved location, the directory beside the launcher EXE and installed StarCraft map folders. Both players verify their own files. The live check pairs an intact map ZIP with an extracted map folder.

To compare all 78 missions on the two extractions, first prepare StormLib and the test inputs as described below. Run the following from the repository root.

```powershell
python windows/inputs.py
node windows/playable.mjs
```

This check uses each extraction's own reader, game setup and dependencies. It compares map and briefing hashes, UMS setup, player slots, races and teams. For every compatibility correction it also regenerates the diagnostic scenarios, strips only the leading test records and checks the remaining bytes against the staged playable scenario. It deletes the temporary mission folders and records counts and hashes. See the results for [78 Regular maps](../evidence/package-maps-13515-x86_64.tsv), [five extra camera variants](../evidence/package-views-13515-x86_64.tsv) and [83 Easy maps with the same camera choices](../evidence/package-easy-13515-x86_64.tsv). This compares 166 pairs of staged missions. The two-client gameplay checks run separately.

## Mission and briefing reader

`build-maps.ps1` uses the Windows .NET Framework x64 compiler and a digest-checked StormLib 9.40 DLL. It builds the local reader under `local/runtime/bin`. No Rust, Node or Python installation is required to run the compiled reader. The map and window checks accept `-Pack PATH` to override the default archive in `local/`.

The reader checks the ZIP digest, selected member digest and embedded scenario digest before reading the briefing. It stages a selected mission and its local voice clips in a new private folder. In audit mode only a verified, temporary map is written. The [78-map briefing audit](../evidence/briefings.tsv) found 559 text cues, 481 voice clips and 126 objective text entries across the maps. Each mission has objectives, voiced text and one unvoiced text cue. The reader checks the PCM format, data length and duration of each voice against its transmission window. The table records counts and total voice milliseconds, rounded up per clip. Audio hardware and subjective playback quality need separate checks.

Audit mode also verifies the final scenario and map hashes of the [BP02](../docs/AUDIT.md#bp02-ambush), [BT06](../docs/AUDIT.md#bt06-landing-and-defeat), [BT08](../docs/AUDIT.md#bt08-medic-evacuation), [P07](../docs/AUDIT.md#p07-retreat-timing), [P10](../docs/AUDIT.md#p10-intro-timing) and [BZ02](../docs/AUDIT.md#bz02-rescue-timing) corrections.

## Camera positions

To measure the optional story cameras, first prepare the ordinary debug environment, planner, relay and maps below. Use a separate build for the local viewport observer.

```powershell
.\windows\build.ps1 -ViewAudit -FullChecks
node windows/views.mjs --run
node windows/views.mjs
```

The extra [debug patch](patches/coop-views.patch) lives in the `local/sb-view` worktree. Each game records only its own viewport. The package and ordinary debug build exclude this logging. No camera data goes over the game connection.

The first run starts two clients for each missing measurement. The last command rechecks the saved traces without starting StarCraft. Supply mission IDs after `--run` for a partial retest. Only the complete check writes the results table. If a camera misses its target, check the action frame, the map boundaries and each local viewport before changing a trigger.

## Probe

Close any running game first. Pass either architecture alone or both in sequence. The runner verifies the installed executable digest against [identity.json](../evidence/identity.json), the unchanged upstream startup helper and that the debug DLL in `dist` matches the build artifact with both diagnostic markers. A changed game requires a compatibility check. The path is fixed to `C:\Program Files (x86)\StarCraft`.

The runner uses the same native launch package as the [pinned app](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/app/game/native/process/index.ts). On first use it downloads that package from npm and checks the SHA-512 recorded in the pinned app lockfile. It sets `SB_COOP_PROBE=1` and `SB_COOP_PROBE_ONLY=1` for its own launches. Only the debug build honors the second flag. For normal private development sessions, set only `SB_COOP_PROBE=1` in the app environment.

Each launch gets its own temporary data directory. The runner looks for one startup and exactly 32 distinct, known records with matching build and bitness. It replaces `evidence/loaded-13515-<arch>.tsv` only after validation and a clean exit. Failure leaves any previous evidence intact. Only the build, bitness, query name and Boolean go into the file. The runner removes its temporary logs. Never commit full client logs or crash dumps.

An unresolved query rules out relying on that lookup. A resolved query still needs a behavior check before using it for transitions. The startup probe cannot tell whether a map executes a particular trigger in multiplayer.

## Two-client check

Close StarCraft first. Use Python 3 on PATH and keep your own `CoopCampaign_v1.2.3.35.zip` in the ignored `local/` directory at the repository root. After building the debug DLLs above, run these commands in PowerShell.

```powershell
. .\windows\env.ps1
cargo build --locked --manifest-path relay\Cargo.toml
node windows/pair.mjs T02 x86_64 480
```

Each run starts two real games with distinct temporary data directories and independently verified copies of the selected map. The runner uses the pinned ShieldBattery packages and a private, two-player Rally Point relay bound to loopback. Session keys are passed by pipe and lost when the runner exits. No public account, external relay, solo save or open LAN port is needed. See the [live audit](../docs/AUDIT.md) for conditional tests, branch choices and result checks.

The final argument is a positive multiple of 240 frames. A pass requires both games to reach the simulation, agree on the two identities and their assigned map slots, and produce identical sync hashes and trigger timers at frame zero and each 240-frame sample. The runner then closes its own processes and removes the temporary directories. These samples cannot establish which triggers ran, the outcome of a mission or behavior across two computers.

| Map | Build 13515 clients | Confirmed slots | Last matching sample |
| --- | --- | --- | --- |
| T02 | x64 pair | P1, P2 | 480 |
| T03 | x64 pair | P2, P3 | 480 |
| BZ03 | x64 pair | P4, P8 | 480 |
| T02 | x86 pair | P1, P2 | 240 |

## Live trigger evidence

The session patch adds a read-only observer to ShieldBattery's existing simulation and mission dialog callbacks. Set `SB_COOP_SLOTS` to the catalog's two one-based slots separated by a comma for a private lockstep UMS run. Keep rollback off. Outside the opt-in run there is no campaign observer output. Each game has a separate log. Never publish them.

The observer records changes to execution flags and the current action for each human-owned record, the mission dialog, and snapshots of the two commanders' shared state. A signature joins each observed record to [records.tsv](../route/records.tsv) independently of its runtime list position. Each signature is scoped to its SHA-256-verified map. The 32-bit signature by itself cannot verify a map.

Rebuild the catalog from your own unmodified archive with x64 Python 3 on Windows.

```powershell
.\windows\get-stormlib.ps1
python windows/inventory.py
```

The tool verifies the [StormLib 9.40](https://github.com/ladislav-zezula/StormLib/releases/tag/v9.40) archive and DLL digests. All 78 scenarios have one briefing, 2,371 total trigger records and 1,533 records owned by at least one of the human commanders. All 25 branch entries were checked against the original action positions. Metadata and signatures are saved. Neither game assets nor map text are exported.

For a branch, the observer must see the [execution cursor](https://docs.scmjs.dev/triggers/the-trigger-record/) advance past the decision on the same original record for both roles. Starting a trigger, reading a map or seeing a default filename is insufficient. `win,record:24` is the planner input for the completed BZ03 decision on record 24. The proof is progress through the record. It cannot show that every action had an effect. A terminal trigger can free its own list immediately. Check both the raw result and the native dialog in addition to the observed record changes.

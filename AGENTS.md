# Working on StarCraft Coop Framework

This repository builds a Windows launcher and an optional authoring kit for two-player StarCraft and Brood War missions. Custom maps and the six community campaigns use the same private room over a LAN or VPN. The room persists across missions, each PC starts a fresh game process per mission, and the host owns the campaign save.

Start with [HANDOFF.md](HANDOFF.md) for architecture, [PLAY.md](PLAY.md) for the player experience and [CONTRIBUTING.md](CONTRIBUTING.md) for reproducing problems and handling reports. Check current code and [AUDIT.md](AUDIT.md) before relying on historical experiments in `docs/`.

## Build a custom campaign

When the user wants to link existing maps, start with the [two-mission example](custom/AGENTS.md#build-a-custom-campaign). The framework can load custom campaigns independently of the community pack.

1. Work with copies of the requested two-player maps. If a map needs conversion, follow [the adaptation steps](custom/MAP-READINESS.md) first.
2. For a linear campaign, put numbered files such as `01 Signal.scx` and `02 Return.scm` together. Add `01 Signal.easy.scx` if the author supplied an Easy version. For custom order, briefings or branching, write [campaign.json](custom/AGENTS.md#campaign-format-1) in the project folder.
3. Run the kit's [inspection, packaging and verification commands](custom/AGENTS.md#when-asked-to-package-a-map-or-folder). Report mission order, both player slots, any warnings, the ZIP path and pack code.
4. Test the same ZIP with **Custom maps** → **Open file…** on both clients. Check defeat, retry, every branch and the saved next mission. Say which paths still need live play.

## Find the relevant code

| Task | Start here |
| --- | --- |
| Desktop UI and launcher | `runtime/Window.cs`, `Home.cs`, `Match.cs` and `Report.cs` implement the Windows UI. Follow the JSON messages to `runtime/launcher.mjs` for file checks, settings and room commands. |
| Hosting, joining and reconnecting | `runtime/room.mjs` manages invitations and the control connection. `runtime/session.mjs` coordinates both players. [relay/](relay/README.md) contains the Rust game relay. |
| Mission setup and results | `runtime/mission.mjs` stages maps and assigns slots. `runtime/game.mjs` runs the client. `windows/results.mjs` interprets game observations for both the launcher and tests. |
| Progression and saves | `runtime/checkpoint.mjs` owns SQLite transactions. `route/src/` and `route/*.tsv` define reference campaign progression. `custom/player.mjs` handles custom routes. `route/session.py` is an offline rehearsal tool. |
| Reference campaign changes | Check [SINGLE-PLAYER.md](SINGLE-PLAYER.md) and [BALANCE.md](BALANCE.md) before changing `runtime/MapTool.cs`, `runtime/Difficulty.cs` or the route tables. Preserve intentional co-op differences. |
| Custom map requests | For “convert my maps to work with this”, follow the [conversion playbook](custom/MAP-READINESS.md). For inspection, campaign format and packaging, use [custom/AGENTS.md](custom/AGENTS.md). |
| Game integration | Maintain `coop-locators.patch` and `coop-session.patch` against the ShieldBattery revision pinned in `windows/player-build.ps1`. `coop-views.patch` is for camera diagnostics only. `probe/` contains the offline probe. |
| Builds and distribution | [windows/README.md](windows/README.md) covers prerequisites, development and release builds. See `windows/package.mjs`, `runtime/Portable.cs` and [.github/workflows/release.yml](.github/workflows/release.yml) for distribution. |

## Preserve these behaviors

- Keep the two player identities stable across retries and reconnects. Derive their map slots for each mission. For example, T02 uses P1/P2 and T03 uses P2/P3.
- Verify both clients' staged map bytes, player order, difficulty and briefing before launch. A difficulty change clears both ready votes. Keep the full package identity (APP) distinct from multiplayer compatibility (CO-OP). Review `verifyPlayerBuild` when adding shared runtime inputs.
- Advance only on matching, verified results. Two defeats retry. A drop, inconsistent history or ambiguous branch must leave the checkpoint recoverable. Use observed trigger execution for branch decisions. Exercise BZ03 ownership, BT04 targets or the BZ09 bonus threshold when touching those paths.
- Stage changes on disposable copies. For reference campaign fixes, check source hashes, expected trigger records and resulting bytes. Keep diagnostic fixtures separate from playable maps. Keep the ModDB campaign's rules and assets independent of custom packs.

## Choose checks that exercise the change

Run PowerShell from the repository root. The [Windows guide](windows/README.md) lists the prerequisites for each path. Use Node 24 for the JavaScript tools and the locked Cargo manifests for the separate Rust crates.

| Change | Focused check |
| --- | --- |
| Documentation | Verify relative links, file paths and command names. Run `git diff --check`. |
| Desktop UI | Compile with `.\windows\build-ui.ps1`. For behavior, rebuild the affected package and use `.\windows\audit-ui.ps1 -Mode lab` or `-Mode release` with the matching inputs. |
| Route planner | Run `cargo run --locked --manifest-path route/Cargo.toml -- T02 win win` and expect T03. Try `loss loss` and a disagreement too. These are simulated reports. |
| Room, relay or saves | With two prepared copies, use `node windows/desktop-audit.mjs lab reconnect` or the corresponding release check. Compare both roles, retry state and the resumed checkpoint. |
| Reference maps or triggers | Verify the archive with `python route/verify_pack.py PATH_TO_ZIP`. List suites with `node windows/cases.mjs --suites` and select the affected cases in [AUDIT.md](AUDIT.md). Check the visible objective as well as the trigger. |
| Custom maps | `.\windows\build-custom.ps1 -KitOnly` builds the authoring tools independently. After a full preview build, `.\windows\check-custom.ps1` exercises the kit, desktop and loopback room with synthetic outcomes. |
| Player builds | `.\windows\player-build.ps1 -CheckOnly` checks prerequisites. `.\windows\player-build.ps1` builds both x64 downloads. Test the actual packaged copies when changing distribution. |

`.\windows\audit.ps1 -Mode Recheck` uses existing captures and can regenerate tracked evidence. `Resume` and `Release` start live game pairs. Use `-Only` for a focused run. Check for active games or another sweep first. Keep live checks in private games and use isolated profiles.

## Before handing off

- Review the diff for unrelated changes and generated files. Keep installs, maps, archives, binaries, saves, invitations, credentials and raw logs out of Git. Use the ignored `local/` directory for scratch work. Keep dependency notices and checksums intact.
- Report the checks actually run and any untested paths. For gameplay changes include the mission, difficulty, both players' observations and relevant frames. Distinguish static inspection, controlled scenarios, local pairs and separate-PC play.
- A manual build with a blank version produces artifacts. With an explicit release request, run the workflow on `main` with a new version to build and tag a draft. Pushing a version tag directly also creates a draft. Check the packaged downloads before publication.

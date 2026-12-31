# Working on StarCraft Mod Framework

This repository builds a Windows launcher and optional authoring kit for StarCraft and Brood War mods, solo scenarios and two-player campaigns. Both co-op players use the same launcher. The room persists across missions, each PC starts a fresh game process per mission, and the host owns the campaign save.

Start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for architecture, [PLAY.md](PLAY.md) for the player experience and [CONTRIBUTING.md](CONTRIBUTING.md) for reproducing problems and handling reports. Check current code and [docs/AUDIT.md](docs/AUDIT.md) before relying on [past investigations](investigation/README.md).

## Prepare a mod folder for sharing

For Lua gameplay or an overlay, see the [Map Kit walkthrough](custom/scripting/QUICKSTART.md) and [API](custom/scripting/README.md). The matching launcher ships a separate Lua-capable client in `bin/lua`. Build scripts with the matching Map Kit. Never infer permission from a pack or a room invitation. Preserve existing native behavior. Test runtime changes with `cargo test --locked --manifest-path custom/scripting/Cargo.toml` and the relevant local pairs.

For an existing project, follow [the agent checklist](custom/AGENTS.md#share-an-existing-mod-folder) and [the mod guide](custom/MODS.md). Work on copies and keep the original folder intact. Prefer Lua for new gameplay and overlays. For projects that depend on a [separate client](custom/MODS.md#require-a-separate-game-client), preserve the client requirement and keep the binary separate. Each player independently verifies its SHA-256 and approves it in **Developer options…**. Reserve the [Rust example](custom/extensions/README.md) for mechanics outside the Lua API.

1. For a project with sibling `campaign/` and `assets/`, copy those two folders and the optional `assets.json` checksum list into a clean directory. Select the parent folder. Keep the launcher, DLLs, runtime, profiles and game logs out of it. For a manifest project, copy `mod.json`, its referenced maps or campaign and its declared assets.
2. Build the tools with `.\windows\build-custom.ps1 -KitOnly` or use the extracted Map Kit. Run `coop-pack.exe check` on the original and clean folders. Compare the full `campaignSha256` digests, asset counts, player slots and warnings. Packing a ZIP is optional. Confirm checksum failures with the author before updating any asset list.
3. Test with the same mod-capable launcher on both sides. Use **Open folder…** on the shared directory. Verify the displayed pack codes and in-game behavior. From this checkout, [the project audit](windows/README.md#scenario-mod-checks) can run a local pair. For snapshot clients, use the kit's `assets` command to check which files the game opened. Verify legacy directory clients in game. Report any behavior supplied by a separate client that still needs source support.

For older projects with custom graphics, [preview asset repairs](custom/MODS.md#check-and-repair-classic-art) on the original before stripping any client files. Compare the repaired ZIP with its preview and confirm each source map hash is unchanged. Use [the encounter tools](custom/MODS.md#test-a-two-player-encounter) for controlled pairs, trigger records and offline log comparisons. Keep test recipes and raw logs out of distributed projects.

## Build a custom campaign

When the user wants to link existing maps, start with the [two-mission example](custom/AGENTS.md#build-a-custom-campaign). The framework can load custom campaigns independently of the community pack.

1. Work with copies of the requested two-player maps. If a map needs conversion, follow [the adaptation steps](custom/MAP-READINESS.md) first.
2. For a linear campaign, put numbered files such as `01 Signal.scx` and `02 Return.scm` together. Add `01 Signal.easy.scx` if the author supplied an Easy version. For custom order, briefings or branching, write [campaign.json](custom/AGENTS.md#campaign-format-1) in the project folder.
3. Run the kit's [inspection, packaging and verification commands](custom/AGENTS.md#when-asked-to-package-a-map-or-folder). Report mission order, both player slots, any warnings, the ZIP path and pack code.
4. Test the same ZIP with **Open file…** on both clients. Check defeat, retry, every branch and the saved next mission. Say which paths still need live play.

## Find the relevant code

| Task | Start here |
| --- | --- |
| Desktop UI and launcher | `runtime/Window.cs`, `Start.cs`, `Home.cs`, `Match.cs` and `Report.cs` implement the Windows UI. Follow `runtime/launcher.mjs` and `runtime/native.mjs` into `native/src/main.rs`. |
| Hosting, joining and reconnecting | `native/src/channel.rs`, `room.rs`, `network.rs` and `preflight.rs` manage the private connection. `runtime/session.mjs` coordinates both players. [relay/](relay/README.md) contains the Rust game relay. |
| Mods and assets | `custom/pack.mjs`, `mod.mjs` and `rules.mjs` are shared by the player and kit. The game reads snapshots through [coop-session.patch](windows/patches/coop-session.patch). Keep all project-specific code out of the launcher. |
| Mission setup and results | `native/src/maps.rs` and `scenario.rs` verify staged maps and assign slots. `runtime/game.mjs` runs the client. `windows/results.mjs` and `native/src/results.rs` interpret observations. |
| Progression and saves | `native/src/store.rs` owns desktop SQLite transactions. `route/src/` and `route/*.tsv` define reference progression. `native/src/campaign.rs` verifies the route and agreement. `route/session.py` is an offline rehearsal tool. |
| Reference campaign changes | Check [SINGLE-PLAYER.md](docs/SINGLE-PLAYER.md) and [BALANCE.md](docs/BALANCE.md) before changing `runtime/MapTool.cs`, `runtime/Difficulty.cs` or the route tables. Preserve intentional co-op differences. |
| Custom map requests | For “convert my maps to work with this”, follow the [conversion playbook](custom/MAP-READINESS.md). For inspection, campaign format and packaging, use [custom/AGENTS.md](custom/AGENTS.md). |
| Game integration | Maintain the [ShieldBattery patches](windows/patches/) against the revision pinned in `windows/player-build.ps1`. Apply `coop-locators.patch` and `coop-session.patch` in that order. Reserve `coop-views.patch` for camera diagnostics. The [offline probe](investigation/probe/README.md) is separate from the [Windows startup check](windows/probe.mjs). |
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
| Mods and Rust launcher | Run `node --test custom/mod.test.mjs`, `cargo test --locked --manifest-path native/Cargo.toml` and the [packaged checks](windows/README.md#scenario-mod-checks). |
| Desktop UI | Compile with `.\windows\build-ui.ps1`. For behavior, rebuild the affected package and use `.\windows\audit-ui.ps1 -Mode lab` or `-Mode release` with the matching inputs. |
| Route planner | Run `cargo run --locked --manifest-path route/Cargo.toml -- T02 win win` and expect T03. Try `loss loss` and a disagreement too. These are simulated reports. |
| Room, relay or saves | With two prepared copies, use `node windows/desktop-audit.mjs lab reconnect` or the corresponding release check. Compare both roles, retry state and the resumed checkpoint. |
| Reference maps or triggers | Verify the archive with `python route/verify_pack.py PATH_TO_ZIP`. List suites with `node windows/cases.mjs --suites` and select the affected cases in [AUDIT.md](docs/AUDIT.md). Check the visible objective as well as the trigger. |
| Custom maps | `.\windows\build-custom.ps1 -KitOnly` builds the authoring tools independently. After a full preview build, `.\windows\check-custom.ps1` exercises the kit, desktop and loopback room with synthetic outcomes. |
| Player builds | `.\windows\player-build.ps1 -CheckOnly` checks prerequisites. `.\windows\player-build.ps1` builds both x64 downloads. Test the actual packaged copies when changing distribution. |

`.\windows\audit.ps1 -Mode Recheck` uses existing captures and can regenerate tracked evidence. `Resume` and `Release` start live game pairs. Use `-Only` for a focused run. Check for active games or another sweep first. Keep live checks in private games and use isolated profiles.

## Before handing off

- Review the diff for unrelated changes and generated files. Keep installs, maps, archives, binaries, saves, invitations, credentials and raw logs out of Git. Use the ignored `local/` directory for scratch work. Keep dependency notices and checksums intact.
- Keep current guides in `docs/` and reusable audit data in `evidence/`. Group one-off research, reproduction scripts and compact results by topic under [investigation/](investigation/README.md).
- Report the checks actually run and any untested paths. For gameplay changes include the mission, difficulty, both players' observations and relevant frames. Distinguish static inspection, controlled scenarios, local pairs and separate-PC play.
- Merging a PR into `main` automatically publishes the next patch release after the Windows checks and asset verification pass. Verify the branch first with a blank-version manual build. Follow the merge run through publication and confirm the tag and four downloads. Direct pushes to `main` skip publication. For an explicitly requested draft, use a manual version on `main` or push a version tag. See the [release guide](windows/README.md#github-actions).

# Scenario mods and launch architecture

Start with the [mod guide](../custom/MODS.md) to make a project and the [player guide](../PLAY.md) to open one. The [original branch handoff](MODDING-HANDOFF.md) records the design at the start of this change.

## Project identity

[The project reader](../custom/pack.mjs) is shared by the player and kit. It preserves the format 1 campaign digest when a co-op map or campaign has no mod manifest. For a mod, the digest also covers the normalized versioned manifest, the canonical rules and a digest of the asset snapshot. Both clients agree on the complete project, including maps they have yet to play. The co-op code includes the shared game runtime. The APP code covers all files in the build manifest.

A loose map with one human gets a solo manifest in memory. A campaign requires two. In a folder with both manifests, `mod.json` selects the enclosing project. Opening the inner campaign directly still selects the original campaign and its saves.

The player checks the source again before the first mission. On each stage it verifies the original map, applies [typed rule edits](../custom/rules.mjs) to a fresh copy when requested and compares the playable map against the import preview. The last check before setup hashes the actual staged map in Rust. The launcher compares the briefing, map, player order and difficulty again when both players are ready.

## Desktop and game

- [Windows Forms](../runtime/Window.cs) sends local commands to [the worker](../runtime/launcher.mjs). [The native adapter](../runtime/native.mjs) starts the packaged [Rust backend](../native/src/main.rs) with a local JSON request over standard input. Install verification, reference staging, player setup, summary generation and SQLite operations each have a bounded request lifetime.
- [The room backend](../native/src/channel.rs) runs for the lifetime of a private room. It owns the TLS connection, invitations and [connection checks](../native/src/preflight.rs). It verifies the relay endpoint before passing credentials to the local game bridge. The host checks again just before launch. The connection can fall back to the private room if direct UDP is unavailable.
- [The session coordinator](../runtime/session.mjs) handles briefing changes, votes, round IDs, synchronized samples and confirmation. [Rust](../native/src/store.rs) writes the host checkpoint only after a matching decision. A hold retains the attempt. The JavaScript store and room implementations are available to older controlled tests. The desktop selects the native backend and fails if it is missing.
- Node remains required for the Windows worker, custom map import, live session coordination and [game startup](../runtime/game.mjs) through the pinned ShieldBattery add-on and local WebSocket. The solo path uses one user, native transport and a fresh game process. It skips room setup and checkpoint creation. Computer opponents keep their original map slots.
- [The asset reader](../custom/mod.mjs) makes a per-mission file of sorted, lowercase resource names and contents. The [game patch](../coop-session.patch) checks its length, structure and hash before loading the game. Each path refers to a range of those immutable bytes. No lookup takes a filesystem path from an in-game request. A game process without a snapshot uses the ordinary file handler.
- Temporary maps and snapshots live under the session directory. Private game and launcher logs survive cleanup in `GameLogs`. Keep room invitations, local paths and raw game logs out of public reports.

## Extending the framework

Add a rule only when it has a clear map representation or a tested game integration. Cover its bounds, effect on staged bytes, identity, player agreement, cancellation and the next ordinary launch. Use a small project that exercises both the folder and ZIP paths. Never branch on the name of a campaign or assume a custom client's compiled behavior can be recovered from its assets.

The Windows build applies two patches to [a pinned revision](../windows/player-build.ps1). If sustained game changes justify a separate fork, preserve the pin, upstream notices and existing co-op behavior. A replacement for the game-start bridge needs independent live validation before removing Node.

See [Windows checks](../windows/README.md) for the packaged kit, solo, modded co-op, upgrade and connection tests. A local pair cannot establish behavior on separate PCs or prove that every third-party asset is used.

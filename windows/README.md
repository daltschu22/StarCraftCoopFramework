# Windows startup diagnostic

This check uses the actual installed StarCraft executables and a private ShieldBattery debug build. It runs the existing loaded-image analysis, waits for the diagnostic log to flush and exits **before** the game adapter installs its gameplay hooks or connects to a match. It does not open a lobby, sign into Battle.net, load a mission or use a solo save.

## Build

The expected checkout is `..\ShieldBattery-coop-dev` at `a8fc361d18ae3c10fad631b82c830fbba11fc7b6`. See [HANDOFF.md](../HANDOFF.md) for the fresh checkout commands. Apply [coop-locators.patch](../coop-locators.patch) there once. The script checks the pin and that Git can reverse the patch.

Use x64 Node 24, Git, Rust stable MSVC with rustfmt and both Windows MSVC targets, plus Visual C++ and a Windows SDK. On a fresh machine follow the [pinned setup guide](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/docs/GETTING_STARTED.md). The existing PC also has a project-local toolchain under the ignored `local` directory. The scripts pick that up if present. No binaries, user configuration or game files ship with this repository.

From the co-op project root in PowerShell, run the following. Omit `-Offline` for the initial Cargo fetch.

```powershell
.\windows\build.ps1 -Offline
node .\windows\probe.mjs x86_64 x86
```

The build uses the upstream `game/gates.mjs` formatting and debug build steps. Both builds run through `game/build.bat` to refresh `game/dist`. Pass `-FullChecks` for upstream's extra Clippy and test gates. The script defaults to three compiler jobs and disables debug symbols to limit memory pressure. To work on the planner in this shell, run `. .\windows\env.ps1`.

## Probe

Close any running game first. Pass either architecture alone or both in sequence. The runner verifies the installed executable digest against [identity.json](../evidence/identity.json), the unchanged upstream startup helper and that the debug DLL in `dist` matches the build artifact with both diagnostic markers. A changed game requires a compatibility check. The path is fixed to `C:\Program Files (x86)\StarCraft`.

The runner uses the same native launch package as the [pinned app](https://github.com/ShieldBattery/ShieldBattery/blob/a8fc361d18ae3c10fad631b82c830fbba11fc7b6/app/game/native/process/index.ts). On first use it downloads that package from npm and checks the SHA-512 recorded in the pinned app lockfile. It sets `SB_COOP_PROBE=1` and `SB_COOP_PROBE_ONLY=1` for its own launches. Only the debug build honors the second flag. For normal private development sessions, set only `SB_COOP_PROBE=1` in the app environment.

Each launch gets its own temporary data directory. The runner looks for one startup and exactly 32 distinct, known records with matching build and bitness. It replaces `evidence/loaded-13515-<arch>.tsv` only after validation and a clean exit. Failure leaves any previous evidence intact. Only the build, bitness, query name and Boolean go into the file. The runner removes its temporary logs. Never commit full client logs or crash dumps.

An unresolved query rules out relying on that lookup. A resolved query still needs a behavior check before using it for transitions. The startup probe cannot tell whether a map executes a particular trigger in multiplayer.

# Windows handoff

## What we are building

The goal is native-feeling two-player co-op for the six StarCraft 1 and Brood War episodes on PC. The user wants to change how the client handles the campaign itself. The existing co-op pack provides a useful starting point. The user had not played the latest update when we inspected it, so the pack findings are file analysis, not playtest feedback.

The proposed first implementation keeps the pack's two human commanders and mission scripts while a private ShieldBattery development build handles progression. Preserve both players across victories, retries, briefings and changes of slot. Longer term, investigate shared command of one army on original single-player missions. That is a separate experiment. Team Melee and Use Map Settings have different player setup and command routing.

## Windows progress

The local installation at `C:\Program Files (x86)\StarCraft` matches both recorded build 13515 executable hashes. The latest pack in Downloads matches the archive SHA-256 and all 78 map digests. The pinned sibling checkout already has the current patch. Use [windows/README.md](windows/README.md) to rebuild or repeat the probe. Rust 1.101.0, MSVC 14.44 and SDK 10.0.26100.0 live under ignored `local/` on this PC. No global PATH change is required.

The x86 and x64 debug game DLLs passed the upstream format and build steps. Both startup-only runs returned 32 of 32 hits. This covers the loaded-image analysis only. The Electron launcher, online services and live campaign progression are separate. The [local session coordinator](route/README.md) stages only verified maps and saves both manual reports and the next mission in SQLite. The prior Linux notes below are historical.

## Earlier Linux handoff

- Previous work ran offline on Linux. The Windows PC has the Battle.net install that supplied both executable folders. Check it locally in case Battle.net has updated. The project targets modern StarCraft Remastered, including Brood War. No original CD images or 1.16.1 installation are needed.
- Both supplied Windows executables reported 1.23.10.13515. The on-disk probe located six campaign lists with 79 matching nonterminal rows in each executable. The proposed split into 64 mission rows and 15 interludes is an inference. The other 31 lookup queries were unresolved on disk. The loaded client is the next source of evidence.
- The patch applied and reversed cleanly against the two pinned source files. The patched analysis crate compiled on Linux. A separate caller exercised the logging block, with 32 lines enabled and zero disabled. There is no full Windows build, live trace, or playable co-op client yet. The game files have not been changed.
- All 78 map digests in v1.2.3.35 matched. The 100 simulated planner runs produced 94 advances and six endings. The planner consumes simulated action IDs. It has no live trigger feed, networking, checkpoint storage, or user interface in StarCraft.
- The user wants a practical continuation on Windows. Avoid redoing the earlier audit and do not add unit tests unless requested. Keep unrelated home infrastructure work separate.

## Reproduce from a fresh checkout

Use a normal local Windows checkout. Verify the installed game version and compare SHA-256 values against [identity.json](evidence/identity.json). If the build changed, record the difference and recheck compatibility before relying on the earlier table. Inspect Git, Rust/Cargo, Visual Studio C++ tools and the prerequisites in the pinned ShieldBattery documentation. The following PowerShell is for a fresh sibling directory, from this repo's root.

~~~powershell
$pin = 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6'
$patch = (Resolve-Path .\coop-locators.patch).Path
git clone --filter=blob:none --no-checkout https://github.com/ShieldBattery/ShieldBattery.git ..\ShieldBattery-coop-dev
git -C ..\ShieldBattery-coop-dev checkout --detach $pin
git -C ..\ShieldBattery-coop-dev apply --check $patch
~~~

Only after a successful check, apply the patch in that separate checkout and follow [BUILD-13515.md](BUILD-13515.md) and the [pinned upstream instructions](https://github.com/ShieldBattery/ShieldBattery/tree/a8fc361d18ae3c10fad631b82c830fbba11fc7b6) to build the Windows client. Set `$env:SB_COOP_PROBE = '1'` before launching the development client in a private session. Setting it before launching stock Battle.net by itself will not run the diagnostic.

Record which of the 32 SC1_COOP_LOCATOR queries resolve after startup, particularly player mappings, trigger actions, dialogs and map initialization. Save only the build, architecture, query names and booleans. Full logs can contain unrelated personal data. A hit is a candidate, not proof that the corresponding behavior works. If startup stops before reporting, find the first build or initialization error. Keep solo campaign saves separate and avoid public matches with development builds.

## First playable target

1. In a private session, finish Backwater Station and move to Desperate Alliance. Preserve the players' identities as the slots move from P1/P2 to P2/P3. Verify both clients see the right briefing and starting state. For an initial prototype allow a fresh match process between missions. Existing ShieldBattery match state has a single-match lifetime.
2. Verify both clients see the committed decision for Brood War Zerg 3. A 2/1 ownership split must select G, while 1/2 must select H. The pack has 21 splits. Preserve exact ownership. If the two clients disagree, keep the last checkpoint and hold the transition.
3. Check both Terran 5 outcomes and the Zerg bonus mission. Verify whether the multiplayer game actually runs Set Next Scenario before treating it as a signal. Never advance on a missing signal. Shared control of original missions and an uninterrupted single-process transition are later design questions.

## Local inputs

No game assets or map archives are stored here. The planner and the initial startup investigation do not require another upload. When verifying the pack, keep the original download outside Git and use `py -3 route/verify_pack.py PATH_TO_ZIP`. The catalog targets the following release.

| Archive | SHA-256 |
| --- | --- |
| CoopCampaign_v1.2.3.35.zip | `977e0364b308d15e4b213a360f4a59dadd8552799a814d85f75e9d4a921e2953` |
| CoopCampaign_v1.2.2.zip, earlier comparison only | `3ffdd99abf22c6048239173deaf3c1d9ca4eba134762686d59b306234b3ce294` |

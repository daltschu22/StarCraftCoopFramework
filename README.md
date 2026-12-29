# StarCraft Campaign Co-op

Play all six StarCraft and Brood War episodes with a friend in a private Windows game. Each player commands their own units. The host picks a starting mission, sends one invitation and can continue or retry from the same room.

**[Player guide](PLAY.md)** · **[Build from source](windows/README.md)** · **[Gameplay checks](AUDIT.md)** · **[Solo comparison](SINGLE-PLAYER.md)**

## Play together

Both players need 64-bit Windows, **StarCraft Remastered 1.23.10.13515**, the same launcher build and the [v1.2.3.35 campaign ZIP from ModDB](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). Connect through a trusted private LAN or VPN with IPv4 connectivity.

1. **Open the launcher.** Run the single-file EXE, or extract the launcher ZIP and open `Campaign Co-op.exe`. Leave the separate campaign ZIP in Downloads, still zipped. Choose **Check files**.
2. **Host a campaign.** Select the episode, mission and network. Open a private room, then send the invitation privately to your friend.
3. **Join a friend.** Paste the invitation, check the briefing and choose **Ready to play** on both computers.

A player build includes the runtime. Players do not need developer tools. The GitHub source archive contains code and documentation. Use the [Releases page](https://github.com/daltschu22/starcraft-coop/releases) when a build is published, a matching download from your host, or the [Windows build instructions](windows/README.md#build-player-downloads).

## What to expect

- **78 playable maps across six episodes.** This count includes branch variants and a bonus mission. Your choices determine which ones you see.
- **Co-op campaign progression.** The host saves the next mission when both sides agree. Resume starts at the beginning of the saved mission. A disconnect or conflicting result leaves the checkpoint in place.
- **Voiced briefings and in-game scenes.** The launcher presents mission text and voice cues. StarCraft runs the mission triggers. Both players can opt into [additional solo camera moves](SINGLE-PLAYER.md). Separate movies, interludes and animated briefing portraits are absent.
- **A two-player conversion.** Objectives, enemy forces and available resources can differ from the original campaign. The [balance review](BALANCE.md) explains the tradeoffs.

## Compatibility and testing

This is an unofficial, free [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) fork for private games. Use it separately from Battle.net. The launcher reads your own game and campaign files, verifies their versions and works on temporary mission copies.

The [audit](AUDIT.md) distinguishes untouched map openings, controlled mission sequences and complete two-client results. A [local pair](evidence/room-recovery-13515-x86_64.tsv) has retried T02 and continued into T03 in the same room. Local tests cannot establish connectivity between two separate PCs or the difficulty of a human playthrough.

If an objective stalls, both players can [save a match report](PLAY.md#if-an-objective-seems-stuck). See [how to report a problem](CONTRIBUTING.md) before sharing any diagnostics.

## Project guide

| Area | Where to start |
| --- | --- |
| Desktop app and private rooms | [Launcher](runtime/) · [Local relay](relay/) · [Campaign planner](route/) |
| Build, test and package | [Windows guide](windows/README.md) · [Developer handoff](HANDOFF.md) |
| Mission behavior | [Trigger audit](AUDIT.md) · [Balance](BALANCE.md) · [Evidence](evidence/) |
| Historical research | [Original build study](docs/BUILD-13515.md) · [Offline route preview](docs/route-preview.html) · [Probe](probe/) |

Campaign conversion by **R4Z0R84, TyrZ and Radio_Free_Zerg**. This repository contains no StarCraft installation, campaign maps, movie files or recorded dialogue. Keep third-party notices with the complete launcher distribution.

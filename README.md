# StarCraft 1 co-op campaign

Build a co-op campaign inside StarCraft 1 and Brood War. Two people should be able to start an episode together, watch the briefings, play, retry, and continue without setting up a lobby for every mission.

The [single-player comparison](SINGLE-PLAYER.md) pairs all 78 co-op maps with their installed originals and identifies differences in briefings, camera cues, balance and objectives.

**Current state** — Two local StarCraft clients on build 13515 have [retried T02 and continued to T03](evidence/room-recovery-13515-x86_64.tsv) in one private room. Each launcher reads its own briefing, checks its player slot and compares the simulation with its partner. The [live audit](AUDIT.md) covers trigger sequences, outcomes and interruption handling. The earlier manual checkpoint walkthrough is a separate development tool.

## Playing on Windows

The [two-player guide](PLAY.md) explains how to use the Windows launcher with your own installation and archive. The host chooses the first mission, invites a friend on the same private network and saves the campaign locally. Briefings, updated objectives and results appear in the launcher. This private ShieldBattery fork does not connect to Battle.net.

## Continue on Windows

See the [Windows build and probe guide](windows/README.md), [balance review](BALANCE.md), [checkpoint walkthrough](route/README.md) and [handoff](HANDOFF.md). The [32-bit](evidence/loaded-13515-x86.tsv) and [64-bit](evidence/loaded-13515-x86_64.tsv) results are from the installed game. The earlier [on-disk results](evidence/locators.tsv) are kept for comparison.

After running the paired checks, use `node windows/review.mjs` to create `local/mission-audit.html`. The [mission audit](AUDIT.md#measuring-coverage) lets you choose a map, compare its two commanders and inspect the original trigger records.

Open [report.html](report.html) locally for the earlier interactive walkthrough of 100 simulated transitions. No game installation is needed to view it. With Rust and Cargo installed, try the following from PowerShell at the repository root.

~~~powershell
Start-Process .\report.html
. .\windows\env.ps1
cargo run --offline --locked --manifest-path .\route\Cargo.toml -- T02 win win
cargo run --offline --locked --manifest-path .\route\Cargo.toml -- BZ03 'win,9:175' 'win,9:175'
~~~

## Project files

| Path | Contents |
| --- | --- |
| [PLAY.md](PLAY.md) and [HANDOFF.md](HANDOFF.md) | Player setup and Windows development notes |
| [runtime](runtime/) | Native launcher, private room, briefings, player checks and saved campaigns |
| [windows](windows/) | Build, packaging and paired gameplay exercises |
| [relay](relay/) | Local two-player game relay |
| [BUILD-13515.md](BUILD-13515.md) | Exact versions, evidence, limitations and reproduction steps |
| [route](route/) | Offline Rust planner, 78 map identifiers and 25 branch signals |
| [probe](probe/) and [link_campaign.py](link_campaign.py) | Disk analysis and tentative mission mapping |
| [coop-locators.patch](coop-locators.patch) | Optional diagnostic changes for the pinned ShieldBattery source |
| [coop-session.patch](coop-session.patch) | In-game observer for the two commanders |
| [evidence](evidence/) | Sanitized gameplay results, fingerprints and offline comparisons |
| [docs](docs/) | Earlier audit of the two map releases, CSV comparison and design notes |

The reports and planner are self-contained. Live work uses a local Battle.net StarCraft installation. For the two-player map experiments use [Coop Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) v1.2.3.35. Keep game files, downloads, private configuration and logs outside Git.

# StarCraft 1 co-op campaign

Build a co-op campaign inside StarCraft 1 and Brood War. Two people should be able to start an episode together, watch the briefings, play, retry, and continue without setting up a lobby for every mission.

**Current state** — Two local StarCraft clients can join a private match on build 13515. The [live audit](AUDIT.md) exercises actual mission triggers, compares the two simulations and sends the observed decisions to the Rust planner. The separate checkpoint walkthrough still takes manual reports.

## Continue on Windows

See the [Windows build and probe guide](windows/README.md), [balance review](BALANCE.md), [checkpoint walkthrough](route/README.md) and [handoff](HANDOFF.md). The [32-bit](evidence/loaded-13515-x86.tsv) and [64-bit](evidence/loaded-13515-x86_64.tsv) results are from the installed game. The earlier [on-disk results](evidence/locators.tsv) are kept for comparison.

Open [report.html](report.html) locally for an interactive walkthrough of 100 simulated transitions. No game installation is needed to view it. With Rust and Cargo installed, try the following from PowerShell at the repository root.

~~~powershell
Start-Process .\report.html
. .\windows\env.ps1
cargo run --offline --locked --manifest-path .\route\Cargo.toml -- T02 win win
cargo run --offline --locked --manifest-path .\route\Cargo.toml -- BZ03 'win,9:175' 'win,9:175'
~~~

## Project files

| Path | Contents |
| --- | --- |
| [HANDOFF.md](HANDOFF.md) | Project context and the next Windows session |
| [BUILD-13515.md](BUILD-13515.md) | Exact versions, evidence, limitations and reproduction steps |
| [route](route/) | Offline Rust planner, 78 map identifiers and 25 branch signals |
| [probe](probe/) and [link_campaign.py](link_campaign.py) | Disk analysis and tentative mission mapping |
| [coop-locators.patch](coop-locators.patch) | Optional diagnostic changes for the pinned ShieldBattery source |
| [evidence](evidence/) | Fingerprints, offline lookup results and simulated decisions |
| [docs](docs/) | Earlier audit of the two map releases, CSV comparison and design notes |

The reports and planner are self-contained. Live work uses a local Battle.net StarCraft installation. For the two-player map experiments use [Coop Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) v1.2.3.35. Keep game files, downloads, private configuration and logs outside Git.

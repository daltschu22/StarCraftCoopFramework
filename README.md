# StarCraft 1 co-op campaign

Build a co-op campaign inside StarCraft 1 and Brood War. Two people should be able to start an episode together, watch the briefings, play, retry, and continue without setting up a lobby for every mission.

**Current state** — The offline mission planner runs. A diagnostic patch is ready for a private ShieldBattery development checkout. Live game integration and two-player play are still ahead.

## Continue on Windows

Open this folder as a **local Windows project** in Codex. The [handoff](HANDOFF.md) covers the goal, decisions, evidence and next experiment. Paste this into the new chat.

> Read HANDOFF.md and BUILD-13515.md. Continue the StarCraft 1 co-op project on this Windows PC. Check the installed game build and development tools first, then work through the private ShieldBattery diagnostic milestone. Keep the stock game files untouched.

Open [report.html](report.html) locally for an interactive walkthrough of 100 simulated transitions. No game installation is needed to view it. With Rust and Cargo installed, try the following from PowerShell at the repository root.

~~~powershell
Start-Process .\report.html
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

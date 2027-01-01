# Compare one co-op attempt from two PCs

Each player runs the exporter locally. Only the small JSON files need to change hands. Nothing in these commands starts StarCraft, joins a room, transfers a file or changes a checkpoint.

## Play the same test

1. Use two Windows PCs with the same launcher and corresponding Map Kit. Choose the same trusted two-player pack with **Custom maps & mods → Open file…** on both PCs. Check the pack and **CO-OP** codes, mission, difficulty and slots. **APP** identifies the whole installation and can differ. Review any script or native-client permission separately on each machine. Use a private network or VPN.
2. The host opens a private room and sends the invitation privately. The guest chooses **Join a friend** and **Join private room**. Both click **Ready to play**. Leave the launcher running. Agree on a control and a test change before giving orders.
3. For a [routing trial](README.md), first try normal movement on each side of a narrow crossing. On a fresh attempt use **Route** for the same squads and destinations. Both players should issue orders, including one cancellation and one ordinary movement override. Check which units arrive and whether doors, ramps or opposing units change the route. For a wave test, compare a quiet wave to an active fight. Watch release timing and whether extra reinforcements wait. Keep the attempts separate.
4. Continue through at least two simulation checks, typically frames 240 and 480. Alt+Tab to the launcher to inspect the latest check, both armies and resources. Complete the mission normally where possible. Wait for both clients to return to the room. On each PC use **Save match report…** for this attempt before retrying, changing missions or closing the launcher. A saved report carries an attempt tag and map slots.
5. Open **Logs → Game logs** on each PC. Choose the folder for that UTC time, role and mission. Leave `launcher.log` next to the `logs` directory. Use that directory's original `coop.0.log`. Never mix retries, manual trials or saves from different rooms.

## Export locally

Run PowerShell in the extracted Map Kit. Replace the sample paths with local files. Use a new output filename for every attempt. The original attempt folders are under `%LOCALAPPDATA%\StarCraft Co-op\GameLogs`.

On the host PC, run

```powershell
.\bin\node.exe .\navigation\pair-evidence.mjs export host 'C:\LocalTest\host-attempt\logs\coop.0.log' .\host.json --report 'C:\LocalTest\host.tsv'
```

On the guest PC, run

```powershell
.\bin\node.exe .\navigation\pair-evidence.mjs export guest 'C:\LocalTest\guest-attempt\logs\coop.0.log' .\guest.json --report 'C:\LocalTest\guest.tsv'
```

Check `roleConfirmed` and `tagged`. The exporter checks the role from the adjacent launcher log and cross-checks the TSV's mission, difficulty and army samples with the local client observations. If no tagged TSV exists, omit `--report` on **both** PCs. The logs alone cannot establish a common attempt or room decision. Missing role metadata makes the comparison insufficient.

Keep full logs, the original TSV, replay metadata, invitations, connection details and crash dumps private. Review each JSON before sharing. An export contains the role, optional build and mission metadata, attempt and slot information when supplied, event counts, health flags and digests. It omits raw messages, input coordinates, paths, room and player identities, network addresses and credentials. It is a diagnostic summary. A modified or fabricated file cannot establish who played.

## Compare offline

Put the two exported files on one PC. Keep the host file first.

```powershell
.\bin\node.exe .\navigation\pair-evidence.mjs compare .\host.json .\guest.json
```

| Status | Meaning |
| --- | --- |
| `observations-agree` | The exported evidence agrees for the recorded interval. Read `notes` for missing optional evidence. |
| `insufficient` | Check `missing` for a short run, omitted checkpoints, a drop, a script stop or incomplete metadata. Recheck the attempt or repeat the controlled test. |
| `different` | Compare `differences` and check that both files came from the same attempt. Preserve original files locally for investigation. |

`matchingPeriodicStateThrough` is the last consecutive matching 240-frame state sample from the start. The command also compares digests of the full state and trigger streams, script action records, asset receipts and observed result dialogs. Where recorded, `matchingProbes` counts matching debug probes beginning at frame zero. The two PCs can render different graphics. Local drawing is excluded from agreement.

Exit code 0 indicates a completed export or agreement of the selected observations. Code 1 flags insufficient or different evidence. Code 2 means the command or input was invalid. Use one regular log up to 64 MiB, a tagged report up to 16 MiB, and JSON exports up to 2 MiB. If an input is malformed the tool stops without printing its contents.

Only the running room verifies the actual multiplayer result. These summaries cannot establish uninterrupted synchronization, prove a button worked, confirm arrival between samples or measure frame rate. Record visible outcomes on each PC alongside the checkpoint numbers. For local economy and army graphs, open `review/index.html` from the Map Kit with your saved report.

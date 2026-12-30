# Help improve Campaign Co-op

## Report a mission problem

If a mission stalls, use **Save match report…** on each launcher before leaving the room or starting another mission. The [player guide](PLAY.md) explains what the report records.

Include the following in a [new issue](https://github.com/daltschu22/StarCraftModdingFramework/issues/new/choose).

- The mission ID, launcher build code and StarCraft build from both players.
- Who hosted, each assigned player slot, the mission difficulty and whether the briefing showed **Story cameras**.
- The last objective that worked, what each player did next and what each launcher reported.
- The last shared **In sync** frame, if available. Mention any disconnects or retries.
- Whether it happened once or repeats. For a balance report, include each commander's available units and resources at the point the problem arose.

Share only the relevant, reviewed lines of the exported reports. Keep invitations, account information, IP addresses, full profiles, raw logs, game files, maps and downloads private. Redact screenshots before posting. If a problem could expose a private room or saved data, contact the maintainer privately before sharing details.

For a local comparison with Node 24, keep the two exports under the ignored `local` directory and run the following from the repository root.

```powershell
node windows/compare-reports.mjs .\local\host.tsv .\local\guest.tsv
```

A match through the last shared frame says nothing about later frames. A partial comparison cannot certify a campaign transition.

## Propose a change

1. Read the [Windows guide](windows/README.md) and [handoff](HANDOFF.md). Use the pinned source revision and your own installation.
2. Reproduce the behavior before changing a map rule. Compare both commanders' trigger sequences and the [original solo behavior](SINGLE-PLAYER.md). Preserve deliberate [co-op balance choices](BALANCE.md).
3. Keep changes to playable maps narrow. Validate the exact source digest, expected records and resulting bytes. Test inputs stay in disposable diagnostic copies.
4. Run the [relevant two-client checks](AUDIT.md). Describe the initial state, both players' outcomes, frame numbers, any untested paths and why the change is needed.
5. Review the staged diff for personal details, generated files and unrelated changes. Include reproducible code and compact measurements. Keep executables and private data out of Git.

Game integration changes belong in the patches against ShieldBattery. Build through the upstream gates, keep notices intact and use private games only. The project does not use Battle.net services.

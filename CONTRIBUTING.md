# Help improve StarCraft Mod Framework

## If Windows blocks a download

Leave the file blocked and keep Windows Security enabled. Record the release version, filename, warning text and any detection name in [Protection history](https://support.microsoft.com/en-us/windows/security/windows-security/protection-history-in-the-windows-security-app). Omit personal paths.

The launcher is unsigned. A [SmartScreen reputation warning](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) can appear even when a scan reports no threats. A named malware detection needs investigation. If you can safely read the file, compare its SHA-256 with the same release's `Checksums-<version>.txt`. A match identifies the file but cannot establish that it is safe.

Maintainers can submit the affected public release file for [Microsoft analysis](https://www.microsoft.com/en-us/wdsi/filesubmission) if they suspect a false positive. Keep private mods, game files and logs out of submissions.

## Report a problem

For a game in progress, use **Save match report…** where available before leaving or starting another mission. If the game never opens, record the step that failed and the exact message. See [setup and troubleshooting](PLAY.md).

Include the following in a [new issue](https://github.com/daltschu22/StarCraftModFramework/issues/new/choose).

- The **APP** code, StarCraft build and mission or map. Say whether you used **Play solo** or a private room.
- For a mod, include its version, pack code, asset count, graphics mode and how you opened it. Selecting the inner campaign skips the mod's assets. Check the [mod guide](custom/MODS.md#test-and-share) for the asset report.
- For co-op, include both **CO-OP** codes, host and guest slots, difficulty, camera setting and last shared **In sync** frame. Mention any disconnects or retries.
- The last working step, what you did next and what each launcher reported.
- Whether it happened once or repeats. For a balance report, include each commander's available units and resources at the point the problem arose.

Share only the relevant, reviewed lines of the exported reports. Keep invitations, account information, IP addresses, full profiles, raw logs, game files, maps and downloads private. Redact screenshots before posting. If a problem could expose a private room or saved data, contact the maintainer privately before sharing details.

For a local comparison with Node 24, keep the two exports under the ignored `local` directory and run the following from the repository root.

```powershell
node windows/compare-reports.mjs .\local\host.tsv .\local\guest.tsv
```

A match through the last shared frame says nothing about later frames. A partial comparison cannot certify a campaign transition.

## Propose a change

1. Read the [Windows guide](windows/README.md) and [architecture](docs/ARCHITECTURE.md). Use the pinned source revision and your own installation.
2. Reproduce the behavior before changing a map rule. Compare both commanders' trigger sequences and the [original solo behavior](docs/SINGLE-PLAYER.md). Preserve deliberate [co-op balance choices](docs/BALANCE.md).
3. Keep changes to playable maps narrow. Validate the exact source digest, expected records and resulting bytes. Test inputs stay in disposable diagnostic copies.
4. Run the relevant [scenario checks](windows/README.md#scenario-mod-checks) or [co-op cases](docs/AUDIT.md). Describe the initial state, outcomes, frame numbers, untested paths and why the change is needed.
5. Review the staged diff for personal details, generated files and unrelated changes. Include reproducible code and compact measurements. Keep executables and private data out of Git.

Game integration changes belong in the patches against ShieldBattery. Build through the upstream gates, keep notices intact and use private games only. The project does not use Battle.net services.

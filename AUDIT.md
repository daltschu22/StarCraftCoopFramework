# Co-op behavior audit

The audit uses two actual StarCraft processes and the pack in your Downloads directory. It checks both network identities, the human map slots, the two-way alliance, the simulation hash and timer every 240 frames, and all observed changes in human-owned trigger records and shared state. On a mission ending it also checks the game's results, both local dialogs and the decision from the Rust planner.

The first [13-case run on build 13515, x64](evidence/core-13515-x86_64.tsv) passed. Eight cases advanced, three retried and two held the current mission as intended. Each `roles` entry counts changes in the first and second commander's original records. Results 3 and 2 are victory and defeat. The two holds reproduce mixed results under controlled timing conditions.

## Run a case

Follow [the Windows build guide](windows/README.md) for both patches, the game DLLs, the Rust route planner and the loopback relay. Run from PowerShell with StarCraft closed.

```powershell
.\windows\get-stormlib.ps1
python windows/inventory.py
node windows/pair.mjs T02 x86_64 480
node windows/pair.mjs T02 x86_64 240 loss
node windows/pair.mjs T02 x86_64 240 win
node windows/pair.mjs BZ03 x86_64 240 BZ04g
node windows/pair.mjs BZ03 x86_64 240 under-fire
```

When the fourth argument is omitted the runner plays an opening on the unmodified map. With a case name it makes an isolated diagnostic map for each client, checks both variants match, then plays until the game reports its result. The diagnostic sets up a situation such as losing a hero or reaching a timer boundary. It cannot insert victory, defeat, display-text or set-next-scenario actions. Every original trigger must be present byte for byte in its original order. Both copies are removed on exit. Diagnostic runs never update a campaign save.

## What counts as a pass

| Exercise | Required behavior |
| --- | --- |
| T02 loss and win | Both commanders reach the loss or win sequence, finish its waits, see the corresponding dialog and agree to retry or advance to T03. |
| T03 | Survive the shortened countdown, then separately lose each commander's buildings. Check both commanders on each run. |
| BT04 | Destroy the labs or silos. Check the individual destruction rules, both decision records and the BT05a or BT05b route. |
| BZ03 | Start with a known split of infested centers. No choice at 19,999 minerals. At 20,000 verify ownership and progress beyond the original decision on both roles. Stable inputs protect just the pre-placed test centers during the speech. |
| BZ09 | The default filename is present at startup. The countdown rule, the specific completed choice and the in-game destination must agree. Both commanders must win. |
| Negative cases | With the BZ03 centers under fire, check that competing decisions hold. With a BZ09 switch deliberately set between players' turns, a split result must also hold. |

The negative cases deliberately create timing hazards. A failure in one of these setups is evidence about that situation. It does not establish how frequently it occurs in ordinary play. Collect per-step diagnostic output locally with `$env:COOP_VERBOSE = '1'`. Full game logs and secrets stay outside the repository.

## Sweeps

Run one suite at a time, e.g. `node windows/sweep.mjs core x86_64`. The runner closes both of its games before starting another pair.

| Suite | Scope |
| --- | --- |
| `core` | 13 progression, retry and disagreement exercises |
| `quick` | Four representative cases for the other architecture |
| `splits` | All 21 possible BZ03 ownership variants |
| `openings` | All 78 unmodified missions, including the center counts in the next maps |
| `victories` | A controlled win on each of the 75 non-branch maps |
| `defeats` | A controlled loss on every map |

A suite publishes a sanitized TSV under `evidence/` only when every case passes. Results include the original record numbers with observed activity. A waiting record may be counted before it finishes. Conversely, the engine can free a list immediately on a terminal action. An outcome without a surviving record change is covered by the dialog and result checks only. The inventory, live opening, controlled outcome and ordinary human playthrough each measure different things.

Pass `--resume` after interruption to reuse locally recorded passes with the same game DLL and source map. Run without it after changing an exercise or its criteria. The sweep command never starts a public match, sends a report to a remote service or commits results itself.

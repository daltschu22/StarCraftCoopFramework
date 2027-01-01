# Roster • native unit trial

This Windows x64 experiment targets an independently installed Samase host in a private solo game. It is separate from the two-player framework. Live compatibility and native spawning on build 13515 remain unverified. Use a test profile. Do not use Battle.net. The loader and DLL run with your user permissions.

| Unit ID | Maximum HP | Armor | Source |
| --- | ---: | ---: | --- |
| 0 | 40 | 0 | Stock Marine placed by the map |
| 261 | 120 | 3 | New Dat+ row with Marine graphics and weapons |
| 262 | 90 | 5 | New Dat+ row with Marine graphics and weapons |

The [writer](../author/README.md) preserves stock IDs and skips 228–260. The [solo map](../scenario/README.md) contains only ordinary stock placements and triggers. The [plugin](src/lib.rs) uses the host's [public API](https://github.com/neivv/samase_plugin/blob/c01a88f00b1aaf6286f96940b0f04498cea6c7b7/src/lib.rs) to read the active unit table and player counts, then asks the game to create and finish the two independent types. It never changes a stock Marine's ID. This example does not add a Barracks button, new names, AI production rules or co-op support.

## Build with your own game files

Use PowerShell 7 from the repository root with the [Windows tools](../../../../windows/README.md), x64 Rust, Node 24, Python, the pinned StormLib and your own Crosswind Basin map. Supply a new output folder. The [reader](../stock/README.md) takes the classic table from your local patch archive and uses BrooDat as a fallback. Keep generated maps, game data and binaries outside Git.

```powershell
$install = 'E:\Program Files\StarCraft'
$units = '.\custom\engine\units'
$trial = '.\local\roster-trial'
& "$units\build-roster.ps1" -Install $install -Template '.\local\double-demo\Basin.scx' -Output $trial
node --test "$units\author\units.test.mjs"
python -B "$units\scenario\check.py" '.\local\double-demo\Basin.scx'
```

The [build](../build-roster.ps1) runs the locked Rust tests against the output table, including the pinned `bw_dat` library's own HP, armor and ID lookups. [Test doubles](src/harness.rs) exercise the frame callback, count checks and order calls. The build outputs a DLL, map, data and file hashes. The native plugin remains separate from the data. No loader is bundled.

## Inspect or run

Review the DLL and compare the independently verified SHA-256 with the build record. The [runner](../play-roster.ps1) validates all three files, stages copies in a fresh private folder and names the DLL in [the x64 plugin list](https://github.com/BoneHorror/UEDAIP-Source/blob/98bec33ec2d50c8d34764ccf77ea494255302dc8/samase/plugins64). Prepare-only stops there.

```powershell
& "$units\play-roster.ps1" -Trial $trial -PluginSha256 $approvedPlugin -PrepareOnly
```

Only after separately approving a compatible Samase x64 executable, supply its path and trusted digest. This starts a private game. Use `-Autoplay` for two scripted moves at frame 24 and attacks on the P6 Depot at frame 168. Leave it off to control the units yourself.

```powershell
& "$units\play-roster.ps1" -Trial $trial -PluginSha256 $approvedPlugin `
  -Install $install -Loader $loader -LoaderSha256 $approvedLoader -Autoplay
```

## Evidence to check

1. Look for the printed path to `observations.txt`. A missing file or a file ending with `error` is a failed trial. Registration requires API version 42 or newer, solo non-replay play and the expected Roster locations.
2. Require `coexist frame=2 ids=0,261,262`. The plugin checks the game unit IDs, exact HP, positions and total/completed counts after each creation. It checks that types 5 and 6 stay empty in case a wider ID was truncated to a byte. A failure after the first creation stops further plugin actions. Exit the test game before retrying.
3. Check `unit` and `sample` observations for movement by each ID and decreasing target HP. Verify selection, attack animation, unit details and individual orders in the game. Move the original Marine back to the Command Center after destroying the target to win.

A passing solo run would establish only those exercised behaviors in that host. The [remaining engine integration](../README.md#remaining-work-for-general-unit-support) includes the co-op runtime, production, AI, trigger handling and synchronization.

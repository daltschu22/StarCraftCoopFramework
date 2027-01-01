# Give two Terran allies different armies

Use these [per-player rules](TECH.md) in a **Brood War Use Map Settings** mission with Terran players in physical slots P1 and P2. [Infantry first](doctrines/infantry-first.json) gives P1 infantry and P2 armor. [Armor first](doctrines/armor-first.json) reverses the assignment. The names refer to P1. Check the actual slots on every map and remap all three lists if they change.

| Role | Production | Technology | Starting level / maximum |
| --- | --- | --- | --- |
| Infantry | Firebats (32) and Medics (34) after an Academy. No Goliaths, Siege Tanks or Machine Shops. | Stim Packs (0) ready. Spider Mines and Siege Mode disabled. | Infantry Armor (0) 1/3, Vehicle Plating (1) 0/1 |
| Armor | Goliaths (3) with an Armory and Siege Tanks (5) with a Machine Shop (120). No Firebats or Medics. | Spider Mines (3) ready. Research Tank Siege Mode (5) at the Machine Shop. Stim Packs disabled. | Infantry Armor (0) 0/1, Vehicle Plating (1) 1/3 |

Both sides keep the map's existing Marine, Vulture, worker, economy and air options. Leave the Factory, Academy, Engineering Bay, Armory, supply and gas accessible. The native tech tree still governs requirements, including the Science Facility for later armor upgrades. These settings use existing unit IDs and leave preplaced troops and trigger reinforcements intact.

## Assign roles and swap next mission

Copy the **contents** of a preset into a mission's `rules` object in `campaign.json`. The same rules apply on Regular and Easy. You can also use one preset as `mod.json` → `rules` and put the reverse preset on selected missions. Mission rows override the same slot and ID within each list. Merge any existing rows carefully and describe each role in the briefing.

For example, start with a **copy** of the co-op Crosswind Basin project. In PowerShell 7, run this from the directory containing `doctrines` (`custom` in the checkout). The example assumes the first two missions have no local rules. It also works with just one mission.

```powershell
$path = 'C:\Maps\BasinCopy\campaign.json'
$campaign = Get-Content -Raw $path | ConvertFrom-Json -AsHashtable
$presets = 'infantry-first', 'armor-first'
for ($i = 0; $i -lt [Math]::Min(2, $campaign.missions.Count); $i++) {
    $mission = $campaign.missions[$i]
    if ($mission.Contains('rules')) { throw 'Merge the existing rules by hand.' }
    $mission.rules = Get-Content -Raw ".\doctrines\$($presets[$i]).json" | ConvertFrom-Json -AsHashtable
}
$campaign | ConvertTo-Json -Depth 50 | Set-Content -Encoding utf8NoBOM $path
```

Run `coop-pack.exe check C:\Maps\BasinCopy` in the matching Map Kit. The presets work without scripting. **Crosswind Basin itself needs Lua for its endings.** Use the edited folder as the source for the `coop-pack.exe script` steps in the Crosswind Basin guide, with `rts.lua` and `rts.json`. P6's raids and both commanders' Field aid remain available.

In a private game, verify both players can gather gas and train Marines. Check each Barracks after building an Academy. Have armor attach a Machine Shop, train a Tank and research Siege Mode. Check the armor levels and repeat on Easy and after the swap.

# Co-op balance review

Regular preserves the supplied pack's difficulty. This review checks whether both commanders have useful work and access to the tools their objectives require. A head count alone cannot establish equal fighting power or a fair challenge.

## Easy

Easy uses a temporary copy of the same mission. The [catalog](../route/difficulty.tsv) lists all 78 maps and the five optional camera variations. Rebuild it with `python windows/difficulty.py` using only the verified co-op archive. The Windows map tool independently applies the rules and checks both the resulting scenario and the final map against the catalog.

- On 66 maps, eligible enemy [campaign AI scripts](https://havonz.github.io/SCRMapDocs/epScript-Reference/Constants-Reference/TrgAIScript/) move down one difficulty level within the same race and expansion. The generator verifies that no changed record runs on a human slot. Scripted waves, utility orders and mission-specific scripts keep their original commands.
- On the 12 maps without a generic difficulty script, plus T02, selected initial enemy troops and defenses start at up to 75% health. Units already below that keep their health. The changes leave heroes, civilians, scripted spawns, rescue forces, invulnerable units and shields alone. Regeneration and repairs still work.
- Mineral fields below 1,750 and geysers below 7,500 rise to those amounts only within 12 tiles of an initial player base and outside the same radius of any other side's base. Deposits below 100 stay untouched. BZ03 retains its original economy because its route depends on the mineral bank. Neither level grants starting credits or changes a resource objective.

The approach draws on the comparisons below. It retains every placement and leaves mission conditions, slot assignments, dialogue and outcomes intact. [Scenario field definitions](https://www.starcraftai.com/map-making/chk-format) distinguish starting health and available deposits from scripted bank actions. Playtesting with people is still needed to judge how the two settings feel.

## What the two community alternatives change

The [comparison table](../evidence/addon-comparison.tsv) measures the supplied archives against v1.2.3.35 and the installed English solo scenarios. The launcher needs only the standard pack.

- [Even Easier Mode by Smackstar](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode) keeps both player slots, terrain and normalized briefing words in all 78 files. The AI script IDs change in 66. It removes 1,545 preplaced static defenses across 71 files, increases 874 mineral fields and 199 geysers, and adds no unit placements. Counting the 21 BZ04 variants separately inflates totals. These are file counts, not a typical playthrough.
- [BALANCED by TheHuntress](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) covers the original three episodes plus two unused Terran missions. For the 30 corresponding levels, AI script IDs match 75 of 89 solo actions by count, up from 32 in the standard pack. This includes utility orders and does not establish that the commands run at the same time. The human slot pairs differ on 23 maps and terrain tiles differ on eight. None of the 30 trigger lists match byte for byte after masking AI script IDs.

Changing whole maps would also change the triggers and slots used to confirm campaign progress. Our comparison treats the add-ons as independent references. The two extra missions stay outside the normal campaign route.

### Deposits and starting resources

[Even Easier's resource changes](../evidence/addon-economy.tsv) affect how much is available to mine. All 298 bank actions match the standard maps, including their positions, owners and conditions. Each increased mineral field holds 1,750 and each increased geyser holds 7,500. T07, for example, gains ten richer mineral fields and two richer geysers while retaining the 170-mineral grant per commander.

Of the changed deposits, 768 mineral fields and 72 geysers lie within 12 tiles of a preplaced player base. A further 23 mineral fields and nine geysers are within 12 tiles of a computer base. The rest lie outside those ranges. Distance describes the opening layout only. Bases can change hands and an expansion can benefit either side. The `amounts` columns show old amount, new amount and number of sites, such as `1500>1750x10`.

To repeat the comparison, follow the [solo reader setup](SINGLE-PLAYER.md#repeat-the-comparison), place the original archive under `local/` and the two optional files `EvenEasierMode.zip` and `Starcraft_Co-Op_Campaign.rar` under `local/addons/`. Run `python windows/addons.py` with a Windows `tar.exe` that reads RAR. The script checks both archive hashes and opens one map at a time. It compares enabled AI IDs as multisets and unit placements by owner, type and position. A move counts as a removal and an addition. Only aggregate measurements enter Git.

## Starting layout

The [layout table](../evidence/balance-layout.tsv) covers all 78 files before their scripts run. Each pair is in the same first and second commander order as [maps.tsv](../route/maps.tsv). The 21 versions of BZ04 are separate rows. Counting them as independent missions would overstate patterns in that level.

- 75 files place equal numbers of workers. The exceptions are T07, P10 and BP03.
- 38 use identical counts of every mobile unit type. The other 40 include transport, support and hero differences. P10 and BP06 also pair different races.
- Nine place different numbers of static defenses. T03 gives both commanders five workers, twelve marines, two vultures and three bunkers each. The turret counts are six and nine.
- 28 have at least one difference in unit production rules, ten in upgrades and eight in technology. Rules include unused units and hidden campaign settings. An unequal rule matters if it blocks a required job or leaves one commander without a viable option.

## Cases to check in play

Run `node windows/opening-balance.mjs` to compare the local two-client observations with the static layout. It rechecks both traces, the map digest and the game DLL. Use `--publish` to write the table once every opening is available. The report counts both files and mission groups so the 21 BZ04 variants do not distort the summary.

The start columns use frame 240 of each untouched mission. The handoff columns use the last scheduled opening sample so a scripted landing has time to finish. BZ02 also needs a player order. Its handoff uses the first simultaneous control sample after the SCV is sent to the drones. This explains why P4 has two workers there, including the SCV. The original opening is checked separately. First control is the first 15-second sample showing a worker or mobile unit. It does not prove that every unit accepts orders. The reported differences identify cases to inspect and do not assign a difficulty score.

| Mission | Layout and script findings | What to observe |
| --- | --- | --- |
| T07 | P1 has five SCVs, P8 has four. Only four per side are near their bases. P1 has a separate SCV at the objective item location. Both get 170 minerals in their opening scripts. | Can the item carrier do its job while the other commander can affect the outcome? |
| P10 | The second commander has no pre-placed army or base. Record 1 creates Terran units and structures for P7. | Verify the command center, workers and available production after startup. |
| BP03 | P1 has no base in the placement data. Records 15–18 create combat units on shuttle arrival. Records 44–47 are involved in later base and worker access. | Check the first time P1 can act, then check that the later transfer works. |
| BP06 | P2 starts with probes, P4 with drones. Record 10 explicitly tests for a P2 drone. | Can each commander finish the pickup independently? |
| BZ03 and BZ04 | The two players can earn different numbers of centers. | Preserve the earned allocation and check both roles after the transition. |

## Live checks

The [P10 startup and timing runs](../evidence/intro-13515-x86_64.tsv) confirmed that P7 receives its Terran base. At frame 240 both players have one production base, four workers, 100 minerals and 100 gas. P2 has six mobile units and P7 has fifteen. The tests check the new structures, infantry and hero availability before destroying the target. The introduction change aligns the objectives and speech while preserving those starting counts.

In [the T02 to T03 handoff](../evidence/room-recovery-13515-x86_64.tsv), both games reported the same T03 start at frame 240. Each commander had 250 minerals, zero gas, five workers, one base and 14 mobile units. Static defenses were 9 and 12. The single availability difference was unit 30, the deployed Siege Tank. Both roles disable the trainable tank (unit 5) and Siege Mode research. The different flag therefore gives no ordinary tank production advantage in this mission.

The [paired economy runs](../evidence/economy-13515-x86_64.tsv) exercise all three unequal worker placements. On T07 both roles receive 170 minerals. The fifth SCV starts at the carrier site. An early handoff started the win sequence before the hero fell, and both players won. Moving the escort away and leaving the carrier in place produced two defeats. Sending the escort to the carrier and relocating the hero to safety allowed a later delivery with no death sequence.

On BP03 the first commander received eight dragoons by frame 695. The diagnostic protected the dragoons and ordered them to attack. After the fight the game transferred a base by frame 1,315 and supplied at least four probes by frame 1,611. The partner began with six probes and a base. Both players completed extraction. This verifies access to the later economy under those conditions. Counting the initial zero as a permanent loss of income would miss the transfer.

The unmodified T08 opening began with no controllable troops at frame 240. At frame 480 each commander had a base and the mobile counts were two and three. By frame 960 both had three SCVs and the mobile counts had risen to eight and nine. The original dropship triggers gave both sides the same number of workers. The earlier count of 19 for P1 consisted entirely of revealers.

### Reinforcements and attack order

On BP05 both squads started with eight mobile units. Clearing the five generators in forward and reverse order produced the same four reinforcement totals for each commander. The [gameplay check](../windows/checks.mjs) reads the army counts on the frame the original grant finishes and also requires the companion's scene to finish.

| Grant record | Frame | P1 mobile units | P2 mobile units |
| --- | --- | --- | --- |
| 30 | 940 | 12 | 12 |
| 31 | 1,320 | 19 | 19 |
| 32 | 1,953 | 26 | 26 |
| 33 | 2,617 | 37 | 37 |

BZ10 shows why starting counts need context. Both runs began with 13 mobile units and five workers per player. At 165 game seconds the Terran-first run had two and 13 mobile units for P4 and P5. The Protoss-first run had 12 and five. These exercises protected buildings and removed enemy production one faction at a time. The side under heavier pressure changed with the order. Both teams won, so the difference alone gives little reason to add troops to one commander.

### Worker ownership

The [ownership review](../evidence/worker-gates.tsv) found three positive worker or production base conditions that name a human slot of a different race. BZ02 explicitly supplies the required SCV to P4 in record 40. The BP06 condition names P2 for a drone, with no direct grant. This scan looks for named slots, unit creation and transfers. A scripted pickup, rescue or other source of units can make a flagged case work.

[Both BP06 pickup tests](../evidence/pickup-13515-x86_64.tsv) passed on the original rules. A P2 probe entering the beacon ran record 9. A P4 drone entered the same beacon at frame 343. The crystal left the location at frame 374, which ran record 11. Record 10 ran in neither case. Both players won and advanced to BP07 in each run. The diagnostic protected the team and moved one worker to the beacon each time. The original game handled the pickup, mission switches and victory.

In BZ02 the original opening gives the SCV to P4 after the battle. With no orders, P1 still had no workers at three game minutes. In the [rescue runs](../evidence/emitter-13515-x86_64.tsv) the diagnostic protected the SCV and issued a move order to the drone pen west of the landing site. Record 70 gave one drone to each player, then record 45 supplied 850 minerals and 200 gas to each. The launcher shows this first order to both players and clears it once P1 has a worker. It issues no orders for the players. Both the original and corrected scenarios reached the same 11 checkpoints at matching frames. The [timing change](AUDIT.md#bz02-rescue-timing) affects the ending after the target is destroyed.

In the [full defense](../evidence/defense-13515-x86_64.tsv), the first drop below 14 mobile units appeared at 195 seconds for P2 and 75 seconds for P3. P3 had no mobile units left by 195 seconds. P2 reached zero at 1,680 seconds. Both had lost all workers by 435 seconds. Samples are 15 game seconds apart. The test issued no player orders and protected buildings, which can change what attackers target. These results flag the opening pressure on P3 for an ordinary playthrough. They cannot establish a fair turret count or win rate.

Use `node windows/pressure.mjs` with the paired defense captures to inspect the first sampled loss of each unit group. The script requires matching source and scenario digests, the same game DLL and full agreement between the two traces. Use `--publish` after both the full-clock and unmodified idle runs.

## Method

Run `python windows/balance.py` after preparing [StormLib and the pack](../windows/README.md#live-trigger-evidence). The reader verifies both the archive member and scenario digest. It reads unit placement and the per-player overrides and defaults described by the [CHK format reference](https://www.starcraftai.com/map-making/chk-format). The table uses expansion rules where present. A runtime check is necessary to confirm which limits the game applies.

`near_base`, `patches` and `geysers` use a 12-tile straight-line radius from a command center, hatchery, lair, hive or nexus. A dash means no such building is pre-placed. A nearby resource can be shared or blocked by terrain. The radius is a screening tool. No mineral income is inferred.

Mobile counts include troops, transports, heroes and support units. Both the layout audit and the game observer exclude workers, vehicle turrets, ammunition, mines, spell effects, larvae, eggs, critters and map revealers. This matters on T08 where P1 has three invisible revealers before the scripts run and another sixteen arrive during the introduction. Defenses count bunkers, turrets, photon cannons and the two defensive colony types. Direct grants count actions that name a specific player for unit creation or transfer. Their volume does not measure how often the action runs or how many units it gives.

To judge difficulty, use comparable ordinary playthroughs with roles swapped. Look for idle time, missing tech, a single player doing all mandatory interactions, resource starvation, and whether an enemy wave or deadline can realistically be met. Controlled trigger runs use accelerated or protected setups and cannot answer those questions on their own.

During ordinary play, Alt+Tab to the launcher to see both commanders' latest counts. Use **Save match report…** before the next game starts. Compare the `sample` rows at the same game time and slot across attempts. Swapping which player hosts a new campaign swaps who plays each role. If the same slot consistently falls behind with either player, check its starting army, scripted transfers and attack timings before adjusting difficulty.

# How the co-op campaign differs from solo play

The comparison uses the installed English StarCraft Remastered build 1.23.10.13515 and the unmodified [v1.2.3.35 campaign conversion](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). The launcher applies its own temporary corrections separately. Keep the campaign ZIP intact.

## What changes for two players

| Mission | Solo | Co-op conversion |
| --- | --- | --- |
| T01 | Reach ten marines | Each commander needs ten. Both must meet the requirement. |
| T03 | Hold for 30 game minutes | Same deadline. The placed defenses change from five to nine and twelve. The computers also have more units. |
| P01 | Clear the original target base | Both target factions must lose their buildings. |
| BP02 | Start with four probes and four zealots | Each commander starts with two probes and two zealots. The ambush scales with nearby defenders. See the [case the conversion missed](AUDIT.md#bp02-ambush). |
| BP06 | Pick up the crystal or put the Overmind into remission | The Overmind can recover. A worker still has to get the crystal. The two commanders use different races. |
| BT02 | One player receives the boarding announcements | The second slot owns the 18 ship acknowledgements. Both armies still need their share of the fleet. |
| BT06 | Defeat becomes possible once your base arrives | Defeat checks the team's combined building count. The original landing check watches the computer ally. |
| BT08 | The four medics start the scene that destroys the remaining cerebrates | The co-op pack also transfers surviving troops and defenses to another enemy when a cerebrate falls. |
| BZ03 | One bank of 10,000 minerals, six possible next maps | The trigger checks 20,000 combined. Ownership of each converted center selects one of 21 variants. |
| BZ05 | Six minutes to prepare | Three minutes. The changed briefing and clock agree. This is the only pair with different positive countdown reset values. |

Balance choices in the conversion stay in place. A different army size, a shorter warning or a new win condition can serve a two-player encounter. These observations alone cannot establish whether the challenge feels fair. See [the balance review](BALANCE.md) for the actual handoffs.

## What the launcher fixes

StarCraft runs the mission scripts. The launcher prepares temporary map copies for both players, leaving the installed game and campaign ZIP alone. These six problems appeared with the co-op pack's original rules in controlled games. The links explain how to reproduce them.

| Mission | What could go wrong in the pack | Change on Regular and Easy |
| --- | --- | --- |
| [P07](AUDIT.md#p07-retreat-timing) | One player started the retreat late and lost while the other won. | Check the last enemy Nexus before either player starts the retreat. |
| [P10](AUDIT.md#p10-intro-timing) | One player missed the opening objective. An early attack could split the final result. | Give both players the objective and start their introductions together. |
| [BP02](AUDIT.md#bp02-ambush) | The ambush could stall with two zealots from one player and none from the other. | Use the existing waves for defender combinations the original rules missed. |
| [BT06](AUDIT.md#bt06-landing-and-defeat) | Both players could lose their bases and still be stuck in the mission. | Enable the defeat check when either player gets a building. Defeat still requires both players to lose all buildings. |
| [BT08](AUDIT.md#bt08-medic-evacuation) | Both games could crash when four medics arrived with all three cerebrates alive. | Keep combat transfers and skip them during the closing scene. |
| [BZ02](AUDIT.md#bz02-rescue-timing) | Destroying the psi disrupter during rescue dialogue could give players opposite results. | Drop the one-second wait after destruction so both players win together. |

## Dialogue and camera work

Across the 78 pairings, 74 have the same normalized briefing words, 77 use the same voice filenames in order and all have the same portrait instructions in the source. T01, T06, BP06 and BZ05 have briefing word changes. Timing values often differ by milliseconds. The largest individual briefing time field difference is 346 ms. The launcher presents the pack's text and voice cues. It does not render the original briefing portraits or play the separate movies and interludes.

The pack has 114 active Center View actions for each commander. Solo has 120 across the corresponding comparisons. In 14 pairings at least one solo viewpoint has no exact coordinate match for a commander. Some differences are small shifts. BP02 moves a target by 16 pixels. Other differences matter more. P10 disables both opening camera actions. BP04 disables the arrival camera. BP06 changes the crystal sequence. P08 starts the players at distant bases, so the solo base view would take one player away from their own units.

Four maps have in-game text that does not match one or both commander scripts. P06 changes ambient marine dialogue. BP06 changes the crystal instructions and conclusion. BT02 assigns ship acknowledgements to one player. BZbonus has revised lines. Some sound files and pings also differ. Comparing the written cues cannot tell us whether an audio device played them or a player saw the intended part of a scene.

### Optional story cameras

The launcher enables original camera cues by default in Z04, P01, P10, BP01 and BP04. If either player turns off **Move the camera to story scenes** in **Game settings**, both players use the pack's normal views. In-game dialogue, objectives, army placements and difficulty stay the same.

The [camera measurements](../evidence/camera-targets-13515-x86_64.tsv) compare nine cues per commander with each client's own visible area. Both games had to finish the corresponding record. Within two simulation frames the intended point had to be visible and the viewport had to be centered to within one eight-pixel scroll step, allowing for the edges of the map. All 18 measurements showed a change in position, with the target reached within one frame on each client.

For Z04 and BP04 the test waits for the arrival scene. In P01 it rescues the hero and checks both bases, the seventh worker and the cannon warning. BP01 visits the outpost before the gate and shuttle. P10 checks the introduction under an early attack. These [local tests](../windows/README.md#camera-positions) cover all five changes on the tested display configuration.

## Read the evidence

- [Mission comparisons](../evidence/single-player.tsv) identify the original table index, installed path, both scenario digests and measurements. Triples are solo, first co-op slot, second co-op slot. Computer counts are solo and co-op totals for computer-owned slots, including allies. All unit counts are pre-trigger placements. Terrain differences count changed tile IDs. A palette change alone can affect this number.
- [Scene differences](../evidence/scene-differences.tsv) list every original camera action and any unmatched dialogue, objective, sound filename or ping. Record and action positions are one-based. Blanks mean no unused equal cue remained for that commander. Comparisons use a multiset, so repeated lines count separately. The table does not infer when or whether a trigger fires.
- Briefing words ignore case, punctuation, formatting codes and whitespace. Voice comparisons use the filename without path or extension. Camera and ping matches use the original location center in map pixels. Some locations move at runtime. Conditions, camera visibility, audio content and perceived difficulty need additional checks.
- The installed map table contains 64 scenarios plus a null entry. The co-op set omits the solo tutorial. All other 63 scenarios have at least one match. Match both BT05 branches by suffix. Match BZ04 by the number of owned infested Command Centers, verified against both unit layouts. The 21 ownership splits reuse six solo versions. Never treat the 78 comparisons as 78 independent missions.

## Repeat the comparison

Use the [Windows prerequisites](../windows/README.md). Run these commands from the repository root with 64-bit Python and the MSVC tools available.

~~~powershell
.\windows\build-reference.ps1
python windows/scenes.py 'C:\Program Files (x86)\StarCraft'
~~~

The optional reader builds [CascLib 3.0](https://github.com/ladislav-zezula/CascLib/tree/4971d363e665551ac4142f541e5f2d71f1cda653) under the ignored local directory. It checks the installed executable, reads the local campaign index and resolves the English mission definitions in memory. The [CHK format reference](https://www.starcraftai.com/map-making/chk-format) describes the action IDs. No game content is downloaded or packaged by this comparison.

# Co-op behavior audit

The audit uses two actual StarCraft processes and the campaign ZIP in the ignored `local/` directory. It checks both network identities, the human map slots, the two-way alliance, the simulation hash and timer every 240 frames, and all observed changes in human-owned trigger records and shared state. On a mission ending it also checks the game's results, both local dialogs and the decision from the Rust planner.

The first [13-case run on build 13515, x64](../evidence/core-13515-x86_64.tsv) passed. Eight cases advanced, three retried and two held the current mission as intended. Each `roles` entry counts changes in the first and second commander's original records. Results 3 and 2 are victory and defeat. The two holds reproduce mixed results under controlled timing conditions.

The [80 progression checks](../evidence/progression-13515-x86_64.tsv) now cover shared victories on all 78 maps, including both BT04 and BZ09 outcomes. The [21 BZ03 ownership outcomes](../evidence/splits-13515-x86_64.tsv) bring the branch total to 25 of 25. Each [Korhal variant](../evidence/korhal-13515-x86_64.tsv) continued to BZ05. Those 21 follow-up missions are already in the 80 progression checks. These runs used two local x64 clients and controlled mission setups. They exercise intermediate objectives and endings without measuring human difficulty or connectivity between PCs.

The [original map-size investigation](../investigation/large-maps/README.md) covers 15 solo runs with the earlier client. The [built-in large-map experiment](../investigation/large-maps/CLIENT.md) covers native 512 × 512 movement, minimap camera tracking, building near the far corner, a synchronized detour through 7,223 water obstacles and a controlled pathing failure. It also covers native solo melee with up to seven computer opponents and local Top vs Bottom co-op.

## Run a case

Follow [the Windows build guide](../windows/README.md) for the game patches, the game DLLs, the Rust route planner and the loopback relay. Run from PowerShell with StarCraft closed.

```powershell
.\windows\get-stormlib.ps1
python windows/inventory.py
node windows/pair.mjs T02 x86_64 480
node windows/pair.mjs T02 x86_64 240 loss
node windows/pair.mjs T02 x86_64 240 win
node windows/pair.mjs BZ03 x86_64 240 BZ04g
node windows/pair.mjs BZ03 x86_64 240 under-fire
```

When the fourth argument is omitted the runner plays an opening on the unmodified map. The `idle` case keeps playing the original without orders. Other cases use an isolated diagnostic map for each client, check that both copies match, then play until the game reports its result. The diagnostic sets up a situation such as losing a hero or reaching a timer boundary. It cannot insert victory, defeat, display-text or set-next-scenario actions. It checks every source trigger byte for byte in its original order against the selected baseline. The corrected baselines cover P07 retreat order, P10 startup, BP02 ambushes, BT06 building ownership, BT08 combat transfers and BZ02 rescue timing. Both copies are removed on exit. Diagnostic runs never update a player's campaign save.

If a run stops after synchronization, the runner identifies each client's last observed frame, pending test step, last original trigger change and any dialog. A pending test step can also mean that a test condition was too strict. Check the last original record and its consequences in the retained local failure log before changing a mission.

## What counts as a pass

| Exercise | Required behavior |
| --- | --- |
| T02 loss and win | Both commanders reach the loss or win sequence, finish its waits, see the corresponding dialog and agree to retry or advance to T03. |
| T03 | Survive the shortened countdown, then separately lose each commander's buildings. Check both commanders on each run. |
| BT04 | Destroy the labs or silos. Check the individual destruction rules, both decision records and the BT05a or BT05b route. |
| BZ03 | Hold a known split at 19,999 team minerals. Verify the route and both owners at 20,000, or at the automatic 21,000 grant after the last enemy center falls. Stable inputs protect just the test centers during the speech. |
| BZ09 | The default filename is present at startup. The countdown rule, the specific completed choice and the in-game destination must agree. Both commanders must win. |
| Negative cases | In BZ03 and BZ09, change the shared state between the two players' turns. A split result must hold. |

The negative cases deliberately create timing hazards. A failure in one of these setups is evidence about that situation. It does not establish how frequently it occurs in ordinary play. Collect per-step diagnostic output locally with `$env:COOP_VERBOSE = '1'`. Full game logs and secrets stay outside the repository.

### BP02 ambush

With both starting zealots from one player at the new base and none from the other, the original seven ambush rules leave switch 6 set indefinitely for that split. Both [original trials](../evidence/ambush-13515-x86_64.tsv) built the Nexus at frame 368. The driver verified no ambush at 461 and again at 988. Sending a third zealot from the other player produced ten hydralisks by 1,019. The map could then release its Dark Templar, update both commanders' orders and run the warp gate ending.

The temporary playable map keeps all 44 original records. Three computer rules immediately after record 16 handle unclaimed cases. They reuse the pack's existing waves for a team total of two, three or four-plus local defenders. Every original match clears the gate first. The [static comparison](../evidence/ambush-layout.tsv) checks the old and new selection for all count classes. Five stands for five or more.

The two original splits and one zealot each all produced nine hydralisks at frame 399 with the correction. Both players received two Dark Templar each and advanced to BP03 at 3,269. The [packaged run](../evidence/package-ambush-13515-x86_64.tsv) also reached BP03 from the two-plus-zero split. The test creates a base, protects its defenders and clears the ambush after counting it. The mission itself chooses the wave, supplies the reinforcements and plays the scenes. These runs test the encounter logic without measuring combat difficulty.

### Infested Command Centers

BZ03 record 16 gives each commander 10,500 minerals once no enemy Command Centers remain. Converting all five before the match would start the ending on frame 2. Instead the six five-center exercises leave the final enemy center standing until both games have observed a joint bank of 19,999. The driver then replaces it at its original position with an infested center for the intended commander. Only the original record raises the bank. Both owners must finish record 16 and both players must cross the correct branch marker.

The other 15 ownership splits raise the joint bank from 19,999 to exactly 20,000. All 21 compare the branch at selection with the actual center counts in the unmodified follow-up map. To compare one of each kind, run `node windows/sweep.mjs splits x86_64 --case=BZ03:BZ04g --case=BZ03:BZ04p`.

The packaged room also loads the selected map with both players still connected. BZ04 opened with [two and one](../evidence/package-g-13515-x86_64.tsv) or [one and two](../evidence/package-h-13515-x86_64.tsv) centers for P4 and P8. The [fifth center](../evidence/package-five-13515-x86_64.tsv) took the counts from two each to two and three. The [contested ending](../evidence/package-contested-13515-x86_64.tsv) started with two and one but opened BZ04d with one each. The `opening_centers` column records the first shared sample of each mission.

### Two possible endings start

A transmission can start and still lose the race to a different ending. For BZ03 and BT04 the launcher checks the complete sequence of original record numbers, action positions and frames for each commander if two choices start. Both commanders must see identical sequences, both must cross the **same** campaign marker, and no other marker can be crossed. The competing record must stop before that marker. Both clients must also report victory on the same frame. Missing evidence or conflicting choices preserve the mission. The launcher never edits either map to control the outcome.

In the BZ03 `contested` run the team reached 20,000 at frame 417 with two P4 centers and one P8 center. Both commanders entered record 24. P4 lost one center at frame 440. Both commanders entered record 20 at 448 and only crossed its marker at 623. Victory at 672 therefore selects BZ04d, which has one center each. The launcher checks ownership against the relevant variant at every observed branch transition. The separate `under-fire` exercise changes the bank between turns and produces a split verdict, which cannot advance.

On BT04, destroying only the silos selects BT05b. Destroying both target sets simultaneously, or four game seconds apart in either order, crossed only the labs marker for BT05a. Even when the silos fell first, both games reached record 29's marker at frame 721 and won at 794. The marker in the original script determines the destination. Destruction order alone would predict the wrong mission in this case.

In the evidence tables, `choices` lists commander, record, action cursor and frame. `markers` lists commander, record and frame for the observed campaign actions. A cursor waiting on a speech before that action appears only in `choices`.

### The five-minute boundary

The [six boundary runs](../evidence/boundaries-13515-x86_64.tsv) include two BZ09 rescues with a one-second difference. At frame 312 the test sets the clock to 331 or 330 seconds. The original extraction freezes it at 300 or 299. Only the mission sets the switch for a late rescue. The test checks the frozen countdown through the cutscene, the in-game next scenario and both role markers at frame 3,014. Exactly five minutes reached BZbonus. Four minutes and 59 seconds reached BZ10. Both victories came at frame 3,119.

### Scripted arrivals

Eleven maps have at least one human slot with no workers or troops in the placement data. The original opening check runs through frame 1,920 on T08, P10, BP03, BP04, BT02, BT03, BT06, BT07, BZ05 and BZbonus. It checks for a simultaneous sample with units for both players. T08 also requires the transport sequences for both sides and the workers, bases and troops after landing. BZ02 runs through frame 2,880 and requires an order in a separate run to give the first player units. Other maps run through frame 240. The `first_units_at`, `second_units_at` and `joint_frame` columns give the first matching periodic sample in each case. A unit can arrive between samples.

### Terran objectives

The [four Terran sequences](../evidence/colonies-13515-x86_64.tsv) reached shared victories. T05 transferred both colonies and both squads fought a staged final turret. In T06, one dropship and the hero left the evacuation locked until the second ship arrived. T08 delivered both sets of buildings and workers before the two attacks. T09 kept the allied hive intact and started the swarm only after the second enemy base fell.

The first T05 and T08 exercises ran out of time after a single destruction order. T09 later lost an allied structure. The reruns cleared enemy builders with the targets to prevent reconstruction during the gap between attacks. Those controls apply only to the test copies.

### Alternate routes and failures

The [seven event checks](../evidence/events-13515-x86_64.tsv) include both Z05 routes and all four Z08 results. A west, east or south escape produced the corresponding defeat trigger for both players. Interception followed by the loss of both enemy bases advanced to Z09. In BZ06 both clients observed the original counter update from 30 to zero without skipping a value, then advanced to BZ07.

### Crystal deliveries and rescue scenes

The [Zerg crystal runs](../evidence/crystals-13515-x86_64.tsv) used each commander as the miner in Z09. Both reached Z10 at frame 2,841. After the fourth wave, the driver cleared attackers that had killed the returning drone before the next sample. The fifth wave and the worker carrying the crystal still came from the mission.

An instant delivery in Z10 produced two victories while the second player's objective update was still waiting. The pickup and drop-off are over 5,000 pixels apart. Allowing time for the scene produced both objective updates at frame 1,150, delivery at 1,863 and the shared ending at 2,928.

The [six rescue checks](../evidence/rescues-13515-x86_64.tsv) include two BP04 runs. Both players received four probes. With the test Nexus protected the reunion led to BP05. Exposing it to attack produced two defeats at frame 1,714 and a retry.

The [Brood War Zerg sequences](../evidence/strongholds-13515-x86_64.tsv) include the seven BZ01 hive transfers and a separate hive loss. The victory exercise observed the original last attack. After some enemies stayed out of reach, the test replaced the remaining attackers with a squad beside the hive at frame 4,248. Both clients continued playing before the victory at frame 4,462. BZ08 checked that the target regenerated without the rescued templars, then waited for their return, the transport and the closing encounter before advancing to BZ09.

### Boarding the fleet

In the [BT02 trials](../evidence/boarding-13515-x86_64.tsv), the runner moved pilots to the 18 ships across four sectors. The mission had to transfer each ship exactly once, assign nine to each commander, run the regrouping countdown and finish both speeches. The test checked for the enemy fleet at the rendezvous and let combat start. At 275 game seconds it destroyed one side's fleet to test each ending.

Both players agreed on all 19 sync samples in each run. They received victory and a route to BT03 in one run, and defeat and a retry in the other. Both results came at frame 4,440. These trials check the boarding sequence and result handling. They leave the difficulty of winning the battle to playtesting.

### Defense clocks

Both defenses ran for their full in-game duration. The tests protected the players' buildings, moved the two leaders into the temple and protected the temple after the handoff. They left the countdowns and the original waves alone. These runs check timing and shared victory. They cannot tell us how difficult it is to survive.

| Mission | Game clock | Samples | Final timed trigger on both clients | Both players won |
| --- | --- | --- | --- | --- |
| [T03](../evidence/defense-13515-x86_64.tsv) | 30 minutes | 145 | Frame 28,801 | Frame 29,033 |
| [BP08](../evidence/vigil-13515-x86_64.tsv) | 15 minutes | 86 | Frame 15,425 | Frame 15,883 |

The [T10 timed reinforcement check](../evidence/garrison-13515-x86_64.tsv) kept both enemy command centers intact past the 630-second orders. It confirmed switch 9 was still clear at 1,250 seconds and set after the original 1,260-second deadline with zero command center deaths. That excludes the early destruction shortcut. The test then destroyed the final objective. Both players won at frame 20,244 after 85 matching simulation samples.

From the last opening reset, each sampled countdown matched elapsed game time. Each entry in `clock_cues` gives the trigger record, seconds remaining at the threshold and the two commanders' execution frames. All four T03 cues and seven BP08 cues fired on matching frames within two game seconds of their thresholds.

The [separate T03 shortcut check](../evidence/shortcut-13515-x86_64.tsv) destroyed the enemy hatcheries and drones while more than 26 minutes remained. The defense continued, as expected with the early ending disabled. Only then did the test shorten the wait for extraction.

## Launcher and saves

[The local room audit](../windows/room-audit.mjs) uses the private invitation, actual relay, two installation profiles and separate temporary SQLite databases. Each launcher independently opens the pack, verifies the briefing, checks its in-game mapping and sends simulation samples. At the end, they compare the full shared observation digest, result, terminal frame, and local Rust decisions. Only the host commits a confirmed decision. Interrupting a room before consensus leaves that mission available to retry. Saves are mission checkpoints. They do not include units or mid-mission progress.

### Campaign preview

The [desktop checks](../windows/README.md#scenario-mod-checks) use generated maps and separate disposable profiles. These results are from one Windows PC running StarCraft build 13515 and both extracted copies of the v0.6.0 preview. They do not establish separate-PC or VPN behavior.

| Co-op mission | Difficulty | Both players observed | Host checkpoint |
| --- | --- | --- | --- |
| C01 hub | Easy | P1/P2, branch record 2, victory at frame 312 | C02 Regular |
| C02 west | Regular | P1/P2, 91 minerals each at frame 240, victory at 312 | C01 with west complete |
| C01 after restarting both workers | Regular | P1/P2, zero minerals at frame 240, branch record 3, victory at 312 | C03 Regular |
| C03 east | Regular | P3/P8, zero minerals at frame 240, victory at 312 | Complete |

The guest database had no history. Both briefings listed the same remaining missions.

In the solo story, P3 took the Easy branch to C03 via record 3 at frame 157. P2 won C03 on Regular. After a launcher restart, the player copied the checkpoint into a compatible update. P3 then took record 2 at frame 157 on Regular. P1 lost C02 on Easy and won the retry on Regular. Only four victories committed the Lua counter set at frame 24. The original database retained its two visits, and neither version wrote to the co-op save directory.

A separate scripted co-op run included the guest download. Both clients reported defeat on C01 Regular, a win on C01 Easy and a win on C03 Regular at frame 312 in each game. The first two used P1/P2 and the last used P3/P8. At frame 240 each player had 250 minerals on C01 and 275 on C03. The defeat left saved values unchanged. Only the host committed the winning choices. An interrupted T02 Easy pair reached frame 240, rejected a different guest and resumed with the original guest.

The [synthetic tests](../windows/values.test.mjs) also exercise duplicate victories, retry, interrupted attempts and rejection of stale or incompatible save copies.

### Reliability checks in development

These checks used development builds on one Windows PC. They cover different parts of the result and recovery paths.

| Check | Observation |
| --- | --- |
| [Lua input tests](../custom/scripting/tests/events.rs) | A HUD drew at 512 and 513 impacts and again on the following tick. A reader saw all 512 entries. At 513, two independent runtimes returned the same error before producing a batch, including for a weapon with no matching hits. The packaged checker also identified the injected overflow at frame 20 and the call on line 2. |
| [Live combat on build 13515](../windows/check-script-units.ps1) | Two local clients ran C01 Regular twice with the same starting units. P1 and P2 both recorded a Ghost hit at frame 13, shield damage at 19, a Marine hit at 34 and a kill at 56. Both drew the HUD in the HUD-only run. In each run the players agreed on state at frame 240 and retried at 312. |
| [Room error test](../windows/network.test.mjs) | With two native room processes and simulated game callbacks, a guest reporting `SCRIPT_HIT_LIMIT` gave both players the same error and held BP01 at attempt one. |
| [Windows result confirmation](../runtime/Window.cs) | A controlled window test exercised Cancel and window close with both answers, before and during completion. Staying sent no leave command. A result arriving while the dialog was open remained visible. [Both checkpoint stores](../windows/values.test.mjs) committed once after agreement and preserved the previous choices on early disconnect. |
| [Game bridge](../windows/game.test.mjs) | A simulated client and the generated settings file both kept the 90 FPS limit with audio on and off. |
| [Room transport](../native/src/network.rs) and [relay](../relay/src/main.rs) | Tests covered an unanswered heartbeat, a stalled write, delayed delivery of 80 messages and the close reason, relay task exit and panic, and normal pipe shutdown. The local QUIC checks passed direct and room fallback routes. Stopping the test relay at the BP01 briefing gave both launchers `RELAY_STOPPED`. Both returned to setup and entered a new room at attempt one. |
| [Download and reconnect](../windows/desktop-audit.mjs) | Two preview launchers passed mid-transfer cancellation, clean retry, cached rejoin and fresh consent after a pack change. In a separate live T02 test on build 13515, P1 and P2 switched to Easy and synchronized at frame 240. The guest left. The host recorded one `HOLD`, rejected a different guest and reopened the Easy briefing for the original pair. |

The impact boundary used generated inputs. The timeout tests used a controlled clock. Testing on separate computers and sustained traffic over a slow VPN remains open.

The [download checks](../windows/README.md#check-an-update-without-starting-a-game) passed on a local Windows build with APP code `767e59d48a`. The inventory covered 75 files and all 25 source inputs matched the checkout. All 59 Node tests passed with the fresh package. This build was not published.

### Unit identity and audio buffers

The previous dispatcher checked a unit's current identity against itself and retained attack and kill references across earlier engine calls. The [dispatcher](../custom/scripting/client/dispatch.rs) now resolves the tag captured in the frame snapshot at each call. The [client tests](../custom/scripting/tests/client.rs) simulate a parent removal that frees several linked units and repeat with the same slots occupied by replacements. Dependent requests are skipped. Ordinary moves and kills on remaining units keep their original order. A second test retires a credited attacker between two kills.

The [audio worker](../custom/scripting/client/output.rs) now waits for the Windows [completion callback](https://learn.microsoft.com/en-us/windows/win32/multimedia/wom-done) before unpreparing each submitted header. The worker releases the allocation only after [unprepare](https://learn.microsoft.com/en-us/windows/win32/api/mmeapi/nf-mmeapi-waveoutunprepareheader) succeeds. The callback only signals the worker. A device failure can leave up to two blocks allocated for the remainder of the game process.

On a Windows PC with an output device, run the normal tests and then the device test.

```powershell
cargo test --locked --manifest-path custom/scripting/Cargo.toml
cargo test --locked --manifest-path custom/scripting/Cargo.toml --test client -- --ignored
```

The local device test opened the output four times. Each run mixed two silent clips, stopped one, observed completion, reset two queued blocks twice and dropped the device during playback. Mixer tests use nonzero samples separately. These checks cover device ownership and timing. They do not assess audible quality.

The [live system exercises](../windows/check-script-systems.ps1) ran C01 Regular with a locally built Lua client, two isolated profiles on one Windows PC and game build 13515. P1 and P2 agreed on a single kill and 50 points for P1 at frame 166. At frame 480 both reported minerals 1023 and 15 and one gas each. The linked-slot replacement itself was simulated in the dispatcher test.

In the separate muted audio run, the script overlapped two clips at frame 400, stopped one at 405, replayed it at 410 and started the last clip at 474. Both clients confirmed a device write, the game cue and matching counters at frame 480. P1 logged six starts and one stop. P2 logged seven starts and two stops, including the private line.

### Mod development checks

The [Map Kit check](../windows/check-script-kit.mjs) built the relay example with an extra 8 MiB asset. The first rehearsal copied 8,389,350 asset bytes in 2,438 ms. After a Lua-only edit it copied zero asset bytes in 1,335 ms. These are single local measurements of the development step after import. The exported ZIP matched the second rehearsal. The test also changed an asset without changing its length and corrupted a cached copy to check that neither stale file was reused.

The [offline query test](../custom/scripting/tests/map_queries.rs) selected and summed 3,400 unit IDs on every tick. A release build took 65 ms for 100 ticks and peaked at 10,500 of 50,000 Lua instructions. This measures script execution on generated inputs. Live battle capacity still depends on the game.

Two local Windows clients ran [the relay encounter](../custom/scripting/examples/relay.lua) in C01 Regular on game build 13515 with development APP `36001337f5`. The guest downloaded each pack through the room. Each side approved its own scripts and opened both assets. Both players saw the same events and remained synchronized through frame 960. A test helper clicked the supply button in each game window.

| Pack | Hit | Recovery | Trigger acknowledgment | Supply applied for P1 / P2 | Final gas P1 / P2 |
| --- | --- | --- | --- | --- | --- |
| `feecb38616` | 14 | 27 | 33 | 73 / 88 | 25 / 25 |
| `b52e3f0f1f` after editing the delay | 22 | 39 | 33 | 90 / 82 | 25 / 25 |

All event times are simulation frames. The recovery delay changed from 13 to 17 frames. These runs used two profiles on one PC.

### Barracks production in the experimental client

The [Barracks reports](../evidence/barracks-13515-x86_64.json) cover solo P1 on C01 Regular, x64 build 13515 in HD. The [recipe](../custom/engine/units/author/barracks.json) defines IDs 261 and 262. In the automatic run, both variants and a stock Marine completed in sequence by frame 724. The starting Marine remained alive. The game charged 245 minerals and 65 gas in total and used 7 supply including the starting Marine.

In a separate manual run, both variants rallied to the chosen spot. Individual selections showed 85/85 and 125/125 HP. Canceling an extra 261 in the second queue slot behind a Marine raised the balance from 1,680/1,910 to 1,755/1,935 minerals/gas. A box selection showed all four wireframes. The squad moved east and attacked the enemy supply depot. Its health fell through 405, 320, 230 and 80 HP before it exploded. The health, refund, selection and attack were observed on screen. The report records panel actions and final counts.

All four soldiers were still active at frame 2,400. With the same ZIP and the roster disabled, only the read-only table preview was reported. All three runs ended at their time limits. They cover one private test map on one PC. Campaign results and co-op remain unverified. New units still require the Lua panel. See [the trial instructions](../custom/engine/units/native/README.md#train-units-at-the-barracks) for the controls and known display issues.

### Dustline play checks

Two local v0.4.5 launchers in the [Dustline exercise](../custom/scripting/README.md#build-dustline-outpost) on game build 13515 ran C01 Regular with pack `0e18192b49`. A test helper clicked each board in its own game window. The two players recorded the same frames.

| Player | First job and turn-in | Second job and turn-in | Final minerals |
| --- | --- | --- | --- |
| P1 | Power cell at 310 | Lost convoy at 834 | 150 |
| P2 | Cold signal at 406 | Power cell at 767 | 125 |

Both held the gate through frame 1169 and reported `END` at 1180. In another room the guest downloaded the pack. Both took Power cell and only P1 turned it in before disconnect. The host's frame 744 autosave restored P1's payment and P2's cargo. P2 turned in at frame 20 after restart. Both clients showed 50 minerals and one completed job each at frame 480.

The [offline tests](../custom/scripting/tests/outpost.rs) use P3 and P7. They also check a wrong-slot click, early and repeated claims, an interrupted hold, courier replacement and team defeat. Separate-PC play remains untested.

### Windows release results

#### v0.3.0

The [Windows workflow](https://github.com/daltschu22/StarCraftModFramework/actions/runs/52675520695) built [v0.3.0](https://github.com/daltschu22/StarCraftModFramework/releases/tag/v0.3.0) from `25cebed`. The three downloads matched the SHA-256 list and all four files matched GitHub’s asset digests. The EXE passed first launch, reuse and repair in a disposable profile. The ZIP copies and installed files matched **APP** `1b37aee74e`. The reference campaign **CO-OP** code was `14612605c0`. The Map Kit contained the expected 23 files.

The [extension](../windows/README.md#test-a-native-extension) and [ordinary mod](../windows/README.md#scenario-mod-checks) each ran through the same three games using two local StarCraft processes on build 13515. One player opened a folder and the other its kit ZIP. Both saw the same objective and 75 gas per human at frame 240.

| Mission | Slots | Minerals at frame 240 with the [example](../custom/extensions/README.md) | With the bundled client | Both results at frame 312 |
| --- | --- | --- | --- | --- |
| C01 Regular | P1/P2 | 275 / 250 | 250 / 250 | Defeat, retry |
| C01 Easy | P1/P2 | 275 / 250 | 250 / 250 | Branch 3 to C03 |
| C03 Regular | P3/P8 | 250 / 250 | 250 / 250 | Victory, host save complete |

Both extension clients recorded one P1 supply drop at frame 96 per game. The bonus stayed assigned to P1 when the human slots changed. Both clients confirmed the expected asset snapshot and file reads. The packaged kit and desktop exercises separately checked approval, altered client bytes, mismatched packs, readiness and synthetic outcomes.

- **Upgrade and compatibility** — Returning v0.2.0 players reopened a T02 retry and an interrupted T03. Leaving the briefings preserved identities, settings, both Easy saves and attempt history. A guide-only edit allowed the T02 briefing. A route catalog edit blocked both players before loading. The EXE installation and a ZIP copy agreed on difficulty at the shared briefing.
- **Solo** — P3 beat the P6 computer in a mod. A subsequent plain map had no mod assets. Cancelling left the T02 Easy checkpoint and player settings intact.
- **Reconnect** — T02 Easy P1/P2 synchronized at frame 240 on loopback. After the guest disconnected, the host kept the interrupted attempt, rejected a different guest and reopened the same mission with the original guest.

These checks used disposable profiles on one computer. They leave [separate-PC play](#remaining-two-pc-check) and individual third-party clients for their own tests.

#### v0.2.0

The [Windows workflow](https://github.com/daltschu22/StarCraftModFramework/actions/runs/52664397274) built [v0.2.0](https://github.com/daltschu22/StarCraftModFramework/releases/tag/v0.2.0) from `5ad8dcd`. The downloaded EXE, player ZIP and Map Kit matched the published SHA-256 list. Both ZIP extractions and the EXE installation verified as **APP** `f0ad24f5e0` and **CO-OP** `e3d2e003d7` for the reference campaigns. Custom packs have their own CO-OP codes.

The [scenario checks](../windows/README.md#scenario-mod-checks) used disposable profiles on one PC with the published player and Map Kit.

- **Solo** — P3 beat a P6 computer in a mod. The next plain map had no mod resources. Cancelling left the T02 Easy checkpoint, player identity and settings unchanged.
- **Modded co-op** — One client opened a test folder and the other opened its kit ZIP. At frame 240 both clients saw the same objective, 250 minerals and 75 gas per human. P1/P2 lost C01 on Regular, retried on Easy and took branch 3. P3/P8 finished C03 on Regular. Both players agreed on the result at frame 312 in each round. Only the host completed a save.
- **Reconnect** — The players disconnected at frame 240 of T02 Easy. The host retained the attempt, rejected a different guest and resumed the same mission with the original player.
- **Upgrade** — Two [v0.1.4 profiles](../windows/README.md#check-an-update-without-starting-a-game) reopened T02 on Easy and T03 on Regular. Leaving the briefings preserved both prior Easy checkpoints, the players' identities and their settings.
- **Version checks** — A change to the guide affected only APP and the pair reached the T02 briefing. A route catalog change made the packages incompatible. Both launchers reported the version mismatch before loading.

A separate local build from the release source ran the full [Windows UI check](../windows/README.md#portable-release). Both T07 Regular players saw 170 minerals at the first sample, with five workers on P1 and four on P8. Both reported defeat at frame 3,099. Their exports matched across 11 trigger changes and 24 army samples. Changing the retry to Easy cleared both ready votes and retained both reports.

With a private virtual adapter on the same PC, BP01 P3/P7 and T02 Easy P1/P2 synchronized at frame 240. Interrupting T02 preserved the attempt and allowed only the original guest to resume it. These local pairs leave the [separate-PC check](#remaining-two-pc-check) open.

#### v0.1.3

The [v0.1.3 build](https://github.com/daltschu22/StarCraftModFramework/actions/runs/52644985495) shows APP `343cb94323` and CO-OP `9d595a95d7` for the reference campaigns. The public EXE, ZIP and map kit matched the original workflow artifacts byte for byte. All 63 entries in the player manifest matched the ZIP contents. Two local profiles preserved their identities and checkpoint choices through the upgrade from v0.1.2.

With the guest's first direct UDP probe sent to a silent socket, both BP01 clients reached frame 240 through the room. In the separate [recovery run](../evidence/package-recovery-13515-x86_64.tsv) the runner forced the first probe to fail. Both players stayed on the fallback for a Regular T02 defeat at frame 371, an Easy rescue at frame 2,793 and an Easy T03 opening through frame 240. The slots changed from P1/P2 to P2/P3. Both clients checked connectivity before each briefing and launch. All of these runs used one PC.

The installed v0.1.3 EXE and the ZIP copy also ran T07 through the Windows interface. Both saw defeat at frame 2,076 and recorded 11 trigger changes and 16 army samples. On retry, changing to Easy cleared the pending guest vote and retained both reports. In a separate Wi-Fi adapter test, both T02 clients reached frame 240, and only the original guest could resume the Easy checkpoint after disconnecting.

#### Earlier builds and comparisons

The [v0.1.1 downloads](https://github.com/daltschu22/StarCraftModFramework/releases/tag/v0.1.1) use build `10d21a5aee`. All five public files matched the draft checksums. The ZIP and EXE produced identical 62-file installations. The 19-file map kit ran separately. Both native launcher windows received Easy from host setup, then switched to Regular together before either game started.

The [upgrade test](../windows/README.md#check-an-update-without-starting-a-game) used v0.1.0 to create a T02 retry and an interrupted T03 attempt in disposable profiles. On v0.1.1, the original pair reopened the T02 briefing on Easy and selected Regular for T03. Backing out preserved both Easy checkpoints, attempt histories, identities and camera preferences.

In a separate live run, both downloaded clients used a host-only virtual Ethernet adapter on one PC. Both synchronized at frame 240 on T02 Easy. Disconnecting the guest left one saved attempt on hold. The host rejected a different guest and reopened the Easy briefing with the original guest. This exercises the private adapter and relay settings without testing traffic between PCs.

The v0.1.1 and v0.1.3 runs used the authoring kit and two player extractions for a [custom campaign](../evidence/package-custom-13515-x86_64.tsv) in real local games. The host opened a folder and the guest opened the packaged ZIP. Both lost C01 on Regular, retried on Easy and followed trigger 3 to C03. Both players moved from P1/P2 to P3/P8 and the next mission used Regular because it had no Easy variant. Only the host recorded the three attempts and completion.

The v0.1.1 run of the [other branch](../evidence/package-custom-resume-13515-x86_64.tsv) started C01 on Easy and used trigger 2 to reach C02. Both launchers closed after C01. On restart they restored their map choices, then the players swapped the folder and ZIP. The host reopened the saved campaign with a new invitation. Both completed C02 on Regular in P1/P2. The host's history contained both attempts and the correct branch. The guest had no attempts.

Both releases produced the same [78 Regular map pairs](../evidence/package-maps-13515-x86_64.tsv), [five extra camera pairs](../evidence/package-views-13515-x86_64.tsv) and [83 Easy pairs](../evidence/package-easy-13515-x86_64.tsv). The host read the ZIP and the guest used installed maps. A guide-only change allowed the same briefing, while a changed trigger catalog [prevented the room from starting](../evidence/package-compatibility.tsv). Both v0.1.1 windows exported matching reports through the recorded T03 victory at frame 29,033, including 121 sync checks, 40 trigger changes and 240 commander samples.

### Room results

Build `10d21a5aee` from v0.1.1 passed all 30 room plans on one PC. Five plans stopped at the briefing to check map choices and ready votes. The other 25 included 49 game launches per player. The host saved 18 advances, three retries, three episode endings and 25 holds. Of those holds, 22 tested an intentional disconnect just after frame 240 and three protected against conflicting mission results. Each gameplay table includes the exact build digest.

Six additional rooms on Easy exercised all six mission fixes in 11 local games. Both clients reported the same trigger history through each result. The seven controlled outcomes matched the corresponding Regular checks. Four more games checked the next mission through frame 240 before disconnecting. The tests used the release's Easy maps with 54 staged inputs across the seven scenarios.

| Mission check | Regular result frame | Easy result frame | Decision in both modes |
| --- | ---: | ---: | --- |
| [BP02 ambush](../evidence/package-easy-ambush-13515-x86_64.tsv) | 3,269 | 3,269 | Advance to BP03 |
| [P10 introduction and ending](../evidence/package-easy-conflict-13515-x86_64.tsv) | 1,616 | 1,616 | Finish the episode |
| [BZ02 rescue](../evidence/package-easy-emitter-13515-x86_64.tsv) | 2,515 | 2,546 | Advance to BZ03 |
| [BT06 defeat](../evidence/package-easy-landing-13515-x86_64.tsv) | 1,873 | 1,873 | Retry BT06 |
| [BT06 landing](../evidence/package-easy-landing-13515-x86_64.tsv) | 4,121 | 4,127 | Advance to BT07 |
| [BT08 evacuation](../evidence/package-easy-medics-13515-x86_64.tsv) | 4,184 | 4,184 | Finish the episode |
| [P07 retreat](../evidence/package-easy-retreat-13515-x86_64.tsv) | 3,863 | 3,863 | Advance to P08 |

Regular frames come from the paired diagnostic captures. Easy frames come from the packaged rooms. The differences of 31 frames on BZ02 and six on BT06 describe these runs. They do not measure how hard either mission will feel for two players.

The installed v0.1.1 EXE and a ZIP extraction also ran T07 through the Windows interface with an installed map folder and a map archive. Both players saw defeat at frame 1,580. Their reports matched on all 11 trigger changes and 12 army samples. On retry, selecting Easy cleared the guest's pending vote without losing either report. In a separate T02 interruption, the original guest could resume the saved mission on Easy and a different guest could not.

The [development recovery run](../evidence/room-recovery-13515-x86_64.tsv) lost T02, retried without a new invitation, completed a staged rescue, verified the T03 briefing and ran the original T03 with the commanders moving from P1/P2 to P2/P3. The final HOLD is a deliberate guest disconnect. The [opening run](../evidence/room-opening-13515-x86_64.tsv) checks that disconnect on the original T02. These runs use one PC and loopback.

Two extractions of the [GitHub build](https://github.com/daltschu22/StarCraftModFramework/actions/runs/52593757693) also checked [T02](../evidence/package-opening-13515-x86_64.tsv), [P10](../evidence/package-p10-13515-x86_64.tsv), [P07](../evidence/package-p07-13515-x86_64.tsv), [BP02](../evidence/package-bp02-13515-x86_64.tsv) and [BZ02](../evidence/package-bz02-13515-x86_64.tsv) through the first shared army sample. In each case the runner disconnected deliberately and checked that the checkpoint stayed on that mission.

For the development audit, build both debug game DLLs and the release relay and planner, then run the following from PowerShell. The harness can also accept two independently extracted launcher directories after the architecture.

```powershell
node windows/room-audit.mjs briefing
node windows/room-audit.mjs opening x86_64
node windows/room-audit.mjs recovery x86_64
```

The other room plans exercise handoffs through the same session and checkpoint code. To use a pair of extracted builds, substitute `lab` for `release` when testing development copies.

```powershell
$copies = Get-Content -Raw .\local\release-package.json | ConvertFrom-Json
& "$($copies.host)\bin\node.exe" --no-warnings windows/room-audit.mjs latency x86_64 $copies.host $copies.guest
```

| Plans | What they check |
| --- | --- |
| `briefing`, `hostPack`, `guestPack`, `bothViews` | Check both briefings and require two votes for restored cameras |
| `difficulty` | Change P10 difficulty three times, clear ready votes and reject stale votes |
| `opening`, `p10`, `p07`, `bp02`, `bz02` | Start the playable copy, then disconnect deliberately |
| `landing`, `medics`, `ambush` | Retry BT06, finish BT08, and advance from BP02 to BP03 |
| `conflict`, `emitter`, `retreat` | Hold an original split result and replay with the timing change in the same room |
| `recovery` | Change difficulty on a T02 retry, then carry Easy into T03 |
| `staggered` | Alternate who readies first and who leaves the result screen 15 seconds later, then change difficulty on T03 |
| `latency` | Add 28–44 ms in each direction on the guest's game link and drop every 101st datagram in each direction |
| `g`, `h`, `five`, `contested` | Verify the actual BZ04 variant and ownership on the next map |
| `labs`, `silos`, `simultaneous`, `staggeredTargets` | Advance to BT05a or BT05b through separate and overlapping objectives |
| `bonus`, `finale`, `end` | Play through BZbonus, go directly to BZ10, or finish an episode |

The release launched BT05a after [the labs](../evidence/package-labs-13515-x86_64.tsv), [simultaneous targets](../evidence/package-simultaneous-13515-x86_64.tsv) and [overlapping targets with the silos first](../evidence/package-staggeredTargets-13515-x86_64.tsv). The [silos alone](../evidence/package-silos-13515-x86_64.tsv) led to BT05b. Both clients entered BZ10 via [the bonus mission](../evidence/package-bonus-13515-x86_64.tsv) and through [the direct route](../evidence/package-finale-13515-x86_64.tsv). The [T10 ending](../evidence/package-end-13515-x86_64.tsv) closed the episode.

In the [packaged retry](../evidence/package-recovery-13515-x86_64.tsv) both commanders lost T02 on Regular. The host changed the retry to Easy. A rescue on the staged Easy scenario reached T03 and the next briefing kept Easy. In the [staggered run](../evidence/package-staggered-13515-x86_64.tsv) the host kept Regular through both T02 attempts and switched to Easy at the T03 briefing. Both runs check the saved difficulty for each attempt and the current checkpoint. The T03 openings use the playable Easy map without diagnostic triggers.

The [delayed guest link](../windows/guest-link.mjs) works only on loopback. It forwards opaque game traffic with the same initial four-turn buffer used for private LAN connections. The room channel stays local and unmodified. The counters show traffic in both directions. Simulated delay cannot certify a route through a friend's router or firewall. Each room table identifies the exact distribution manifest or development DLL used.

The [two development copies](../evidence/lab-latency-13515-x86_64.tsv) stayed in sync through 192 dropped datagrams on T02, agreed on victory at frame 2,789 and loaded the original T03 in the same room. The guest link dropped another 16 datagrams during the first two T03 samples. A deliberate disconnect after frame 240 left T03 available.

The [v0.1.1 release copies](../evidence/package-latency-13515-x86_64.tsv) agreed on T02 victory at frame 2,793 through 187 dropped datagrams. T03 stayed in sync through another 16 dropped datagrams before the planned disconnect.

The room harness is separate from the launcher. Only the development harness can substitute a diagnostic case after both briefings. The launcher verifies the source map against the catalog, then checks the exact playable file digest immediately before starting the game. The following sections describe the compatibility changes.

### Following a problem during play

Choose **Save match report…** in each launcher's footer before starting another mission. The optional TSV uses the original map slot numbers. Compare `synced` frames first. Find the last `trigger` row for the relevant slot and match its record to [records.tsv](../route/records.tsv). A change in cursor can mean a transmission is still running. Check later frames for another change or a terminal decision. A cursor of 64 signals completion of a non-preserved record. A missing final cursor alone cannot prove that a trigger never fired.

The `sample` rows include the game's elapsed time, countdown, objective index and economy every 240 frames. Sync messages cross the private network and may arrive later than the corresponding local events. Compare by frame and slot, regardless of file order. The optional export records only the most recent attempt. It contains no map text or room credentials. It does not participate in the decision to save.

To check both exports locally, run the following from the repository with Node 24. Use files from the same attempt. The exports omit room IDs, so matching opening frames alone cannot identify an attempt.

```powershell
node windows/compare-reports.mjs "C:\path\host.tsv" "C:\path\guest.tsv"
```

The comparison checks the sequence of sync notices, unit and economy samples, objective IDs, trigger records and cursors. It reports the first difference within each stream. If either report was saved mid-game, the comparison stops at the last shared sync with samples from both commanders. If both sides saw the same final verdict, the comparison includes the remaining triggers through that frame. A shared `HOLD` means the current checkpoint was kept. The comparison reads only the two local files and the project tables.

### Remaining two-PC check

1. Follow the [player setup](../PLAY.md) on two separate PCs using the same release. Start a new T02 campaign on a private LAN or shared VPN. The host should see P1 and the guest P2.
2. Listen to the briefing on each PC, then have the guest ready up first. Switch to Easy on the host. Verify that the vote clears, then ready up together. Confirm that each player can move their own units and see their ally.
3. Play through the rescue and win the mission. Save each report before starting T03. Compare the final frame, difficulty and `NEXT` result. Continue without a new invitation and check that the players move to P2 and P3.
4. Close the room, restart both launchers and resume the same host save with a fresh invitation. T03 should start from the beginning with the last played difficulty. Record the network type and build codes. Keep invitations and full game logs private.

Record where a human pair ran short of resources or lost control of an objective, including the mission, difficulty and time. A controlled trigger run cannot measure how demanding that encounter felt.

## P07 retreat timing

The retreat tests remove each enemy's probes with its Nexuses. In an earlier test the AI built another Nexus between attacks, so the last attack never met the retreat condition. Before confirming the departure, the test now checks that both opponents have lost all Nexuses and probes. These extra steps only run in disposable test maps. The playable campaign keeps the AI's ability to rebuild.

On the original rules, destroying the last enemy Nexus leaves P7 checking the retreat condition in record 5 before record 7 sets switch 0. P8 sees the new flag on the same pass. In the controlled game P8 started the scene at frame 1,192, P7 at 1,217. The final waits began at frames 3,790 and 3,815. At frame 3,863 P8 received victory and P7 received defeat.

The playable copy moves record 7 before record 5. It keeps the contents of all eleven records, including the full retreat scene and the original victory and defeat conditions. The verified pack stays intact. In the [packaged room check](../evidence/package-retreat-13515-x86_64.tsv), the original split held P07. Replaying the same attacks with this ordering started the scene at 1,192 on both sides. Both won at 3,863 and opened P08 in the same room. The last P08 hold is an intentional disconnect after verifying its opening.

## P10 intro timing

In the [four paired runs](../evidence/intro-13515-x86_64.tsv), P7 started the original introduction at frame 2 and P2 at frame 33. Only P7 received the opening objective. Destroying the target during the introduction at 45 game seconds put the final speech on different frames. P2 saw defeat and P7 saw victory. The planner held the checkpoint. The same input at 90 seconds let both players win. This timing exercise shows a reproducible failure mode. It does not measure its frequency in normal play.

The [map reader](../runtime/MapTool.cs) now mirrors the initial objective and start switch for P2 on a temporary P10 copy. It leaves the original records, unit grants, enemy settings and ending conditions intact. It verifies the original map, original scenario, corrected scenario and corrected map. Both launchers compare the resulting file before play. The pack and the installed game stay unchanged. The early and late checks both gave two victories with the same final cue on both clients. The original timing hazard remains a regression check.

The [packaged conflict check](../evidence/package-conflict-13515-x86_64.tsv) held P10 at frame 1,616 with the overlapping sequences. The corrected replay ended the episode at the same frame. The `openings` suite still uses all original maps. Run `node windows/room-audit.mjs p10 x86_64` to check the actual launcher copy, role order and shared objectives before a deliberate disconnect.

## BT06 landing and defeat

The solo map arms defeat when the player first owns a building. The co-op pack checks that **Force 1** has lost its last building in record 9, but record 23 waits for a building owned by **Force 4**. That computer supplies air support. Neither commander belongs to it.

In `story-stranded` both clients saw the landing, workers and dropships. The driver removed the first player's structures at frame 1,532 and the second player's at 1,842. Neither player lost. At frame 2,493 the driver confirmed that both forces had zero structures and the landing switch was still off. Giving only the air support player a Command Center then armed the switch. Both games reported defeat at 2,524.

The temporary playable copy changes the force number in record 23 from 21 to 18, one byte. In `story-loss` both commanders armed defeat at frame 252. With the same transfers and removals they survived the first loss and both lost at 1,873. In `story-ferry` the original escape sequence and ending took both players to BT07 at frame 4,121. None of these exercises writes the mission switch or supplies a verdict.

In the [packaged retry](../evidence/package-landing-13515-x86_64.tsv) both games lost at 1,873, won the retry at 4,121 and reached BT07 in the same room. The guest moved from P7 to P3. The controlled disconnect after frame 240 kept BT07 available.

## BT08 medic evacuation

Both clients crashed twice during the closing scene when four medics reached the beacons with all three cerebrates still alive. The last recorded frame on each client was 1,939. When the driver destroyed the cerebrates first, the original transfers and dialogue worked and both players won at frame 5,324.

The original solo script eliminates the remaining cerebrates during the scene. The co-op pack also transfers surviving troops and defenses to P5 when a flank falls. Records 29 and 30 already skip the corresponding announcements once the fourth beacon is captured. The temporary copy adds that same switch 7 condition to computer transfers 9 and 71. It changes six bytes and keeps the normal combat transfers, AI, transmission timing, reinforcements and victory actions.

In [the paired runs](../evidence/expedition-13515-x86_64.tsv), the commanders alternated deliveries in `story-medics` with all three cerebrates alive. Both reached the meeting and retreat, entered the final wait and won at frame 4,184. The `story-cleared` control retains the original records. In `story-flank` the driver required P5 to reach at least 100 spore colonies after P1 fell, up from 69 on the map. That check passed at frame 571. Both players won at 4,556. All three routes took 2,507 frames from the fourth beacon to victory. The coverage check compares the timing of the signal, reinforcements, meeting, agreement, retreat, exit and victory with the unmodified control.

The [packaged room](../evidence/package-medics-13515-x86_64.tsv) also completed the direct medic route at frame 4,184. Both players agreed on victory and the host saved the end of the episode.

## BZ02 rescue timing

The [emitter runs](../evidence/emitter-13515-x86_64.tsv) let the opening battle and SCV delivery play through. The driver protects the SCV and orders it west. It waits for a drone on each side and the original shared supply rule. It then moves the carrier from pen to pen, checking the individual grants before each move. The real game handles the pickups, the transfers, the dialogue and the ending. These inputs compress a rescue into a short time. They do not measure normal travel time or enemy pressure.

With the original records, destroying the psi disrupter at frame 2,484 during the rescue dialogue sent both players to record 49 at frame 2,515. The same one-second wait finished at different times. At frame 2,674 P1 lost and P4 won. The checkpoint held. Delaying destruction to frame 3,786 let both players win at 3,842.

The playable copy disables just that wait in record 49. It keeps the original requirement of zero enemy psi disrupters, the victory action, both owners and every other trigger. The helper checks both source digests and both resulting digests. The independent diagnostic changes the same flag before adding any steps. The instant ending frees the trigger list before a final cursor can be read. The audit requires a confirmed final rescue with the target still present, the destruction input, a prompt joint victory, two victory dialogs and the BZ03 decision. Removing both armies with the target intact must give two defeats and a retry.

The corrected early and late runs ended in joint victories at frames 2,515 and 3,817. All eleven checkpoints matched the corresponding original run. The loss case retried at 2,515. Run `node windows/sweep.mjs emitter x86_64` to reproduce the five cases.

The [packaged opening](../evidence/package-bz02-13515-x86_64.tsv) verifies the selected map and initial slots. In the [room transition](../evidence/package-emitter-13515-x86_64.tsv) the original split held BZ02. The corrected rescue led to two victories at 2,546 and the original BZ03 with P4 and P8.

## Sweeps

After the [Windows build](../windows/README.md), use the following from PowerShell in the repository root. Close StarCraft before a live run and let each command finish before starting another.

```powershell
.\windows\audit.ps1 -Mode Resume
.\windows\audit.ps1 -Mode Recheck
.\windows\audit.ps1 -Mode Release
.\windows\audit.ps1 -Mode ReleaseEasy
```

- **Resume** runs the x64 gameplay suites and four x86 cases. It reuses matching observations and starts a game pair for each missing, changed or failed case. A full run can take hours.
- **Recheck** verifies the same evidence locally without starting any games. This is the default. A complete pass also publishes the coverage, opening balance, defense pressure and local mission reports.
- **Release** needs the [two packaged copies](../windows/README.md#portable-release) and the T03 full defense capture. It checks the map files, native windows, reports, reconnect behavior and room plans using the release build.
- **ReleaseEasy** checks the six mission fixes on Easy. Use `-Only easy-landing` to repeat just the BT06 defeat, retry and handoff to BT07.

Both Resume and Recheck rebuild the scenario inventory once from the verified maps. Each suite checks the inventory hash before reusing it. This saves a Python startup and a map extraction per cached exercise. The runner still checks the map, game DLL, scenario and both players' observations. Running a suite directly regenerates the scenario hash for each cached exercise.

For a first pass through the campaign, run `.\windows\audit.ps1 -Mode Resume -Pairs 2 -Only 'progression','splits'`. This checks 80 staged paths to shared victory across all 78 maps, including both outcomes of BT04 and BZ09. It also tests the 21 BZ03 ownership splits. Together they cover all 25 branch destinations. Each victory in `progression` must include intermediate objectives. The full audit starts with these cases, then continues with untouched openings, defeats, timing variations and other routes. It reuses matching captures from the first pass.

For the full live audit with two pairs, run `.\windows\audit.ps1 -Mode Resume -Pairs 2`. A direct suite accepts `--jobs=2`. The default is one pair. The runner waits for the first two games to load, estimates the memory needed for another pair and budgets 1.25 GiB in reserve. If memory is tight, it rechecks while the first pair plays. When there is enough memory, up to four games run in two separate loopback rooms. Each game has its own profile and map copy. An unrelated game still blocks startup. Trigger sweeps skip HD textures. Camera checks and release tests keep their usual graphics settings and run one pair at a time.

With two pairs, the x64 suites share one queue. A long defense can run alongside shorter checks from the next suite. Each unique case runs once and each table is published when all its cases pass. Follow progress in `local/sweep-batch-x86_64.log`. Recheck also groups x64 suites together. The four x86 tests always use their own queue.

Use `-Only 'objectives','retreat'` to limit a gameplay run or `-Only 'recovery','latency'` to limit a release run to specific room plans. Partial runs skip the combined reports. The suite names come from `node windows/cases.mjs --suites` and the room plans from `node windows/room-audit.mjs --list`. Keep the local logs private.

Run `node windows/sweep.mjs core x86_64` for one suite. Each worker closes both of its games before starting another pair.

| Suite | Scope |
| --- | --- |
| `progression` | A multi-step victory on each of the 78 maps and both destinations at each of the two story forks |
| `core` | 13 progression, retry and disagreement exercises |
| `journeys` | Seven multi-step runs on T01–T04, including both arrival orders |
| `stories` | Staged objectives in Z01, Z02, P05, BT04 and BZ09 including recovery and expired clocks |
| [`operations`](../evidence/operations-13515-x86_64.tsv) | BP05 reached BP06 in both generator orders. On BT07 both players saw the reactor unlock before winning at frame 9,580. A separate run with a shortened countdown led to a retry at frame 8,479. |
| `pickup` | BP06 crystal beacon, with a lone Zerg drone and a lone Protoss probe in separate games |
| `remission` | BP06 crystal pickup during remission and after the Overmind returns |
| `colonies` | T05 uprising, T06 joint evacuation, T08 staggered landing and T09 target selection |
| `garrison` | T10 timed reinforcements and final objective |
| `emitter` | BZ02 SCV delivery, paired rescues, early and late target destruction and army loss |
| `objectives` | Leader requirements, regeneration, beacon capture, production targets, temple defense and collapse |
| `retreat` | Original and corrected P07, early and late Nexus loss, two leader deaths and the P08 council scene |
| `rescues` | Z04 chrysalis, BP01 shuttle, BP04 artifact and loss, BP07 escape |
| `outposts` | P01 shared rescue, base transfer, probe and cannon scenes, BP01 outpost and gate |
| `ambush` and `defenders` | The original BP02 ambush gap and eleven starting splits on the corrected mission |
| `events` | BZ06 counter, Z05 doors and bypass, Z08 three escape directions and interception |
| `boarding` | BT02 four sectors, 18 pilot and ship transfers, the final fleet and both combat results |
| `expedition` | BT03 landing and hive gate, both BT05 escape variants, [BT06 airlift and defeat](#bt06-landing-and-defeat), [BT08 medic evacuation](#bt08-medic-evacuation) |
| `strongholds` | BZ01 seven hives, BZ05 handoff, BZ08 regeneration and BZbonus beacons |
| `boundaries` | BZ03 exposed buildings, BT04 simultaneous and staggered endings, BZ09 countdown at 300 and 299 |
| `crystals` | Z09 mining by each commander, counterattacks and return, Z10 temple kill and crystal delivery |
| `fronts` | Both Z03 victory conditions, Z07 early alarm, P03 hive and lair counterattacks, BZ03 five destroyed centers |
| `korhal` | All 21 BZ04 variants, inherited centers, Ultralisk attack and kill dialogue, all six orders of eliminating three opponents and the return to BZ05 |
| `escorts` | P02 relief and hero loss, P04 two-hero evacuation, P06 prison rescue, BT01 alliance and agent loss |
| `vigil` | Full BP08 temple clock, with the leaders and buildings protected |
| `defense` | Full T03 mission clock, with the starting buildings protected |
| `idle` | Leave both original commanders idle on T07 and T03 to check natural loss and attack pressure |
| `shortcut` | Clear enemy hatcheries with time remaining and check whether T03 ends early |
| `intro` | Overlap and delayed finish on P10, each with and without the introduction fix |
| `economy` | Scripted army on P10, early delivery, exposed hero and safe delivery on T07, delayed base on BP03 |
| `quick` | Four representative cases for the other architecture |
| `splits` | All 21 possible BZ03 ownership variants |
| `openings` | All 78 unmodified missions, including the center counts in the next maps |
| `victories` | A controlled win on each of the 75 non-branch maps |
| `defeats` | A controlled loss on every map |

A suite publishes a sanitized TSV under `evidence/` only when every case passes. Results include the original record numbers with observed activity. A waiting record may be counted before it finishes. Conversely, the engine can free a list immediately on a terminal action. An outcome without a surviving record change is covered by the dialog and result checks only. The inventory, live opening, controlled outcome and ordinary human playthrough each measure different things.

Pass `--resume` after interruption to reuse locally recorded observations. The game DLL, source map and generated scenario must match. The runner applies the current acceptance criteria to both sets of saved observations. Use `--verify-only` to require those observations for every case without launching a game. Omitting both flags starts fresh games. The sweep command never starts a public match, sends a report to a remote service or commits results itself.

Use `--case=BP06:story-drone-first` with the `pickup` suite to isolate one case. Repeat the option to select several cases from the same suite. These runs keep their captures locally. Only the complete suite writes the public evidence table.

To play while a sweep is running, open the launcher and let the active diagnostic games finish. The next pair waits until you close the newly opened launcher. If the setup window was already open before the sweep started, close it and open it again. A room that is already connected also blocks new tests.

To pause between games manually, create an empty file named `local/pause-sweeps`, or put the name of one suite in the file to pause the queue containing that suite. Wait for the pause message and for all active games to close before using another pair. Remove the file to continue. A build change during a sweep stops that queue to keep captures from different binaries separate. Restart with `--resume` to recheck each case.

## Measuring coverage

Run `node windows/review.mjs` to refresh the offline inspector at `local/mission-audit.html`. The terminal and report count original openings, maps with a multi-step victory, distinct branch destinations and shared defeats separately. Filter to maps still missing a result in each category. These totals use the local x64 diagnostic captures only.

Open the report in a browser, choose a mission and select a check. The time slider compares the two commanders' 15-second samples. The checkpoint list shows when the conditions were met. Expand **Original trigger records** to compare per-player activity. Missing captures stay pending. A case can appear here before its complete suite is ready to publish. Pass `--complete` to require every x64 capture. The report embeds only selected values from verified observations, with no installation paths, maps, identities or connection details.

Run `python windows/inputs.py` to rebuild the [input inventory](../evidence/inputs.tsv). Each row describes one **planned** exercise. A row in this file alone says nothing about whether the game passed. The inventory checks original trigger order and contents, added actions and writes to switches. It checks the specific timing corrections, allows extra destination rectangles only in unused slots and limits initial unit replacements to BZ03 Command Centers. T01 uses empty ground for the barracks. Z01 uses the area near each hatchery for the tutorial. P05 uses the floor by the beacon and tests arrival against the unchanged original rescue area.

An `original` case leaves the entire scenario alone. A `journey` waits for successive in-game conditions and can only write flag numbers unused by the mission. A `condition` case sets up a specific state. The `mission_switches` column identifies shortcuts that write original mission flags. Timer changes and protection are listed separately. No diagnostic action can directly give a victory, defeat or next map. These distinctions matter when assessing the risk of a missed objective halfway through play.

For every short win, loss or branch test that sets a mission switch, publication also requires the same decision in a separate multi-step run that leaves every mission switch to its original producers. The only excluded switch intervention, `BZ09:late-switch`, intentionally forces a split between the commanders. It must hold the checkpoint. The alternate paths still use controlled inputs such as moving a unit to a beacon, protecting a base or shortening a timer. A matching outcome alone cannot prove every optional interaction.

Run `node windows/coverage.mjs` to read published x64 results. The report checks each suite against [the runner's case list](../windows/cases.mjs) and counts distinct cases across overlapping suites. A partial suite does not count. Each case lists changes and completed cursors (64) separately for each commander, using the original record numbers. The controlled disagreement cases are counted as holds and excluded from successful trigger coverage. A changed record might still be waiting. The engine may release the whole list before an immediate victory or defeat action can be observed.

`node windows/coverage.mjs --publish` requires current-format evidence from every listed x64 suite, the same client DLL across suites, matching scenario digests in the inventory, a verified original opening, win and loss for every map, all 25 branch choices and the intentional disagreements. The output lists records with no observed change and records seen for only some assigned owners. The record inventory covers human-owned triggers. A computer-owned switch or transfer needs a separate proof of its effect in the mission.

## Mid-mission checks

[All seven runs on build 13515, x64](../evidence/journeys-13515-x86_64.tsv) passed. Each step in [the journey driver](../windows/journey.py) waits on in-game conditions and a preceding checkpoint. The driver marks progress using switches that no original trigger reads or writes. Its inputs are restricted to the vocabulary in [fixture.py](../windows/fixture.py). A failed check reports the first missing step. The evidence records step names and simulation frames. Progress through the extra steps alone cannot pass a run. The runner also checks the original trigger activity, both players' results and the route.

- T01 rescues the hero, waits for each barracks, then gives only one player ten marines. The other reaches ten later. Both construction messages must run. The test uses two empty regions on a disposable copy for building placement.
- T02 enters the base with one commander, checks the split, reinforcements and outpost, then sends a scout to the infested base. The alternate run changes the leading commander and scout type. The final destruction input waits for contact.
- T03 checks the 1,800-second countdown, warnings at ten, five and one minute, and five evacuation transports. The short run moves the timer just past the long gaps. The full defense run leaves it alone. Protected buildings let the scripts run unattended, so this exercise cannot measure combat difficulty.
- T04 alternates commanders at four security zones and checks the data download, then repeats with the roles reversed.

The [ten story runs](../evidence/stories-13515-x86_64.tsv) passed both ending orders on BT04, two victorious extractions and a timeout on BZ09, and these paths in the earlier episodes.

- P05 trips each of the two approaches in separate runs. After clearing the guards and protecting the rescue party, the hero reaches the original pad at frame 1,286. At 1,614 the test verifies exactly one escort is present. A second escort from the other commander arrives at 1,935. Both orders advance to P06 at 1,960.
- Z01 adds one worker to each hatchery's starting team. After the supply and pool guidance, one commander gets the spawning pool and the other gets the hydralisk den. Both objectives must update before the team can take out the enemy outpost. The test checks the original tutorial sequence and both victory reports at 2,939.
- Z02 rescues the reinforcements and leaves the cargo unguarded. The original warning starts a 120-second clock. On one run both players lose at 2,819. On the other, a returning guard clears the clock, the cooldown finishes and cargo delivery sends both players to Z03 at 1,981.

The [full-clock defense](../evidence/defense-13515-x86_64.tsv) completed all 1,800 game seconds. Both clients agreed on all 121 simulation samples through frame 28,800. The ten-, five- and one-minute checks fired at frames 19,215, 24,027 and 27,848. The runner confirmed five transports at frame 28,872. Both games reported victory at frame 29,033 and selected T04. All original triggers, waves and timer settings were kept. The diagnostic protects the starting buildings against damage.

The [five economy cases](../evidence/economy-13515-x86_64.tsv) check P10 production, the T07 carrier and escort, and the BP03 transfer. On BP03 record 28 requires a clear switch and sets it during the transfer. It must complete exactly once on the first commander's turn. The later extraction runs for both commanders. Treating every shared record as two independent transfers would reject this valid sequence.

## Turn order

`python windows/turn_order.py` looks for shared conditions whose inputs can change between the first and second commander's turns. It follows positive switch prerequisites back from the human victory and defeat records, then compares the first active owner's position for each writer against both evaluations of the reader. The [original pack](../evidence/turn-order.tsv) has 22 candidates on 11 maps. This screen assumes a writer can run for its earliest active owner. Player-specific conditions, queued waits and combat can change the order in a game.

Only four of the readers contain a wait or transmission. The following paired games compare every observed action position and frame for both commanders. The last three exercise defeat with the pack's original rules.

| Scene | First frame for each commander | Outcome |
| --- | --- | --- |
| [P07 retreat](#p07-retreat-timing), record 5 | 1,217 and 1,192 | The pack split the results. The correction started both scenes at 1,192 and both players won. |
| P08 leader loss, record 2 | 926 and 926 | Both players lost at 976. The opening had already finished and the leader was gone. |
| BT07 reactor timeout, record 166 | 8,305 and 8,305 | Both players lost at 8,479 after the orders and countdown. |
| BZbonus hero loss, record 3 | 1,521 and 1,521 | Record 31 required the hero to arrive before the loss could count. Both players lost at 1,571. |

These games check specific timings. In the three aligned defeat runs the switch writer finished before either commander entered the loss scene. The launcher keeps the pack's timing on those maps.

## Switch dependencies

Run `python windows/switch_paths.py` to rebuild [the switch paths](../evidence/switch-paths.tsv) for 233 human victory and defeat records. Of these, 75 depend on at least one switch being set. Starting from cleared switches, the script repeatedly finds enabled producers whose own positive switch conditions could be met. It follows the original records, including computer-owned ones. It ignores timing, turns, combat, other condition types and requirements for switches to remain clear. A possible chain still needs a game test.

One outcome has an unmet positive switch requirement. T03 record 5 requires zero enemy hatcheries, time remaining and switch index 1. The action in record 4 that would set that switch is disabled in v1.2.3.35. The timed evacuation uses record 7 and a different switch. This audit leaves the optional early route disabled.

The [T03 shortcut run](../evidence/shortcut-13515-x86_64.tsv) removed enemy drones and hatcheries to prevent rebuilding. It verified zero hatcheries and a clear switch twice, with over 1,600 seconds left. Neither commander entered record 5. After shortening the remaining clock, both reached record 7, saw victory and advanced to T04. The separate full-clock run leaves enemy production and the clock unchanged.

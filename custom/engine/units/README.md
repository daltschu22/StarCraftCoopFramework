# Extra unit IDs on x64 build 13515

The [native Roster test](native/README.md) spawns up to eight recipe-defined infantry types (261–268) beside a stock Marine in our experimental x64 client. It verifies their raw IDs, HP, counts and completion in a private solo game. It can also order the squad to move and attack. This path uses the framework's own launcher and game client.

The [Barracks test](native/README.md#train-units-at-the-barracks) instead queues one or two new Marine variants alongside normal Marines. Authors set mineral and gas prices, supply and training time in the recipe. Players request new types through a Lua panel on the same private map.

The [Dat+ runtime](runtime/README.md) reads extended data in the experimental Script Kit and co-op client. The [staging command](author/stage.mjs) imports source tables and one mission's settings without loading a Samase plugin. Scripts can use extended death counters and table values. Classic player settings and supported stock spawns are applied in the game. General map placement, scripted creation, training and co-op play remain limited to units 0–227.

The [solo Roster trial](host/README.md) builds an x64 Samase plugin, an [extended unit table](author/README.md) and a [controlled map](scenario/README.md) from local inputs. It asks a compatible host to create IDs 261 and 262 through its native API. Live creation still needs verification. No custom training buttons are installed.

The read-only diagnostic below runs independently of the native test. The standalone plugin cannot be used as the launcher's game client.

## Check the layout and the installed build

Use the repository root, Rust 2024 and the cached dependencies of the [offline probe](../../../investigation/probe/README.md). The second command is optional and reads the installed executable as a file. Both commands keep build products under the ignored local directory.

~~~powershell
. .\windows\env.ps1
.\custom\engine\units\check.ps1
.\custom\engine\units\check.ps1 -Install 'E:\Program Files\StarCraft'
~~~

[The prototype](tables.rs) reads the 19,876-byte classic table into 54 owned, typed columns. It rebases the two building-only fields and the five short voice fields, preserves the eight-byte dimension boxes and keeps the original rows byte-for-byte recoverable. Each new single-body combat row copies a mobile template once and has its own ID, HP and armor. The side tables model availability, total and completed counts, kills, deaths, strength, AI limits and two trigger caches. New side rows begin empty and unavailable. [Six synthetic tests](tests.rs) exercise independent IDs 261 and 262, order and weapon values, stock recovery, player indexing, detection of a late change to any stock player field and rejection of malformed inputs. The prototype does not produce a loadable asset.

The [launcher](../../../runtime/game.mjs) and [check script](check.ps1) pin the same [executable identity](../../../evidence/identity.json). With the 13515 x64 file on disk, the pinned analyzer resolved zero of ten DAT locators and zero of nineteen gameplay queries. It found one buttonset candidate, one unit requirement reference and zero status tables. The DAT patch plan was unavailable. The [existing probe](../../../investigation/probe/README.md) explains why file and loaded-image results can differ.

## Optional loaded-image diagnostic

Only the experimental engine build should apply [probe.patch](probe.patch) to its disposable ShieldBattery source after the scripting patch. The build copies [coverage.rs](coverage.rs) as game/scr-analysis/src/unit_coverage.rs and [live.rs](live.rs) as game/src/bw_scr/unit_preview.rs with tables.rs and tests.rs under game/src/bw_scr/unit_preview/. On x64 build 13515 the explicit environment variable SB_COOP_UNIT_PROBE=1 enables SCMOD_UNITS loaded log lines. Leave the variable unset for ordinary launches. The startup diagnostic queries the existing analyzer and emits counts. It neither applies its plan nor calls any located game routine.

The tables, create, orders, counts and other rows are individual locator hits. The UI row counts candidates and references. If a DAT patch plan is returned, columns counts the distinct original unit fields with references. The side row counts individual extended-array references. The all_tables totals cover all DAT families. None of these counts prove completeness. A release build reports warning collection as unavailable.

### Loaded results on build 13515

In the controlled solo C01 Regular route run (P1, 110-second limit), all ten DAT locators and all nineteen gameplay queries returned hits. The analyzer found one buttonset table, one status table and thirteen unit requirement references. It returned a plan with 2,158 entries across all tables. The 54 unit columns had 757 references and 54 count entries. Wireframe, button and status fields had 2, 3 and 2 references respectively. The release build had no warning data.

| Extended array | Availability | Units | Completed | Kills | Deaths | Strength | AI limits | Trigger units | Trigger completed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| References | 2 | 7 | 14 | 2 | 7 | 7 | 3 | 2 | 5 |

Across all tables there were 10 extended-array call sites, 10 function replacements, 3 group index hooks and 5 group texture hooks. The run measured candidates only. No patches from this plan were applied.

### Frame 1 verification

With the same opt-in flag, setup checks metadata on the 54 unit descriptors already copied for bw_dat. It keeps only layout information. The first non-replay mission frame uses typed getters to collect the classic rows. The private model creates IDs 261 and 262 from the live row 0, with distinct HP and armor. It checks each inherited field, the reserved interval and every original byte, then reads the live columns again and compares them with the initial copy. No game data is exported or changed.

Both local clients in the controlled C01 Regular run (P1 and P2, checkpoint stop) reported SCMOD_UNITS preview on frame 1 with 54 live columns, 19,876 bytes, 263 private rows, independent IDs 261 and 262, stock_unchanged=1, side=synthetic and published=0. That run used synthetic side tables.

Both players in the Pressure and Pressure Control C01 Regular runs reported `side=live5+synthetic4` on frame 1 and reached the frame 240 checkpoint. This diagnostic checks live availability, total units, completed units, kills and deaths for all 228 stock IDs and 12 players using typed bw_dat getters. All 13,680 values matched both the expanded private copy and a second read on the same frame. Strength, AI limits and both trigger caches use private synthetic baselines. A metadata mismatch skips reading the payload. This check cannot establish a working native spawn or synchronized gameplay with expanded IDs.

## Dat+ compatibility checks

The [campaign test](author/campaign.test.mjs) uses a local UEDAIP x64 source snapshot at revision `1f57b2449f2b588b4125c1191e136fed519bbac1`. It reads the 28 loose CHK files and checks the Rust interpreter with the kit built from this checkout. Set the two paths before running it.

~~~powershell
$env:SCMOD_KIT = (Get-Content -Raw local/script-kit.json | ConvertFrom-Json).kit
$env:SCMOD_MISSION_CAMPAIGN = 'C:\Lab\UEDAIP\campaign'
node --test custom/engine/units/author/campaign.test.mjs
~~~

Of 47 mission and choice combinations, 39 passed the direct settings check. Six more passed after moving selected stock spawns into initial CHK placements. Zerg 3 choice 2 calls for native unit 262. Zerg 8 choice 2 requests upgrade 78 from a 77-row table. Both cases stop. Ten maps contain high IDs in placements or enabled trigger references. Of the 45 accepted settings, 34 also passed that map check. Most other game behavior, including AI and campaign progression, is outside this test.

### Controlled local pairs

Four private tests used the same compiled x64 experimental client on one PC, the Crossing Pair fixture, C01 Regular, P1 and P2. Host and guest each reported the observations below and synchronized through frame 240. The rule difference counts at frame 1 compare the two players' native unit availability, technology availability and upgrade limits, in that order.

| Test | Both clients observed |
| --- | --- |
| [Roster](runtime/example/roster.lua), choice 1 | Rule differences 1/2/2. Two mobile units each, minerals 120/90 and gas 8/10 at frame 240. |
| Roster, choice 2 | Rule differences 0/2/2. One mobile unit each, minerals and gas 0/0. |
| Terran 4 data on Crossing Pair | 14/14 assets opened. The test read HP for rows 261 and 264 into minerals (160/700) and upgrade 74 into gas (4/4) after checking P7 tech 19. These numbers are scripted observations. No high-ID unit was created. |
| [Starting forces](author/place.mjs) | A copied map contained 12 Hydralisks for P1 and one Supply Depot for P2. The test copied the live counts into minerals (12/1) after checking the retained unit rule and death counter. |

These tests used the framework's fixture, without the original campaign maps or third-party plugins. Separate-PC play and the campaign itself remain untested.

## Remaining work for general unit support

The inspected pins are ShieldBattery a8fc361d, samase_scarf 30120b9d and bw_dat da4fed68. Relevant upstream paths below are relative to each dependency.

1. **Preserve reserved IDs.** In bw_dat/src/unit.rs 228 is None and 229–232 are group selectors. UnitId::optional in bw_dat/src/lib.rs rejects the entire interval 228–260. The first candidate is 261, requiring at least 262 rows. Verify every consumer preserves the full 16-bit value. In particular, 261 truncated to a byte becomes stock ID 5.
2. **Prove coverage before installing anything.** In samase_scarf/src/dat.rs, dat_patches() calls dat_game_analysis without propagating a missing result. In src/dat/game.rs the fallback for player-first indexing divides by the stock stride of 228. Verify all availability accesses, including boundary players and adjacent IDs. Review the x64 status and button ranges, unit search dimensions, and the distinction between actual ID bounds and the unchanged None/group selectors. Release builds omit analyzer warnings.
3. **Keep lookups consistent.** ShieldBattery game/src/bw_scr/init.rs copies descriptors into bw_dat, whose init_units also caches selected fields. Updating the copies alone leaves game lookups untouched. A complete implementation must own all backing stores across initialization and resets, handle partial columns and verify every reference. Publishing side tables 6–14 via bw_dat::set_extended_arrays would also expose indexes 0–5, so preserve existing upgrade and tech behavior. Verify game, AI and trigger counts, cache clears, rollback snapshots and state hashes together.
4. **Verify each gameplay path.** Exercise creation and both finish phases, target selection, ground and air weapons, movement and attack orders, requirements, buttons, production and cancellation, UI status, wireframes, names and statistics. Observe separate stock and new counts through completion, ownership changes and death. Recheck IDs 5, 227, all reserved IDs, 261 and the first unallocated row. Confirm two matching clients and replay behavior before allowing an expanded ID in authoring tools. Existing [script limits](../../scripting/client/engine.rs) and classic map sections stay unchanged.

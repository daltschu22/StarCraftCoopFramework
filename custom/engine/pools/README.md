# Shared sprite, image and projectile pools

Use this experiment only with the separate x64 engine client, a non-EUD Use Map Settings mission and the matching authoring tool. Both players must verify and approve the same client and pack. Add `"engine-pools"` to the script config's `requires` array. Keep the capability out of the control pack. No Lua callback needs to allocate, move or damage anything for this option.

| Records | Script client | Requested engine profile |
| --- | ---: | ---: |
| Shared sprites | 5,000 | 5,760 |
| Shared images | 10,000 | 11,520 |
| Native bullets | 400 | 800 |
| Client-only sprites | 2,400 | 2,400 |
| Client-only images | 6,000 | 4,480 |

These are object slots. Weapon-specific firing rules still apply. Each projectile or effect may also consume sprite and image records. The capacity of the unit, lone sprite, order and fog sprite pools stays unchanged. The smaller private image reserve can cause missing local fog or pylon effects before the usual private reserve runs out.

## How it works

[The engine build](../../../windows/build-client.ps1) applies [pools.patch](pools.patch) after the script client changes. [The settings module](../settings.rs) records the capability before the game loop. [The engine module](engine_pools.rs) uses the pinned client analysis to resolve the game's existing seven-count initializer. The engine resets unfamiliar input profiles to defaults, so the original count record goes through unchanged. During that call the sprite and image resizers receive the new counts. The sprite resizer also sizes the draw order and heap. Both lengths and backing capacities are checked before continuing.

Before map initialization the client checks that the engine owns a single standard bullet array and its free and active lists are empty. It grows the array with the client's typed BW vector operations and the game's allocator. The game initializes all lists and counters. No objects change owners during play. The stock installation stays intact.

The exact input in [pool_profile.rs](pool_profile.rs) matches the build 13515 LMTS sample in the [OpenBW-Go replay documentation](https://pkg.go.dev/github.com/marianogappa/openbw-go/downgrade). The client checks the actual input each time. A legacy or unfamiliar profile cannot opt in silently. Replay playback and EUD games are excluded.

The engine client moves each private free list's reserved head to the end of the enlarged shared pool. Including that one record, sprite indices occupy 8,161 slots within the 13-bit range. Images use the same 16,001 total slots as the script client and remain below the conservative 16,384 bound.

## Verify a private run

1. Play a control copy first, then the opted-in copy, with the same army, terrain and orders. Use actual projectile weapons and a long firing lane. Keep the game open until several volleys have landed. End normally to capture the exit sample.
2. Check both original game logs for `SCMOD_POOLS ready sprites=5760 images=11520 bullets=800`. The remaining fields give the actual free, active and private counts. The client checks all three vector lengths and requires every bullet record to appear exactly once in the free or active list. Unsupported analysis, missing private storage or a mismatch fails initialization.
3. Look for `SCMOD_POOLS above_standard activeBullets=` and `SCMOD_POOLS sampledPeakBullets=`. These read the game's native counter after simulation steps. A value above 400 demonstrates simultaneous occupancy beyond the standard pool. A peak below that threshold only describes the sampled battle. Shorter bursts within a step may go unseen.
4. Check `SCMOD_POOLS sampledPeakSharedSprites=`. Every 24 frames the client subtracts validated free records from the shared vector length outside client-only allocation windows. The first and fourth samples are also logged for checkpoint runs. Private indices and unused vector capacity are excluded. Set `SCMOD_POOL_PROBE=1` on the control run for the same samples with standard limits.
5. Compare both players' startup records and synchronized state, then check fog, pylon fields, impacts and the end result in each view. Inspect client-only pool exhaustion warnings. Record solo, local pair and separate-PC tests separately.

For an offline profile check, run these commands from the repository root in a developer PowerShell with Rust and the MSVC tools available.

```powershell
rustc --edition=2024 --test -Dwarnings custom/engine/pools/pool_profile.rs -o local/pool-tests.exe
.\local\pool-tests.exe
```

The standalone tests check the profile and bounded list traversal with synthetic records. They do not launch the game or prove live capacity.

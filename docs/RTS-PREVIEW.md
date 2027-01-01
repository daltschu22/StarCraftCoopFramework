# RTS modding preview

## What works

Start with the [RTS tools](../custom/MODS.md#rts-tools) and the [Crosswind example](../custom/scripting/RTS.md). The generator creates an editable two-mission project. Play the scripted ZIP. The raw map waits for Lua to set the win or loss switch.

| Area | Available in this preview | Still open |
| --- | --- | --- |
| Units, buildings and weapons | Map stats, an offline balance editor, replacement art and sounds, and named edits to the author's classic DAT tables | Additional native IDs, production buttons and arbitrary new prerequisites |
| Factions and economy | Different build options, tech and upgrade limits per player, shared prices, mineral fields, geysers and mission overrides | Additional native races and UI |
| Combat and AI | Reusable targeted healing, raids, reinforcements, defense, deployment and a paid production example | The extra queue uses a scripted cap and separate orders. It has no native supply reservation or direct training queue integration. |
| Maps and performance | Existing experimental 512 × 512 support and local zoom, formation placement, static path checks and fewer script roster searches | Engine pathfinding changes, higher sprite and projectile limits, and measured frame rate improvements |
| Campaigns | Existing host saves, solo campaigns, branching, playable hubs, mission briefings, compatible updates and script checkpoints. The kit now also reports disconnected missions. | Full mid-battle simulation restore and verification of every campaign path on two PCs |
| Review | Attempt-tagged reports, offline event and economy comparison, early game counts and private metadata for game-reported replays | Guaranteed playback of a modded simulation, especially Lua and large maps |
| Authoring | Offline balance editor and CLI tools for classic data, art, sound, terrain analysis and placements | A visual terrain and trigger editor |

## Verification

Live checks used two isolated profiles on one Windows PC, with both clients on the same build. A listed checkpoint means a deliberate stop. It does not mean the mission was won. Map and script sources changed during testing.

| Scenario | Observations |
| --- | --- |
| Crosswind Basin, C01 Regular | Both games agreed through frame 960. P1 and P2 each had one base, four workers, three mobile units, 150 minerals and 75 gas. |
| Crosswind Basin, C01 Easy | Both games agreed through frame 1,200. Each player had four mobile units, 250 minerals and 75 gas. |
| The Causeway, C02 Regular | Both games agreed through frame 480. Each player had three mobile units, 250 minerals and 100 gas. |
| The Causeway, C02 Easy, final two-mission ZIP | Both games recorded five different unit permissions, three technology differences and two upgrade limit differences at frame 1. Both reached frame 240 with four workers, four mobile units, 350 minerals and 100 gas per player. |
| Solo Regular, P1 | The client confirmed its script snapshot and drew the HUD. A 12-second smoke test ended by time limit. |
| Private 512 × 512 test, C01 Regular | Separate 900-per-side Marine and Dropship formations at 80-pixel spacing yielded 903 mobile units per commander at frame 240 on both clients. There were three original Marines per side. |
| Private 64 × 64 test, C01 Regular | Adding 900 Dropships per side at 32-pixel spacing yielded 416 and 389 mobile units at frame 240. This result cannot isolate the effect of terrain, spacing or the placement process. A separate dense Marine battle ended in shared victory at frame 95. |

The final kit reproduces the two-mission ZIP's campaign hash from its editable sources. The earlier Regular, C01 Easy and solo checks preceded a change to exclude scripted production refunds from the Easy income bonus. Offline rehearsals covered refunds, healing, rally orders, changing the target Barracks and both endings. Live human input, separate-PC play, victory through both missions in sequence and playback of native replays remain unverified.

The classic table checks used synthetic data and the terrain tests used synthetic tileset records or an explicit planning grid. Confirm rendering, audio, movement and actual costs with your own assets in game. Test both difficulty variants and verify the save after retrying or reconnecting.

# StarCraft Mod Framework

Play a solo scenario, share a mod with a friend or run the six community co-op campaigns for StarCraft and Brood War.

**[Download the Windows launcher](https://github.com/daltschu22/StarCraftModFramework/releases/latest/download/StarCraftCoopLauncher.exe)** · [Optional Map Kit](https://github.com/daltschu22/StarCraftModFramework/releases/latest/download/StarCraftCoopMapKit.zip) · [Setup and troubleshooting](PLAY.md) · [Release notes](https://github.com/daltschu22/StarCraftModFramework/releases/latest)

> The links above point to the latest public release. These instructions cover the [changes in PR #12](https://github.com/daltschu22/StarCraftModFramework/pull/12). For v0.3.0 use the [previous instructions](https://github.com/daltschu22/StarCraftModFramework/blob/v0.3.0/PLAY.md). Room downloads, built-in Lua and saved script choices need the matching new build.

## Start playing

Install [StarCraft through Battle.net](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27) on 64-bit Windows. Close the game and run `StarCraftCoopLauncher.exe`. Both players should use the same release. The launcher supports game build 13515. Standard graphics work with the free edition. HD assets require access to Remastered.

| What you have | What to open |
| --- | --- |
| An invitation from a friend | Paste it under **Join a friend** and choose **Join private room**. The host can [offer a missing pack](PLAY.md#download-a-pack-from-the-host). |
| A map with one human slot | **Open file…**. Select the map and click **Play solo**. The map keeps its computer opponents. Solo leaves co-op saves alone. |
| A mod folder | **Open folder…**. Select the parent containing `campaign/` and `assets/`, or the folder with `mod.json`. **Mod details** shows the version, rules and asset count. |
| A two-player map, `campaign.json`, `mod.json` or a kit ZIP | **Open file…**. Leave a ZIP compressed. You can also drop a file or folder on **Play a map or mod**. |
| The six community campaigns | **StarCraft campaigns → Choose map ZIP…**. Select [the original ModDB download](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update) without extracting it. One archive covers [all 78 missions](SINGLE-PLAYER.md#what-the-launcher-fixes) on Regular and Easy. |

**Lua mods** use the client included in the launcher when the pack matches this build. Review the source and author before choosing **Allow scripts**. Each player decides independently. **Mod details → Revoke access** clears permission. Use **Home** to open a different pack.

## Share a mod folder

Both players use the standard launcher. For a data-only project in the older folder layout, send just this folder and keep the layout intact.

```text
My Mod/
  campaign/       campaign.json and its maps
  assets/         custom game resources
  assets.json     include if present
```

Open **My Mod** on both PCs. Selecting only `campaign/` skips the assets. Only load trusted content.

A mod that depends on a [separate native game client](custom/MODS.md#require-a-separate-game-client) still needs that exact build. Each player checks its source and full SHA-256 independently, then selects **Choose game client…**. Native code can access your Windows files. Keep it separate from the mod. The room never transfers it.

### Copy this request to your coding agent

For an existing project

> Follow [the mod checklist](https://github.com/daltschu22/StarCraftModFramework/blob/feature/mod-scripting/custom/AGENTS.md#share-an-existing-mod-folder). Use the Map Kit from the same build as my launcher. Work on a copy, preserve my maps and artwork, and identify what needs custom code. Keep any required native client separate. Check Classic and HD assets, verify the new ZIP and report its pack code, player slots, warnings and remaining gameplay tests. Ask before dropping mechanics or running untrusted code.

For gameplay, dialogue or a HUD in Lua

> Follow [the scripting quick start](https://github.com/daltschu22/StarCraftModFramework/blob/feature/mod-scripting/custom/scripting/QUICKSTART.md). Use the matching Map Kit to rehearse and package the scripts. Keep the original project intact. Identify any unsupported behavior from the old client. Test both roles, retry and resume. Give me the verified mod ZIP, pack code, client hash and test results. Leave the launcher and DLLs out of the ZIP.

## Play with a friend

1. Both players run the same launcher on a private LAN or VPN.
2. The host opens a map or campaign, chooses a mission, difficulty and network, then clicks **Open private room**. For a custom pack, first check **Offer this pack to my guest if missing** to share it. Use **Copy invitation** and send the code privately.
3. The guest pastes the code under **Join a friend** and clicks **Join private room**. If offered a pack, check the name, size and code before **Download and join**. A Lua pack asks separately for permission to run scripts.
4. Review the briefing and click **Ready to play** on both PCs.

The room stays open between missions. The host owns the save. Changing difficulty clears both ready votes. The launcher checks the connection before the briefing and again before launch, with a fallback through the private room if direct UDP fails. For connection issues, select **Logs → Open latest log** on both PCs and follow [connection help](PLAY.md#if-a-connection-fails).

## Make a mod or campaign

- **Add [Lua scripts](custom/scripting/README.md)** — The [Map Kit quick start](custom/scripting/QUICKSTART.md) covers packaging without Rust or a separate DLL. Use orders, damage rules, poses, sound, animated overlays, [targeted abilities](custom/scripting/README.md#choose-a-map-point) and [saved choices](custom/scripting/README.md#keep-choices-across-missions). Review [tested behavior and limits](custom/scripting/ROADMAP.md).
- **Extend the game in Rust** — The [native extension guide](custom/extensions/README.md) covers mechanics that need a separate game client.
- **Start a mod** — Run `.\coop-pack.exe init MyMap.scx MyProject` in the extracted Map Kit. The [mod guide](custom/MODS.md) covers unit stats, weapon damage, starting resources, assets and testing.
- **Link maps** — Follow the [two-mission example](custom/AGENTS.md#build-a-custom-campaign) to set mission order, briefings, branches and Easy variants.
- **Adapt a map** — Check the [map readiness guide](custom/MAP-READINESS.md) for player slots, shared objectives and compatible endings.
- **Repair and test a mod** — [Check Classic assets](custom/MODS.md#check-and-repair-classic-art), [inspect triggers, run an encounter and compare logs](custom/MODS.md#test-a-two-player-encounter).

## What the downloads include

| File | Who needs it |
| --- | --- |
| `StarCraftCoopLauncher.exe` | Both players. Includes the regular game client and the Lua client. |
| `StarCraftCoopLauncher.zip` | The same launcher in a folder. Choose this for an extracted installation or automated playtests. |
| `StarCraftCoopMapKit.zip` | Authors. Includes map tools, the script checker, examples and guides. |
| `Checksums.txt` | Anyone checking the three downloads against their published hashes. |

Players only need one launcher download. Both the launcher and the Map Kit include Node.js and the map readers.

The [Rust backend](native/src/main.rs) handles private rooms, map verification, player setup, results and saves. The [Windows interface](runtime/Window.cs) uses C#. Node.js runs the desktop worker, mod import, session coordination, [game startup](runtime/game.mjs) and [Map Kit commands](custom/cli.mjs).

[Build from source](windows/README.md#build-player-downloads) · [Architecture](HANDOFF.md) · [Test coverage](AUDIT.md) · [Report an issue](CONTRIBUTING.md)

## Thanks to the campaign creators

The reference campaigns build on the [StarCraft & Brood War Co-op Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) by **R4Z0R84, TyrZ and Radio_Free_Zerg**. They did the painstaking work of turning six solo campaigns into missions two friends can play together, from splitting armies and scripting objectives to tuning encounters and fixing bugs over the years. Thank you for making it possible to share these campaigns with a friend.

Thanks also to **TheHuntress** for [BALANCED](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) and **Smackstar** for [Even Easier Mode](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode). Their work on enemy pressure, defenses and resources helped shape our Easy mode. You can play without downloading either add-on.

This project is an unofficial, free [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) fork for private games. Keep it separate from Battle.net.

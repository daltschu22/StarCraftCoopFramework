# StarCraft Mod Framework

Play a solo scenario, share a mod with a friend or run the six community co-op campaigns for StarCraft and Brood War.

**[Download the Windows launcher](https://github.com/daltschu22/StarCraftModFramework/releases/latest/download/StarCraftCoopLauncher.exe)** · [Optional Map Kit](https://github.com/daltschu22/StarCraftModFramework/releases/latest/download/StarCraftCoopMapKit.zip) · [Setup and troubleshooting](PLAY.md) · [Release notes](https://github.com/daltschu22/StarCraftModFramework/releases/latest)

## Start playing

Install [StarCraft through Battle.net](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27) on 64-bit Windows. Close the game and run `StarCraftCoopLauncher.exe`. Both players should use the same release. The launcher supports game build 13515. Standard graphics work with the free edition. HD assets require access to Remastered.

| What you have | What to open |
| --- | --- |
| A map with one human slot | **Custom maps → Open file…**. Select the map and click **Play solo**. The map keeps its computer opponents. Solo leaves co-op saves alone. |
| A mod folder | **Custom maps → Open folder…**. Select the parent containing `campaign/` and `assets/`, or the folder with `mod.json`. **Mod details** shows the version, rules and asset count. |
| A two-player map, `campaign.json`, `mod.json` or a kit ZIP | **Custom maps → Open file…**. Use matching copies on both PCs for co-op. |
| The six community campaigns | **StarCraft campaigns → Choose map ZIP…**. Select [the original ModDB download](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update) without extracting it. One archive covers [all 78 missions](SINGLE-PLAYER.md#what-the-launcher-fixes) on Regular and Easy. |

## Share a mod folder

Both players use the standard launcher. For a data-only project in the older folder layout, send just this folder and keep the layout intact.

```text
My Mod/
  campaign/       campaign.json and its maps
  assets/         custom game resources
  assets.json     include if present
```

Open **My Mod** on both PCs. Selecting only `campaign/` skips the assets. Only load trusted content.

**New in v0.3.0** — Mods with custom gameplay or overlays can [require a separate game client](custom/MODS.md#require-a-separate-game-client). Both players use the standard launcher and select the same trusted `shieldbattery_64.dll` with **Choose game client…**. Verify the author and full SHA-256 before approving it. Native code can access your Windows files. Ordinary mods still need only the data folder or ZIP.

Authors can [build a Rust game extension](custom/extensions/README.md) without distributing a launcher. Keep the client separate from the mod. Test the graphics modes you support and tell players if the mod requires HD.

### Copy this request to your coding agent

For an existing mod with custom graphics or an older launcher

> Follow <https://github.com/daltschu22/StarCraftModFramework/blob/main/custom/AGENTS.md#share-an-existing-mod-folder>. Use a Map Kit that lists `repair` and `playtest` in its help, or build it from main with `.\windows\build-custom.ps1 -KitOnly`. Preview repairs on a copy. Preserve my maps, gameplay and any required game client. Ask me for missing art or trust decisions. Verify a new ZIP for the v0.3.0 player, keep the DLL separate, and report pack and CO-OP codes, warnings, synchronized frames and outstanding gameplay checks.

For a new script or HUD

> Follow <https://github.com/daltschu22/StarCraftModFramework/blob/feature/mod-scripting/custom/scripting/QUICKSTART.md>. Use the matching Script Kit and shared Lua client. Check which mechanics need map triggers, script callbacks or native support first. Preserve my original project and any existing native client. Rehearse the new behavior with representative inputs, preview and verify a new ZIP, then report both hashes, player slots, test outcomes and any missing features. Only run the game with a client I have independently approved.

For a data-only folder

> Prepare my existing co-op mod for StarCraft Mod Framework v0.3.0. Follow the folder checklist at <https://github.com/daltschu22/StarCraftModFramework/blob/v0.3.0/custom/AGENTS.md#share-an-existing-mod-folder>. Work on a copy. Share only `campaign/` with its maps and `campaign.json`, `assets/` and `assets.json` if present. Leave out the old launcher, DLLs, runtime, profiles and logs. Run `coop-pack.exe check` from the v0.3.0 Map Kit on the original and the clean folder. Compare the full pack hashes. Report the folder path, pack code, asset count, player slots, warnings and any features that rely on custom code. Test with the standard launcher using **Custom maps → Open folder…** and say what still needs live play. A ZIP is optional.

For an author who needs a native extension

> Follow <https://github.com/daltschu22/StarCraftModFramework/blob/v0.3.0/custom/AGENTS.md#share-an-existing-mod-folder> for an extension mod. Use the v0.3.0 Map Kit and the linked Rust example. Keep the gameplay module outside the launcher and build against the pinned framework. Preserve the original project. Send me the verified data pack and the trusted game client separately, with the full SHA-256, required build, pack code and test results. Keep native code out of the map ZIP. Test both roles, a retry and an ordinary mod afterward. Flag any mechanics or graphics that still need a live test.

## Play with a friend

1. Both players use the same launcher on a private LAN or VPN. With v0.3.0, share the custom pack separately, click **Check files** and compare the pack and **CO-OP** codes. The [player preview can transfer missing packs](PLAY.md#download-a-pack-from-the-host).
2. The host selects **Host campaign**, a mission, difficulty and network. Click **Open private room** then **Copy invitation**. Send the code privately.
3. The guest selects **Join a friend**, pastes the invitation and clicks **Join private room**. At the briefing both players click **Ready to play**.

The room stays open between missions. The host owns the save. Changing difficulty clears both ready votes. The launcher checks the connection before the briefing and again before launch, with a fallback through the private room if direct UDP fails. For connection issues, select **Open latest log** on both PCs and follow [connection help](PLAY.md#if-a-connection-fails).

## Make a mod or campaign

- **Try the [Lua scripting preview](custom/scripting/README.md)** — Start with an existing map and a Lua file. Use the same optional client across projects for [individual unit effects](custom/scripting/README.md#work-with-units), [weapon-specific reactions](custom/scripting/README.md#react-to-weapon-hits), resource changes, trigger counters, [animated overlays](custom/scripting/README.md#portraits-and-animation) and [synchronized buttons](custom/scripting/README.md#connect-buttons-to-gameplay). The [Script Kit quick start](custom/scripting/QUICKSTART.md) shows how to check and package a script without installing Rust. Both players need the same separate Lua client. Existing mods need no migration. See the [scripting roadmap](custom/scripting/ROADMAP.md) for planned features and test requirements.
- **Start a mod** — Run `.\coop-pack.exe init MyMap.scx MyProject` in the extracted Map Kit. The [mod guide](custom/MODS.md) covers unit stats, weapon damage, starting resources, assets and testing.
- **Link maps** — Follow the [two-mission example](custom/AGENTS.md#build-a-custom-campaign) to set mission order, briefings, branches and Easy variants.
- **Adapt a map** — Check the [map readiness guide](custom/MAP-READINESS.md) for player slots, shared objectives and compatible endings.
- **Repair and test a mod** — [Build the newer Map Kit](windows/README.md#build-the-map-kit-and-player-preview) to [check Classic assets](custom/MODS.md#check-and-repair-classic-art), [inspect triggers, run a local encounter and compare logs](custom/MODS.md#test-a-two-player-encounter). These commands work with the v0.3.0 player and came after its original Map Kit.

## What the downloads include

Players need the launcher and their chosen maps. Authors can use the Map Kit separately. Both downloads include Node.js and the map readers, so players and authors need no separate Node.js installation.

The [Rust backend](native/src/main.rs) handles private rooms, map verification, player setup, results and saves. The [Windows interface](runtime/Window.cs) uses C#. Node.js runs the desktop worker, mod import, session coordination, [game startup](runtime/game.mjs) and [Map Kit commands](custom/cli.mjs).

[Build from source](windows/README.md#build-player-downloads) · [Architecture](HANDOFF.md) · [Test coverage](AUDIT.md) · [Report an issue](CONTRIBUTING.md)

## Thanks to the campaign creators

The reference campaigns build on the [StarCraft & Brood War Co-op Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) by **R4Z0R84, TyrZ and Radio_Free_Zerg**. They did the painstaking work of turning six solo campaigns into missions two friends can play together, from splitting armies and scripting objectives to tuning encounters and fixing bugs over the years. Thank you for making it possible to share these campaigns with a friend.

Thanks also to **TheHuntress** for [BALANCED](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) and **Smackstar** for [Even Easier Mode](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode). Their work on enemy pressure, defenses and resources helped shape our Easy mode. You can play without downloading either add-on.

This project is an unofficial, free [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) fork for private games. Keep it separate from Battle.net.

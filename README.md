# StarCraft Modding Framework

Build and play StarCraft and Brood War scenarios. Open a solo mission, mod a two-player campaign with custom art, audio and gameplay rules, or play the six community co-op campaigns.

## Make or play a mod

Use the [Windows launcher](https://github.com/daltschu22/StarCraftModdingFramework/releases/latest/download/StarCraftCoopLauncher.exe) from v0.2.0 or later. The free edition of StarCraft works for standard graphics. HD assets require access to Remastered.

- Choose **Custom maps → Open file…** for a map, `mod.json` or mod ZIP. **Mod details** shows the version, asset count and rule changes. A one-human map offers **Play solo**.
- **Share just the mod folder.** If it contains `campaign/` and `assets/`, include `assets.json` when present. Both players choose **Custom maps → Open folder…** on the parent folder. [Instructions for authors and agents](custom/AGENTS.md#share-an-existing-mod-folder).
- Run `coop-pack.exe init MyMap.scx MyProject` in the kit to get an editable project. The [mod guide](custom/MODS.md) walks through gameplay rules, asset overrides, packaging and playtesting.
- Mods are data for build 13515. The launcher stages disposable copies and keeps private game logs. Only open files from authors you trust.

## Play with a friend

Both players need **64-bit Windows** and the same home network or private VPN.

1. **Install [StarCraft through Battle.net](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27).** The free edition works. Close the game before you start.
2. **[Download StarCraftCoopLauncher.exe](https://github.com/daltschu22/StarCraftModdingFramework/releases/latest/download/StarCraftCoopLauncher.exe)** and run it on both PCs. This is the only launcher download you need.
3. **Get the same maps on both PCs** and click **Check files**. The invitation connects you to the room. It doesn’t transfer maps.

| What you want to play | What each player does |
| --- | --- |
| A custom map or campaign | Choose **Custom maps** → **Open file…**. Select the same file as your friend. |
| The StarCraft and Brood War co-op campaigns | Download [v1.2.3 (Bug Fix Update) from ModDB](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). Under **StarCraft campaigns → Choose map ZIP…**, select `CoopCampaign_v1.2.3.35.zip` without extracting it. This one pack covers Regular and Easy. |

## Play together

- **Host** — Choose **Host campaign**, pick a mission, difficulty and network. Click **Open private room**, then **Copy invitation**. Send it privately to your friend.
- **Guest** — Choose **Join a friend**, paste the invitation and select **Join private room**.

The launcher checks the game connection before the briefing. If direct UDP fails, it automatically tries the private room. The host can change difficulty at each briefing, including retries. When both players click **Ready to play**, the launcher rechecks the connection and starts StarCraft. The host keeps the save.

If you get stuck, select **Open latest log** on both PCs and compare the last few lines. See [connection help](PLAY.md#if-a-connection-fails).

## Make a campaign

Create a **Use Map Settings** mission with two allied human players, fixed races, starting locations and objectives both players can complete. You can share one compatible map directly. For a campaign, number the maps in play order or use a `campaign.json` to set briefings, alternate routes and Easy variants.

The optional [StarCraftCoopMapKit.zip](https://github.com/daltschu22/StarCraftModdingFramework/releases/latest/download/StarCraftCoopMapKit.zip) lets authors inspect maps, compare changes and package a campaign for friends. Follow the [two-mission example](custom/AGENTS.md#build-a-custom-campaign) to get started.

To use a coding agent, open this repository and ask it to follow the [conversion playbook](custom/MAP-READINESS.md). For example, “Convert the maps in `C:\Maps\My Project` for two players. Keep the originals and show me what still needs playtesting.”

## Reference campaigns

The six community campaigns include 78 co-op maps, branching routes, [mission fixes](SINGLE-PLAYER.md#what-the-launcher-fixes) and optional story camera moves.

[Setup and troubleshooting](PLAY.md) · [Report an issue](CONTRIBUTING.md) · [Build from source](windows/README.md#build-player-downloads)

## Thanks to the campaign creators

The reference campaigns build on the [StarCraft & Brood War Co-op Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) by **R4Z0R84, TyrZ and Radio_Free_Zerg**. They did the painstaking work of turning six solo campaigns into missions two friends can play together, from splitting armies and scripting objectives to tuning encounters and fixing bugs over the years. Thank you for making it possible to share these campaigns with a friend.

Thanks also to **TheHuntress** for [BALANCED](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) and **Smackstar** for [Even Easier Mode](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode). Their work on enemy pressure, defenses and resources helped shape our Easy mode. You can play without downloading either add-on.

This project is an unofficial, free [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) fork for private games. Keep it separate from Battle.net.

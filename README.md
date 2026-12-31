# ![StarCraft Mod Framework](docs/framework.svg)

Play a solo map, invite a friend to a co-op campaign, or build your own StarCraft and Brood War missions with Lua.

**[Windows downloads](https://github.com/daltschu22/StarCraftModFramework/releases)** · [Player guide](PLAY.md) · [Lua quick start](custom/scripting/QUICKSTART.md) · [Lua API](custom/scripting/README.md) · [Connection help](PLAY.md#if-a-connection-fails)

> [!WARNING]
> Microsoft Defender flagged `StarCraftCoopLauncher.exe` from v0.4.1. The cause is unresolved. Leave the file blocked and follow the [download safety guide](PLAY.md#if-a-download-is-blocked).

## Play

Install **StarCraft** through [Battle.net](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27) on **64-bit Windows**. Close the game before starting the launcher. The free edition works with standard graphics. HD art requires Remastered.

| Mode | In the launcher |
| --- | --- |
| Solo | Drop a one-player `.scm` or `.scx` onto **Custom maps & mods** and choose **Play solo**. |
| Mods | Choose **Open file…** for a mod ZIP or **Open folder…** for an unpacked [project](custom/MODS.md#share-a-folder-from-an-existing-client). |
| Co-op | Paste your invitation under **Join a friend**. Choose **Join private room** to [get the pack from the host](PLAY.md#download-a-pack-from-the-host). |
| Story co-op | Choose **Open story campaigns → Choose map ZIP…**. Keep the [community pack](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update) zipped. It includes [78 missions](docs/SINGLE-PLAYER.md#what-the-launcher-fixes) across six campaigns. |

### Host a private game

1. Use the same launcher release on both PCs and connect to the same LAN or private VPN.
2. Open a two-player map or campaign. Under **Host campaign**, pick a mission or save. To share a custom pack, check **Offer this pack to my guest if missing**.
3. Select **Open private room**, then **Copy invitation**. Send it privately. Once you both see the briefing, choose **Ready to play**.

The room stays open between missions. The host keeps the [campaign save](PLAY.md#playing-and-saving). For a Lua mod, each player reviews the pack and chooses **Allow scripts** independently.

## Make a mod

Get `StarCraftCoopMapKit-<version>.zip` from the same [release](https://github.com/daltschu22/StarCraftModFramework/releases) as the launcher. Only authors need the kit. The launcher includes the Lua client, so you can share a single mod ZIP.

**[Build your first Lua mod →](custom/scripting/QUICKSTART.md#turn-an-existing-map-into-a-scripted-zip)** Give a player extra minerals and draw a timer on an existing map. Rehearse the script offline, then package it with the map and artwork.

- **Maps and campaigns** · [Adapt a map](custom/MAP-READINESS.md) · [Link two missions](custom/AGENTS.md#build-a-custom-campaign) · [Branch the story](custom/AGENTS.md#branching-routes)
- **Art and gameplay** · [Replace art and sounds](custom/MODS.md#art-audio-and-other-game-data) · [Edit stats](custom/MODS.md#rules) · [Script units and abilities](custom/scripting/README.md#work-with-units)
- **Testing** · [Check Classic art](custom/MODS.md#check-and-repair-classic-art) · [Test an encounter](custom/MODS.md#test-a-two-player-encounter) · [Verify a pack](custom/MODS.md#test-and-share)

## Development

[Build on Windows](windows/README.md#build-player-downloads) · [Architecture](docs/ARCHITECTURE.md) · [Gameplay tests](docs/AUDIT.md) · [Roadmap](docs/ROADMAP.md) · [Investigations](investigation/README.md) · [Report an issue](CONTRIBUTING.md)

The current launcher targets StarCraft build **13515**. Use [Lua](custom/scripting/README.md) for new gameplay and custom interfaces. [Native extensions](custom/extensions/README.md) are an advanced option for engine features outside the Lua API. They run with your Windows permissions and require separate approval. The room never transfers DLLs.

<details>
<summary>Credits and project background</summary>

This unofficial project builds on [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) for private games. Keep modified clients off Battle.net.

The six campaigns use the [StarCraft & Brood War Co-op Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) by **R4Z0R84, TyrZ and Radio_Free_Zerg**. Thanks to **TheHuntress** for [BALANCED](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) and **Smackstar** for [Even Easier Mode](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode). Their work informed the framework’s Easy difficulty.

</details>

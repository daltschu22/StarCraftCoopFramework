# ![StarCraft Mod Framework](docs/framework.svg)

StarCraft Mod Framework is a Windows launcher and modding toolkit for **StarCraft and Brood War**. Play solo scenarios and private two-player campaigns using your existing StarCraft installation. The optional **Map Kit** lets you extend existing maps with Lua scripts, custom graphics and sound, then share your entire mod as one ZIP.

**[Windows downloads](https://github.com/daltschu22/StarCraftModFramework/releases)** · [Play](#play) · [Make a mod](#make-a-mod) · [Player guide](PLAY.md) · [Lua quick start](custom/scripting/QUICKSTART.md) · [Lua API](custom/scripting/README.md) · [Connection help](PLAY.md#if-a-connection-fails)

## Highlights

### Play solo or with a friend

- **Maps up to 512 × 512 tiles (experimental).** [Large maps](investigation/large-maps/CLIENT.md#known-limits) support solo play, co-op and Lua scripting on a continuous battlefield up to four times the area of a 256 × 256 map.
- **Solo and co-op melee.** On maps [built for melee](investigation/large-maps/CLIENT.md#native-melee), face up to seven computer opponents alone or team up with a friend against up to six.
- **Six story campaigns.** The separate community pack brings [78 missions](docs/SINGLE-PLAYER.md#what-the-launcher-fixes) to co-op. Choose Regular or Easy at each briefing and enable optional story cameras on select missions.
- **Persistent co-op rooms.** [Share a custom pack directly with your guest](PLAY.md#download-a-pack-from-the-host) and stay in the same private room across missions and retries.
- **Campaign saves.** The host [saves progress](PLAY.md#playing-and-saving) when both games agree on the result. Mods with [mid-mission autosaves](custom/scripting/README.md#resume-a-mission-from-a-summary) can also restore a battle after a disconnect.

### Build your own missions

- **Lua 5.4 scripting.** The [scripting API](custom/scripting/README.md#choose-capabilities) lets you create custom abilities, control unit behavior, change how weapons deal damage and synchronize player actions in co-op.
- **Custom interfaces and dialogue.** Design your own HUD, clickable controls and map overlays. Give each player unique briefings with [animated portraits](custom/scripting/README.md#portraits-and-animation), [voice lines and captions](custom/scripting/README.md#time-audio-and-captions).
- **Branching campaigns.** Let mission outcomes [determine the next map](custom/AGENTS.md#branching-routes) and [carry decisions and resources across missions](custom/scripting/README.md#keep-choices-across-missions).
- **Custom assets and game balance.** Replace [graphics and audio](custom/MODS.md#art-audio-and-other-game-data) and adjust [unit and weapon stats](custom/MODS.md#rules) without changing the original maps or game installation.
- **Offline development tools.** [Test scripts](custom/scripting/QUICKSTART.md#edit-and-replay-a-fight), [preview each player's HUD](custom/scripting/QUICKSTART.md#preview-a-player-specific-briefing) and [verify mod packages](custom/MODS.md#test-and-share) without launching StarCraft.

## Play

Install **StarCraft** through [Battle.net](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27) on **64-bit Windows**. Close the game before starting the launcher. The free edition works with standard graphics. HD art requires Remastered.

| Mode | In the launcher |
| --- | --- |
| Solo | Drop a one-player `.scm` or `.scx` onto **Custom maps & mods** and choose **Play solo**. |
| Mods | Choose **Open file…** for a mod ZIP or **Open folder…** for an unpacked [project](custom/MODS.md#share-a-folder-from-an-existing-client). |
| Co-op | Paste your invitation under **Join a friend**. Choose **Join private room** to [get the pack from the host](PLAY.md#download-a-pack-from-the-host). |
| Story co-op | Choose **Open story campaigns → Choose map ZIP…**. Keep the [community pack](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update) zipped. |

### Host a private game

1. Use the same launcher release on both PCs and connect to the same LAN or private VPN.
2. Open a two-player map or campaign. Under **Host campaign**, pick a mission or save. To share a custom pack, check **Offer this pack to my guest if missing**.
3. Select **Open private room**, then **Copy invitation**. Send it privately. Once you both see the briefing, choose **Ready to play**.

Compatible Lua scripts run by default when you play. Each player can turn on **Game settings → Ask before running Lua scripts**.

## Make a mod

Get `StarCraftCoopMapKit-<version>.zip` from the same [release](https://github.com/daltschu22/StarCraftModFramework/releases) as the launcher. Only authors need the kit. The launcher includes the Lua client.

**[Build your first Lua mod →](custom/scripting/QUICKSTART.md#turn-an-existing-map-into-a-scripted-zip)** Add a script to an existing map, test it offline and package it with your artwork.

To change how a match plays, start with the [RTS tools](custom/MODS.md#rts-tools). The offline balance editor changes unit stats, production, research and resources. [Crosswind Basin](custom/scripting/RTS.md) shows how to script a computer opponent, a targeted ability and a new production option. The [two Terran presets](custom/DOCTRINES.md) give one player infantry and the other armor.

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

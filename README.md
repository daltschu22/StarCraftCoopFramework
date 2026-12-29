# StarCraft Campaign Co-op

Play the six StarCraft and Brood War campaigns with a friend. Each of you commands your own army. Stay together through briefings, retries and branching missions, or [play your own maps](#play-your-own-maps).

## Set up both PCs

Both players follow these steps on their own **64-bit Windows** PC.

1. **Install StarCraft.** Open the Battle.net desktop app, select **StarCraft** and click **Install**. The [free game and Remastered use the same installation](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27). Once installed, close StarCraft.
2. **Get the launcher.** Create a folder called `Campaign Co-op`. Open [GitHub Releases](https://github.com/daltschu22/starcraft-coop/releases), find **Assets** on the same release as your friend and save the file ending in **`.exe`** into that folder.
3. **Get the maps.** Download [CoopCampaign_v1.2.3.35.zip from ModDB](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). Move it into `Campaign Co-op` beside the EXE. **Do not extract the map ZIP.** This one pack covers both difficulties.
4. **Check the installation.** Open the EXE and click **Check files**. Both players should see **StarCraft and all 78 maps verified.** If a path is blank, use **Browse** for StarCraft or **ZIP** for the maps.

Already installed the maps or prefer the launcher ZIP? See [other setup options](PLAY.md#other-setup-options).

## Play together

Connect both PCs to the same home network. If you're playing from different places, join the same private VPN first.

**Host** — Choose **Host campaign**, pick an episode and mission, and select your shared network. Click **Open private room**, then **Copy invitation**. Send the invitation privately to your friend.

**Guest** — Choose **Join a friend**, paste the invitation and select **Join private room**.

At each briefing, the host can choose **Regular** or **Easy**, including on retries. Both players click **Ready to play**. Stay in the room to continue or retry. The host can resume a saved campaign from the beginning of the current mission.

[Setup and troubleshooting](PLAY.md) · [What changes in co-op](SINGLE-PLAYER.md) · [Report an issue](CONTRIBUTING.md) · [Build from source](windows/README.md#build-player-downloads)

## Play your own maps

Both players follow steps 1 and 2 above. Open the same trusted two-player `.scm`, `.scx`, `campaign.json` or campaign ZIP with **Custom map…**. For an unpacked custom campaign, choose **Folder…** beside it. Compare the pack codes on both PCs, click **Check files** and [play together](#play-together). Custom maps need no ModDB download. Select **ModDB** to return to the six campaigns.

### Make a campaign

You can share one compatible map directly. For several missions, export **Use Map Settings** maps with two allied humans, starting positions and shared victory and defeat conditions. Number the files in play order or write a `campaign.json` with optional Easy maps, briefings and branches.

Map authors can download `Coop-Map-Kit.zip` from [Releases](https://github.com/daltschu22/starcraft-coop/releases). Extract it and follow the [authoring guide](custom/AGENTS.md). Players only need the launcher and the maps.

To use an agent, open this repository in your agent and ask it to follow the [conversion playbook](custom/MAP-READINESS.md). For example, “Convert the maps in `C:\Maps\My Project` to work with this repo.” It should preserve the originals and flag decisions that need a designer or a live playtest.

## Thanks to the campaign creators

This launcher builds on the [StarCraft & Brood War Co-op Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) by **R4Z0R84, TyrZ and Radio_Free_Zerg**. They did the painstaking work of turning six solo campaigns into missions two friends can play together, from splitting armies and scripting objectives to tuning encounters and fixing bugs over the years. Thank you for making it possible to share these campaigns with a friend.

Thanks also to **TheHuntress** for [BALANCED](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) and **Smackstar** for [Even Easier Mode](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode). Their work on enemy pressure, defenses and resources helped shape our Easy mode. You can play without downloading either add-on.

This project is an unofficial, free [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) fork for private games. Keep it separate from Battle.net.

# StarCraft Co-op

Make a two-player StarCraft or Brood War mission in your usual editor. Open the map directly with a friend or link several maps into a campaign with briefings, difficulty choices, retries, branches and saved progress.

## Make your own maps

Custom support is a **local Windows preview** on this branch. Use the [preview build instructions](windows/README.md#build-the-map-kit-and-player-preview) or extract the two preview ZIPs. The existing public launcher may lack these controls.

1. **Author** — Export an ordinary `.scm` or `.scx` for **Use Map Settings**. Give two allied humans starting positions and a shared way to win and lose. A working two-player mission can stay as it is. A melee layout will need mission rules.
2. **Package** — For one mission, share the same map directly. For a campaign, number the files in play order and use `Coop-Map-Kit.zip` to make a single ZIP. A `campaign.json` is optional. See the [authoring guide](custom/AGENTS.md) for variants, briefings and branches.
3. **Play** — Both players extract `Coop-Player-Preview.zip`, open the EXE and choose **Custom map…**. Select the map or campaign ZIP, compare pack codes and click **Check files**. Follow the [player guide](custom/PLAY.md) to open a private room. Custom maps need no ModDB downloads.

### Give your agent the map kit

Extract `Coop-Map-Kit.zip`. Open that folder with your agent and give it the actual map path.

> Read AGENTS.md. Inspect the maps in C:\Maps\My Project. Tell me what needs changing for two-player co-op and what we need to playtest. Keep my originals intact. If the missions are compatible, package them in filename order, verify the ZIP and give me its path and pack code.

The kit runs offline without a game install. It checks the player setup and who receives Victory and Defeat actions. Playtest the actual map to check whether those actions fire when intended.

For a solo mission, ask the agent to follow the [map readiness playbook](custom/MAP-READINESS.md), adapt a copy in your usual editor or build system and compare both exports. The optional `adapt` command can also make targeted team, starting unit and ending changes to a compiled map. No editing tools are needed on the players' PCs.

## Reference campaign on ModDB

Play the six StarCraft and Brood War campaigns with a friend. The reference campaign uses the community's maps with the launcher's fixes, difficulty options and camera adjustments. In the preview choose **ModDB** to switch back from a custom pack. For the public reference release, follow the steps below.

### Set up both PCs

Both players follow these steps on their own **64-bit Windows** PC.

1. **Install StarCraft.** Open the Battle.net desktop app, select **StarCraft** and click **Install**. The [free game and Remastered use the same installation](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27). Once installed, close StarCraft.
2. **Get the launcher.** Create a folder called `Campaign Co-op`. Open [GitHub Releases](https://github.com/daltschu22/starcraft-coop/releases), find **Assets** on the same release as your friend and save the file ending in **`.exe`** into that folder.
3. **Get the maps.** Download [CoopCampaign_v1.2.3.35.zip from ModDB](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). Move it into `Campaign Co-op` beside the EXE. **Do not extract the map ZIP.** This one pack covers both difficulties.
4. **Check the installation.** Open the EXE and click **Check files**. Both players should see **StarCraft and all 78 maps verified.** If a path is blank, use **Browse** for StarCraft or **ZIP** for the maps.

Already installed the maps or prefer the launcher ZIP? See [other setup options](PLAY.md#other-setup-options).

### Play together

Connect both PCs to the same home network. If you're playing from different places, join the same private VPN first.

**Host** — Choose **Host campaign**, pick an episode and mission, and select your shared network. Click **Open private room**, then **Copy invitation**. Send the invitation privately to your friend.

**Guest** — Choose **Join a friend**, paste the invitation and select **Join private room**.

At each briefing, the host can choose **Regular** or **Easy**, including on retries. Both players click **Ready to play**. Stay in the room to continue or retry. The host can resume a saved campaign from the beginning of the current mission.

[Setup and troubleshooting](PLAY.md) · [What changes in co-op](SINGLE-PLAYER.md) · [Report an issue](CONTRIBUTING.md) · [Build from source](windows/README.md#build-player-downloads)

## Thanks to the campaign creators

This launcher builds on the [StarCraft & Brood War Co-op Campaign](https://www.moddb.com/mods/starcraft-coop-campaign) by **R4Z0R84, TyrZ and Radio_Free_Zerg**. They did the painstaking work of turning six solo campaigns into missions two friends can play together, from splitting armies and scripting objectives to tuning encounters and fixing bugs over the years. Thank you for making it possible to share these campaigns with a friend.

Thanks also to **TheHuntress** for [BALANCED](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-balanced) and **Smackstar** for [Even Easier Mode](https://www.moddb.com/mods/starcraft-coop-campaign/addons/starcraft-co-op-campaign-even-easier-mode). Their work on enemy pressure, defenses and resources helped shape our Easy mode. You can play without downloading either add-on.

This project is an unofficial, free [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) fork for private games. Keep it separate from Battle.net.

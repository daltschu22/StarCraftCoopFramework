# Campaign Co-op for Windows

## Playing a custom map

Both players need StarCraft and the same launcher EXE from [GitHub Releases](https://github.com/daltschu22/starcraft-coop/releases). Choose **Custom map…** to open a trusted two-player `.scm` or `.scx`, a `campaign.json` or a ZIP built with the map kit. **Folder…** beside that button opens an unpacked custom campaign. Compare the pack codes, then select **Check files**. The host can pick Easy only for missions that include an Easy map. Connect over the same private network as described below. Custom maps need no ModDB download. Select **ModDB** to switch back to the six campaigns.

## Before you play the ModDB reference campaign

Follow these steps on **each 64-bit Windows PC**. You can use different folders on the two computers.

1. In the [Battle.net desktop app](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27), install or update **StarCraft**. The [free client](https://shieldbattery.net/faq) includes the game. [Blizzard sells the HD graphics separately](https://us.forums.blizzard.com/en/starcraft/t/how-to-unlock-starcraft-remastered-for-free/122/2). Close StarCraft before opening the launcher.
2. Create a folder named `Campaign Co-op` somewhere you can write to, such as Documents.
3. Open [GitHub Releases](https://github.com/daltschu22/starcraft-coop/releases). Both players should choose the same release. Expand **Assets** and save the `Campaign-Coop-<build>.exe` file to your new folder.
4. Download [the co-op campaign from ModDB](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). Move the entire `CoopCampaign_v1.2.3.35.zip` file into the same folder. Leave the ZIP intact. No difficulty add-ons are required.
5. Open the launcher EXE. Under **Campaign source**, click **Check files**. The launcher saves your file locations and displays **StarCraft and all 78 maps verified.**
6. Connect both PCs to the same private network. If playing remotely, join the same private VPN with IPv4 connectivity. Host a room through the launcher.

Your folder should look like this. The numbers and letters in the EXE name vary by release.

```text
Campaign Co-op/
    Campaign-Coop-<build>.exe
    CoopCampaign_v1.2.3.35.zip
```

## Other setup options

- **StarCraft wasn't found.** Click **Browse** and select the StarCraft folder that contains `x86_64`. A common location is `C:\Program Files (x86)\StarCraft`.
- **The map ZIP is elsewhere.** Click **ZIP** and select it. If you just moved it beside the EXE, click **Find files**.
- **The maps are already installed.** Select **ModDB** if a custom campaign is open. Click **Folder** beside **ZIP** and select the parent folder containing both `CoopCampaign` and `CoopCampaignbw`. You can skip the map ZIP if the files match.
- **You downloaded the launcher ZIP.** Use **Extract All** on the `Campaign-Coop-<build>.zip` file from [GitHub Releases](https://github.com/daltschu22/starcraft-coop/releases). Keep the extracted files together. Place the unopened ModDB map ZIP next to `Campaign Co-op.exe` in the extracted folder. Open that EXE.

After changing a path, choose **Check files** again.

**Restore story camera moves** is on by default. If either player clears it before connecting, the room uses the co-op pack's camera behavior. When both leave it on, the briefing shows **Story cameras** on Z04, P01, P10, BP01 and BP04. It restores selected views of the scene without pausing combat. Either player can move their view again immediately. Other missions keep their existing camera cues.

## Host

Choose **Host campaign**, select an episode and a starting mission or resume your saved campaign. Select the network you share with your friend. Use **Open private room**, then **Copy invitation**. Send the code privately to your friend. It grants access to that room.

## Guest

Choose **Join a friend**, paste the entire invitation and select **Join private room**. Check the mission, objectives and your assigned slot. You can review, replay or skip briefing messages independently.

## Mission difficulty

The host can change **Mission difficulty** at every briefing, including retries. **Regular** keeps the co-op pack's balance. **Easy** reduces enemy pressure, weakens selected defenses and increases some mineral and gas deposits near starting bases. The exact changes depend on the mission.

Both players see the same setting. Changing it clears both ready checks, so each player clicks **Ready to play** again. The host's last played setting carries over to the next mission and saved campaign. You can change it again before starting.

## Playing and saving

- Choose **Ready to play** on both PCs. Keep the launcher open. Alt+Tab shows current objectives, the last simulation check and both commanders' resources and unit counts.
- When the mission ends, finish StarCraft's result screen or use **Return to room** in the launcher. Wait for both games to close. The host can continue or retry without sending another invitation.
- The host saves the next mission after both results agree. A disconnect or conflicting result leaves the current mission available. Resuming restarts that mission from the beginning. Use the same host and guest Windows profiles.
- Start the next episode from setup when an episode ends. Your solo saves are separate.
- The launcher plays the pack's voiced briefings. StarCraft runs in-map dialogue and camera changes. Some scenes differ from solo play, and the separate movies between missions are skipped.

## Co-op tips

- **T07** puts the emitter carrier under pressure early. P1 has the SCV. Move the hero to safety and coordinate with P8 for air cover before setting up the rest of the base.
- **BP02** scales its first ambush to the zealots near the new base. Either player can bring both defenders.
- **BP06** still needs the crystal. If you attack the Overmind first, send a worker to collect the crystal while it recovers.
- **BZ05** gives you three game minutes to prepare for the attack. The original solo mission allows six.
- **BT04** can start two ending speeches if both target groups fall together. Agree on one group and leave the other standing through victory to keep the route you picked.
- **BZ02** starts with an automatic battle. P4 receives an SCV with a psi emitter after about two game minutes. Move it west to the pair of drones. Each commander gets one. This also starts the shared economy. P1 can see the briefing and objectives while waiting.

## If an objective seems stuck

Use **Save match report…** in the launcher while playing or after the mission ends. Save it before starting another mission or closing the launcher. Each player can do this independently. The tab-separated file contains the mission ID, difficulty, in-game frames, original trigger numbers, objective IDs, sample counts for both armies and any confirmed outcome. It excludes player names, network addresses, invitations and paths. Nothing is uploaded.

The report tracks progress through mission scripts. It cannot restore a game. When comparing two reports, match the mission and frame numbers. The last **In sync** frame indicates how far the two games agreed.

## If a connection fails

Compare the **CO-OP** codes at the lower right on both PCs. They must match. Different **APP** codes are fine. If the CO-OP codes differ, use the same launcher download and a new invitation. The game check runs automatically. Build 13515 is the currently verified StarCraft client.

Confirm the host chose a reachable private adapter. A guest Wi-Fi network with device isolation can prevent communication. The host uses a temporary TCP port for the room and a temporary UDP port for the game. Use only a trusted private network. The launcher makes no router or firewall changes.

## Updating and removing the launcher

Close both games and launchers. Each player downloads the new EXE or launcher ZIP from [GitHub Releases](https://github.com/daltschu22/starcraft-coop/releases). Open the new EXE or extract the launcher ZIP into a fresh folder. Use the same Windows profiles as before. To remove the app, delete your launcher download and any extracted launcher folder. The single-file edition stores verified copies under `%LOCALAPPDATA%\StarCraft Co-op\Builds`. You can remove that Builds folder after closing the launcher.

Keep the rest of `%LOCALAPPDATA%\StarCraft Co-op` to preserve your settings, player identity and host checkpoints. Share the GitHub Releases link with your friend. Keep your profile and used invitations private.

## About this build

This is a free unofficial fork of [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) for private co-op. It uses a modified ShieldBattery game DLL with the original startup helper. Keep the distribution and all notices together. Never use it with Battle.net.

The launcher contains no StarCraft installation, campaign maps or dialogue recordings. Both PCs read their own local files. To prevent split results, the launcher checks the last enemy Nexus before the P07 retreat, synchronizes the P10 opening objectives and skips a one-second wait after the BZ02 target falls. BP02 also handles defender counts that could stall the rescue. These changes apply only to verified temporary copies. The original archive stays intact.

Campaign conversion by R4Z0R84, TyrZ and Radio_Free_Zerg. See the [project](https://github.com/daltschu22/starcraft-coop) for the patches and gameplay audit. Third-party credits and terms are included under bin, lib and licenses.

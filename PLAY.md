# Campaign Co-op for Windows

## Before you play

1. Both players need 64-bit Windows and StarCraft installed through Battle.net. Start with the [free StarCraft client](https://shieldbattery.net/faq). [Blizzard sells the HD graphics separately](https://us.forums.blizzard.com/en/starcraft/t/how-to-unlock-starcraft-remastered-for-free/122/2). Close StarCraft before starting.
2. Make a permanent **Campaign Co-op** folder for the launcher EXE. If you have the launcher ZIP, choose **Extract All** and keep its files together. Move [CoopCampaign_v1.2.3.35.zip](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update) beside the EXE you will open. Keep this map ZIP intact. You can skip the download if the maps are already installed.
3. Open the launcher. Use **Browse** to locate StarCraft if needed. **Find files** looks for the map ZIP beside the launcher. If you keep it elsewhere, select **ZIP** once. For installed maps, choose **Folder** and select the directory containing `CoopCampaign` and `CoopCampaignbw`. Choose **Check files** to verify and remember your paths. Each player can use a different location or format.
4. Connect both PCs to the same private LAN or a shared private VPN with IPv4 connectivity. No public matchmaking service is involved.

**Restore story camera moves** is on by default. If either player clears it before connecting, the room uses the co-op pack's camera behavior. When both leave it on, the briefing shows **Story cameras** on Z04, P01, P10, BP01 and BP04. It restores selected views of the scene without pausing combat. Either player can move their view again immediately. Other missions keep their existing camera cues.

## Host

Choose **Host campaign**, select an episode and a starting mission or resume your saved campaign. Select the network you share with your friend. Use **Open private room**, then **Copy invitation**. Send the code privately to your friend. It grants access to that room.

## Guest

Choose **Join a friend**, paste the entire invitation and select **Join private room**. Check the mission, objectives and your assigned slot. You can review, replay or skip briefing messages independently.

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

Use **Save match report…** in the launcher while playing or after the mission ends. Save it before starting another mission or closing the launcher. Each player can do this independently. The tab-separated file contains the mission ID, in-game frames, original trigger numbers, objective IDs, sample counts for both armies and any confirmed outcome. It excludes player names, network addresses, invitations and paths. Nothing is uploaded.

The report tracks progress through mission scripts. It cannot restore a game. When comparing two reports, match the mission and frame numbers. The last **In sync** frame indicates how far the two games agreed.

## If a connection fails

Compare the **CO-OP** codes at the lower right on both PCs. They must match. Different **APP** codes are fine. If the CO-OP codes differ, use the same launcher download and a new invitation. The game check runs automatically. Build 13515 is the currently verified StarCraft client.

Confirm the host chose a reachable private adapter. A guest Wi-Fi network with device isolation can prevent communication. The host uses a temporary TCP port for the room and a temporary UDP port for the game. Use only a trusted private network. The launcher makes no router or firewall changes.

## Updating and removing the launcher

Close both games and launchers. Each player opens the new EXE or extracts the new launcher ZIP into a fresh folder. Use the same Windows profiles as before. To remove the app, delete your launcher download and any extracted launcher folder. The single-file edition stores verified copies under `%LOCALAPPDATA%\StarCraft Co-op\Builds`. You can remove that Builds folder after closing the launcher.

Keep the rest of `%LOCALAPPDATA%\StarCraft Co-op` to preserve your settings, player identity and host checkpoints. Share only the launcher download. Keep your profile and used invitations private.

## About this build

This is a free unofficial fork of [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) for private co-op. It uses a modified ShieldBattery game DLL with the original startup helper. Keep the distribution and all notices together. Never use it with Battle.net.

The launcher contains no StarCraft installation, campaign maps or dialogue recordings. Both PCs read their own local files. To prevent split results, the launcher checks the last enemy Nexus before the P07 retreat, synchronizes the P10 opening objectives and skips a one-second wait after the BZ02 target falls. BP02 also handles defender counts that could stall the rescue. These changes apply only to verified temporary copies. The original archive stays intact.

Campaign conversion by R4Z0R84, TyrZ and Radio_Free_Zerg. See the [project](https://github.com/daltschu22/starcraft-coop) for the patches and gameplay audit. Third-party credits and terms are included under bin, lib and licenses.

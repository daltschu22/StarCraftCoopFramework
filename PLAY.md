# StarCraft Mod Framework for Windows

On **Home**, use **Custom maps & mods** for your own games or **Open story campaigns** for the two-player StarCraft and Brood War missions. If you have v0.3.0, follow [its guide](https://github.com/daltschu22/StarCraftModFramework/blob/v0.3.0/PLAY.md) and share the map files yourself.

## Start on both PCs

1. Install **StarCraft** through the [Battle.net desktop app](https://us.forums.blizzard.com/en/starcraft/t/sc-and-sc-r-installation-guide/27) on 64-bit Windows. The [free edition](https://shieldbattery.net/faq) works. Close the game.
2. Run the same version of `StarCraftCoopLauncher-<version>.exe` on both PCs. You only need one launcher download. See [updating the launcher](#updating-and-removing-the-launcher) for later releases.
3. Connect both PCs to the same private network or VPN with IPv4 support.

## If a download is blocked

If Chrome says **Virus detected**, leave the file blocked. Open **Windows Security → Virus & threat protection → [Protection history](https://support.microsoft.com/en-us/windows/security/windows-security/protection-history-in-the-windows-security-app)** or the alert history in your antivirus. Report the detection name, filename and [release version](https://github.com/daltschu22/StarCraftModFramework/releases) without sharing personal paths. Keep your antivirus and firewall on.

The Windows EXE has no Authenticode signature. The release’s `Checksums-<version>.txt` can confirm that a file matches the download. A matching hash alone can’t tell you whether a file is safe.

## Find a game

- **Resume campaign** opens the most recently played host or solo campaign save in setup. Check the mission, difficulty and network, then open a private room for the same guest. Opening an unused room leaves your last played save in place.
- **Library** lists story saves and your ten most recent custom games. Select a game to see its details. For other saves on the same pack, use the **Campaign** list in setup. Keep older versions in separate folders to resume their saves. **Remove from list** keeps the game files and saves.
- **Join a friend** is on Home. Paste the invitation there. If you already have a custom pack, open it first and choose **Join a friend** in setup.
- **Home** returns to the game picker. **Esc** backs out of menus or cancels changes to settings. Use **Leave room** to disconnect.

## Choose your maps

### Mods and solo scenarios

Under **Custom maps & mods**, choose **Open file…** for a single map, a trusted ZIP or `mod.json`. Leave ZIPs compressed. For an unpacked mod, choose **Open folder…** and select the whole project. Opening just the inner map or `campaign.json` skips the mod’s assets and gameplay rules.

If your friend has a data project with `campaign/` and `assets/` side by side, ask for just those folders and the optional `assets.json` checksum list. Both players select their parent with **Open folder…**.

Only open mods you trust. The included Lua client runs compatible scripts when you play. Scripts can change gameplay, draw controls and play sounds.

**Game settings → Ask before running Lua scripts** is off by default. Turn it on and select **Save settings** to require **Allow scripts** for each mod you open, reload or download. Each player controls this on their own PC.

**Mod details → Revoke access** blocks scripts for the current selection. Reopening or reloading the pack applies your setting again.

If a pack targets another Lua client, the launcher can use its included client when it supports the listed features. Gameplay may differ. Use the same launcher on both PCs. Your pack code and saves stay the same.

If you still see **Different script client**, use the launcher the author built for or ask them to rebuild with your Map Kit version. For **Native extension required**, ask whether the author has a Lua version.

**Developer options…** is for [separately reviewed native clients](custom/MODS.md#require-a-separate-game-client). Each player must supply a trusted full SHA-256 independently of the pack, select the local DLL and approve it. A DLL can access your Windows files. **Mod details → Forget client**, reloading, switching packs or closing the launcher clears approval.

Open **Mod details** to review the version, game build, number of assets, changes to units and weapons, and any per-player bonus. Click **Check files**. Reopen the project after editing it. The launcher verifies the files and stages copies without changing the original map or game installation.

- **One human** — Choose **Play solo**. You need only one PC and a supported StarCraft installation. Finish the game or use **End solo game**. No room or co-op checkpoint is required.
- **Two humans** — Compare pack and CO-OP codes with your friend and follow the host and guest instructions below. Changes to a mod create a separate save. Reopen the earlier version to resume its campaign.

**Solo campaigns** show a campaign selector. Pick a new story or a saved mission, choose Regular or Easy when available, then select **Play solo**. Winning saves the next mission on this PC. A defeat keeps the current mission. At the same difficulty, a script autosave can restore progress within that mission. Select **Start mission over without its autosave** to discard it. A standalone solo map still starts fresh.

**Mission hubs** let you choose a destination inside a playable map. The game restarts on each destination. Return to the hub after a win and finish the remaining jobs to unlock the exit. Repeating a job counts once.

**Review previous saves** appears when a mod update lists an older pack you played. Review the mission and difficulty, then choose **Copy and select**. The copy starts at that mission with completed objectives and saved choices from prior wins. The original checkpoint and any mid-mission autosave remain with the old pack. Both co-op players still need the same updated pack.

Audio preferences are separate for each mod. Switch back with **Home → Open story campaigns**, or reopen your earlier custom campaign. Private game logs remain available after you leave. A mod cannot add an executable plugin or replace the launcher.

### Custom map or campaign

Open the same files on both PCs or [download a pack from the host](#download-a-pack-from-the-host). You can also drop a file or folder on **Custom maps & mods**.

- **One file** — Choose **Open file…** for a trusted `.scm`, `.scx` or custom campaign ZIP.
- **A campaign folder** — Copy the whole folder, including any `campaign.json` and subfolders. Choose **Open folder…** and select that folder. You can also use **Open file…** to select `campaign.json` inside it.

Compare the pack codes, click **Check files** on both PCs, then [host](#host) or [join](#guest). The host chooses the mission.

**Mod details** shows **Host saves shared choices** for campaigns that remember decisions across maps. Only the host keeps the campaign database. Both players receive the shared choices when the mission starts. A loss, disconnect before agreement or disputed result leaves the previous choices intact. These packs require a launcher with saved script choices on both PCs.

### Download a pack from the host

Use the same launcher build on both PCs. A private invitation admits one guest. Only share content you have permission to distribute.

1. The host opens a custom co-op map, project or kit ZIP. Under **Host campaign**, check **Offer this pack to my guest if missing** before opening the room. Sharing is off by default.
2. The guest pastes the invitation under **Join a friend** on the home screen and clicks **Join private room**. No map selection is needed first. If the selected pack already matches, the room skips the transfer.
3. Check the title, size and pack code with the host. Only accept a trusted project. **Download and join** receives a verified copy over the private room. The guest can cancel at any time. A partial transfer is discarded.
4. The offer tells you if the pack includes Lua scripts. If you enabled the prompt, choose **Allow scripts** after the download to continue. The room never sends or approves a native client. The launcher checks both packs, maps and slots before play. Both players still have to ready up.

The pack includes all its missions, rules and declared assets, which can include Lua source. The launcher keeps the ZIP in its profile under `Downloads`. Reopen it from **Library**. The host's save, game client, unrelated project files, the StarCraft installation and the reference campaign are never offered. If the host updates the pack, the guest gets another prompt. A new download keeps the old copy. If you decline or the connection closes, open a new room to try again.

### StarCraft and Brood War co-op campaigns

For these six campaigns, both players need [StarCraft Cooperative Campaign v1.2.3 (Bug Fix Update) from ModDB](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). **Do not extract** `CoopCampaign_v1.2.3.35.zip`. The launcher applies the mission fixes and offers Regular and Easy from this one pack. You can skip the separate difficulty add-ons.

1. Choose **Open story campaigns** on **Home**.
2. Click **Choose map ZIP…** and select the downloaded file. If the ZIP is beside the launcher, click **Find maps**. You can also drop the original `CoopCampaign_v1.2.3.35.zip` on **Custom maps & mods** to go straight to story setup.
3. Click **Check files**. Once both PCs show **StarCraft and all 78 maps verified**, one player can [host](#host) and the other can [join](#guest).

## Other setup options

- **StarCraft wasn't found.** Open **Game settings** and click **Find StarCraft** or **Browse…** to select the StarCraft folder containing `x86_64`. Click **Save settings**. This location applies to every map, mod and campaign.
- **The maps are already installed.** Choose **Home → Open story campaigns** if a custom campaign is open. Click **Installed maps…** and select the parent folder containing both `CoopCampaign` and `CoopCampaignbw`. You can skip the map ZIP if the files match.
- **You downloaded the launcher ZIP.** Use **Extract All** on `StarCraftCoopLauncher-<version>.zip` from [GitHub Releases](https://github.com/daltschu22/StarCraftModFramework/releases/latest). Keep the extracted files together. Open `Campaign Co-op.exe` in the extracted folder.

After changing a path, choose **Check files** again.

### Camera controls

To see more of the map during play, open **Game settings**, check **Allow extended zoom out** and click **Save settings**. This option starts off and applies only to your PC. Your teammate can leave it off.

Each mission starts at 100%. Scroll down to zoom out in steps of 10 percentage points, scroll up to move closer or press **Home** to return to 100%. At 50% you can see twice as far across and down. Small maps may stop sooner. Zooming out keeps the fog of war in place.

In **Game settings**, **Move the camera to story scenes** is on by default for the six community campaigns. If either player clears it before connecting, the room uses the co-op pack's camera behavior. When both leave it on, the briefing shows **Story cameras** on Z04, P01, P10, BP01 and BP04. It restores selected views of the scene without pausing combat. Either player can move their view again immediately. Other missions keep their existing camera cues.

**Game settings** also lets you limit the game window size and frame rate, turn menu sounds on and turn the Home animation off. Enable **3 seconds to cancel Ready in co-op** for a short delay before sending your vote. Click the countdown to cancel it.

## Host

Choose **Host campaign**, then select a starting mission or resume your saved campaign. Community campaigns also have an episode picker. Choose **Difficulty**. **Map preview** shows the objectives, player slots and a terrain sketch when available.

Select the network you share with your friend. The launcher remembers the network after a successful briefing. **Open private room** checks your files before you can **Copy invitation**. Send the code privately to your friend. Keep the waiting room open. **Show invitation** reveals the code if you need to copy it manually.

## Guest

Choose **Join a friend**, paste the entire invitation and select **Join private room**. Check the mission, objectives and your assigned slot. You can review, replay or skip briefing messages independently.

## Mission difficulty

New campaigns start on **Regular**. The host can select **Easy** before opening the room or change the difficulty at each briefing, including retries. Custom campaigns offer Easy on missions where the author supplies an Easy map. A mission without that option uses Regular.

In the six community campaigns, **Regular** keeps the co-op pack's balance. **Easy** reduces enemy pressure, weakens selected defenses and increases some mineral and gas deposits near starting bases. The exact changes depend on the mission.

Both players see the same setting. Changing it clears both ready checks, so each player clicks **Ready to play** again. The host's last played setting carries over to the saved campaign and the next mission when available. You can change it again before starting.

## Playing and saving

- When your friend joins, both PCs check the connection and files. In the briefing, use **Pause**, **Resume**, **Replay** or **Skip** at your own pace. Check your player number each mission. **StarCraft starts automatically after both players confirm Ready to play.** Keep the launcher open. Alt+Tab shows current objectives, the last simulation check and both commanders' resources and unit counts.
- When the mission ends, finish StarCraft's result screen or use **Return to room** in the launcher. Wait for both games to close. The host can continue or retry without sending another invitation.
- The host saves the next mission after both results agree. A disconnect or conflicting result leaves the current mission available. Use the same host and guest Windows profiles.
- **Mods with mid-mission autosaves** can rebuild a battle after a disconnect or defeat. Reopen the same pack, select the host's saved campaign and rejoin the room. **Continue from autosave** uses the saved difficulty. **Restart mission** clears that autosave when the new attempt starts. The map reloads and the mod restores what it recorded. Other campaigns restart the current mission from its beginning.
- Start the next episode from setup when an episode ends. Your solo saves are separate.
- For the community campaigns, the launcher plays the pack's voiced briefings. StarCraft runs in-map dialogue and camera changes. Some scenes differ from solo play, and the separate movies between missions are skipped.

## Co-op tips

- **T07** puts the emitter carrier under pressure early. P1 has the SCV. Move the hero to safety and coordinate with P8 for air cover before setting up the rest of the base.
- **BP02** scales its first ambush to the zealots near the new base. Either player can bring both defenders.
- **BP06** still needs the crystal. If you attack the Overmind first, send a worker to collect the crystal while it recovers.
- **BZ05** gives you three game minutes to prepare for the attack. The original solo mission allows six.
- **BT04** can start two ending speeches if both target groups fall together. Agree on one group and leave the other standing through victory to keep the route you picked.
- **BZ02** starts with an automatic battle. P4 receives an SCV with a psi emitter after about two game minutes. Move it west to the pair of drones. Each commander gets one. This also starts the shared economy. P1 can see the briefing and objectives while waiting.

## If an objective seems stuck

Use **Save match report…** in the launcher while playing or after the mission ends. Save it before starting another mission or closing the launcher. Each player can do this independently. The tab-separated file contains the mission ID, difficulty, in-game frames, original trigger numbers, objective IDs, sample counts for both armies and any confirmed outcome. It excludes player names, network addresses, invitations and paths. Nothing is uploaded.

New co-op reports include the map slots and a short code for this attempt. Open `review/index.html` from the extracted Map Kit and load one report to inspect your economy and army over time. Load the other player's report from the same attempt to compare events. Reports cover recorded samples and cannot restore a game.

When the game reports a saved replay, look for `replay.json` in that attempt’s **Game logs** folder. It records the local replay path and the map and mod hashes. Keep it private. The game controls replay creation and the launcher does not copy the replay. Playback with scripts, large maps or replacement data may differ or fail. Use the campaign save to resume progress.

## If a connection fails

On **both PCs**, select **Logs → Open latest log** or **Open connection log** on the error screen. You can also press **Win + R** and paste `%LOCALAPPDATA%\StarCraft Co-op\connection.log`. The log stays there after the room closes. Look for the last `failure` line on each PC. A line marked `peer` came from your friend’s launcher. If one side says `ROOM_CLOSED`, check the other side for the first error.

The connection log uses UTC and records the launcher build, host or guest role, startup steps and known errors. It omits invitations, addresses and credentials. Once the file reaches 256 KB, the launcher keeps one older copy as `connection.previous.log`.

For the original error, choose **Logs → Game logs** or **Open game logs** on the error screen. Each attempt has a folder under `%LOCALAPPDATA%\StarCraft Co-op\GameLogs` named by UTC time, role and mission. Check `launcher.log` for the launcher error and `logs\coop.0.log` for the game client’s full messages.

**Keep full logs private.** They can contain chat, paths, network addresses and credentials. Nothing is uploaded. Share only the relevant lines after reviewing them. Closing the room or retrying keeps earlier logs. You can delete old attempt folders from GameLogs after closing the launcher.

Compare the **CO-OP** codes at the lower right on both PCs. They must match. Different **APP** codes are fine. If the CO-OP codes differ, use the same launcher download and a new invitation. The game check runs automatically. Build 13515 is the currently verified StarCraft client.

Confirm the host chose a reachable private adapter. A guest Wi-Fi network with device isolation can prevent communication. Both launchers test the game connection before the briefing and again when you’re ready. If direct UDP fails, they automatically try the encrypted room connection. Look for `verified before launch via room` in the log. If both checks fail, StarCraft stays closed and you keep your attempt. The launcher makes no router or firewall changes.

## Updating and removing the launcher

On **Home**, choose **Updates** or the highlighted **Update** button. Review the release notes, then choose **Update and restart** or **Later**. Each player updates their own PC. Finish the game and leave the room first. No download starts until you choose to update.

The launcher checks GitHub for a stable release when it opens. Turn off **Check GitHub for launcher updates on startup** in **Game settings** to check manually. You can keep playing offline. The check sends no maps, saves or invitations.

Both the EXE and ZIP editions download a new portable EXE. The launcher verifies its release signature and file hash before asking Windows to run it. If Windows [blocks a file](#if-a-download-is-blocked), leave it blocked. Your original files stay in place. The same shortcut opens the updated launcher next time. Hold **Shift** while opening the original to skip the saved update.

**No Updates button?** Close the launcher and get the EXE or ZIP from [GitHub Releases](https://github.com/daltschu22/StarCraftModFramework/releases/latest). Open the new EXE or extract the ZIP into a fresh folder. Use the same Windows profile.

To uninstall, close the launcher and delete the original download, any extracted player folder and the `Builds` and `Updates` folders under `%LOCALAPPDATA%\StarCraft Co-op`.

Keep the rest of `%LOCALAPPDATA%\StarCraft Co-op` to preserve your settings, player identity and host checkpoints. Share the GitHub Releases link with your friend. Keep your profile and used invitations private.

## About this build

This is a free unofficial fork of [ShieldBattery](https://github.com/ShieldBattery/ShieldBattery) for private co-op. It includes the original startup helper and separate ShieldBattery game clients for ordinary games and Lua packs. Keep the distribution and all notices together. Never use it with Battle.net.

The launcher contains no StarCraft installation, campaign maps or dialogue recordings. Both PCs read their own local files. The framework applies [six mission fixes](docs/SINGLE-PLAYER.md#what-the-launcher-fixes) to verified temporary copies of the community maps. The originals stay intact.

Campaign conversion by R4Z0R84, TyrZ and Radio_Free_Zerg. See the [project](https://github.com/daltschu22/StarCraftModFramework) for the patches and gameplay audit. Third-party credits and terms are included under bin, lib and licenses.

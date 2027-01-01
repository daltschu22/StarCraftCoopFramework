# Test a development build

Use a 64-bit Windows PC with StarCraft installed through Battle.net. This preview targets build 1.23.10.13515. Both players should extract the full player ZIP to separate PCs, close StarCraft and open `Campaign Co-op.exe`. This preview keeps separate saves.

This ZIP is for a local source build. The normal Windows download includes Lua and keeps the standard profile. In a development build the client depends on the base you selected. The included Lua client runs compatible scripts by default. Enable **Game settings → Ask before running Lua scripts** to require **Allow scripts** on this PC. If a Lua pack requests a different client, check the launcher and kit versions. For a reviewed native build, open **Developer options…**, enter the full SHA-256 from your independent review, then choose and approve the file.

## Find a game

**Resume campaign** takes the host to the latest played checkpoint. **Library** lists story saves and up to ten recent custom games. Choose the same version to resume. **Remove from list** keeps the files and saves. Reopening a game checks its identity and follows this PC’s script settings. Native extensions still require independent approval.

**Home** lets you start a different game or paste a private invitation. **Esc** backs out of menus. Use **Leave room** to disconnect. In setup, **Map preview** shows available objectives, terrain and player starts from a temporary copy.

**Game settings** includes a window size limit, frame limit, menu sounds, Home animation and an optional three-second window to cancel a ready vote. At the briefing, use **Pause**, **Resume** or **Skip**. A difficulty change cancels pending votes and both players must confirm again.

## Play your own map

For mods, select a trusted `mod.json` or kit ZIP with **Open file…**. Select the outer manifest to include the assets and rules. **Mod details** shows what you selected. Older base builds cannot load asset overrides. A solo mod or loose one-human map offers **Play solo** and leaves co-op saves alone.

For a shared folder with `campaign/`, `assets/` and an optional `assets.json`, choose **Open folder…** on the parent. Both players need the same mod-capable launcher. Keep other launchers and DLLs out of the folder.

1. Choose **Open file…**. Select a trusted two-player `.scx` or `.scm` map, `campaign.json` or a ZIP prepared with the map kit. **Open folder…** opens an unpacked project.
2. If you both have the pack, compare the pack codes and click **Check files**. Otherwise the host can check **Offer this pack to my guest if missing**. No ModDB download is needed for custom maps.
3. Connect to the same LAN or private VPN. The host selects a mission or save, chooses a private network, opens the room and shares the invitation privately. On the other PC, choose **Join a friend**, paste the invitation and select **Join private room**. You can do this without opening a map first.
4. If the guest gets a download offer, compare the pack code and size before choosing **Download and join**. Accept only trusted packs. The ZIP includes maps, rules and declared assets, potentially including Lua scripts. The guest keeps a copy in the preview profile under `Downloads`. A required game client DLL needs separate approval and never comes from the room.
5. Review the briefing. If the author included an Easy variant, the host can change the difficulty for this mission. Both players click **Ready to play**.

For packs marked **Host saves shared choices** under **Mod details**, start on matching launchers. The host keeps your campaign database. The room shares the mod's saved choices with the guest before each mission. A new campaign starts empty. If the launchers disagree, retry from the host's last checkpoint.

Keep the window open between missions. Both wins advance, both losses retry, and a disconnect retains the checkpoint. Progress is stored on the host for the same pair and campaign version. **Reload maps** picks up editor changes. After an edit each player needs the same updated files. Keep the previous version to resume its saves.

## Play the reference campaign

Choose **Home → Open story campaigns** to return to the [StarCraft and Brood War co-op campaign](https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update). Select `CoopCampaign_v1.2.3.35.zip` or the installed map folder. The launcher retains the co-op fixes, difficulty choices and optional camera corrections for these maps. Thanks to R4Z0R84, TyrZ and Radio_Free_Zerg for their original conversion, and to TheHuntress and Smackstar for the balance work.

This unsigned Windows preview is for private games. Use files from authors you trust. Keep the launcher separate from Battle.net. Only the reference campaign has been exercised with the original campaign audit. Verify custom missions with an actual pair before relying on progression.

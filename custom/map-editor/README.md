# Visual map editor

Paint terrain, draw locations and compose standard scenario triggers offline. Open [index.html](index.html) in a current browser. Try **River crossing** to learn the tools without a game installation. Practice edits belong to that example only.

## Make an editable project

Keep the original map in a separate directory. Open PowerShell in the extracted Map Kit folder and substitute your paths. For an SCM input, keep the SCM extension on the new map.

```powershell
$map = 'C:\Maps\Base.scx'
.\coop-pack.exe map-editor $map 'C:\Maps\base.json'
Start-Process '.\custom\map-editor\index.html'
```

Select **Open project** and choose `base.json`. The browser reads the terrain, placement markers, locations, bounded map text and editable triggers from this file. The kit keeps the source archive separate. These JSON files can include map design and text. Keep them out of your distributed campaign.

## Paint and inspect the battlefield

- Use **Terrain** to pick a tile from the source palette. Shift-click or right-click a map tile to sample its exact ID. Brush strokes interpolate between pointer positions. **Rectangle** paints the inclusive bounds of a drag. **Fill** follows adjacent cells with the same ID along the four cardinal directions. **Restore** paints the original cells back.
- Choose **Copy pattern** and drag across a bridge, ramp or other arrangement of tiles. **Stamp** places the copied pattern at the cursor’s upper-left corner. At an edge only cells inside the map change. Units, doodads and locations stay in place.
- Use **Fit** or **+** and **−** to zoom. Drag with the middle mouse button or select **Pan** to move. Turn on the grid and zoom in until tiles are at least five screen pixels wide. The crosshair readout shows zero-based tile coordinates and any placement at the cursor.
- Focus the map and use the arrow keys and Space to draw. For rectangles and locations, press Space at opposite corners. Escape cancels. Use Ctrl+Z and Ctrl+Y for undo and redo. The editor remembers up to 48 changes.
- Colors distinguish tile groups and variations. For a Classic terrain preview, select **Load tileset** and choose your own matching CV5, VX4 or VX4EX, VR4 and WPE files together. The preview resolves up to 8,192 different IDs and uses only the selected terrain art. **Clear tileset** returns to schematic colors. No artwork is included or exported.
- Each edit writes the corresponding MTXM terrain ID and the same cell in TILE when present. Only existing IDs from the original map are available. The editor leaves ISOM, doodads, fog, and unit placements intact. It does not generate connecting slopes or validate collision and build space. Check edges, ramps, mining, start locations, and choke points in game. An isometric editor can regenerate terrain when it saves.

## Script an arrival

1. Select **Locations**, choose an empty slot, then draw a box across open terrain. Each tile spans 32 game pixels. The slot keeps its name index and altitude flags. Moving an existing location affects every script that references it. Location 64 remains reserved for Anywhere.
2. Select **Triggers** and **+ Trigger**. Choose P1 and P2 under **Run for** to create one wave per player. Choose a single owner for a shared event that should run only once.
3. Change the first condition to **Elapsed time**, select **At least** and enter 24 seconds.
4. Change the first action to **Create units**. Set count 3, Current player, unit ID 0 for Marines and the location you just drew. The map highlights the selected trigger's locations. Place the two teams at separate locations with separate records if needed.
5. Use **+ Action** for another operation and **↑** to change its order. Add **Preserve trigger** only when repeated execution is intentional. An elapsed-time threshold stays true and can create units repeatedly if preserved.

Conditions in a record must all hold. Supported conditions include elapsed time, countdown, switch, unit count or presence, kills, resources, opponent count, Always and Never. Actions include victory, defeat, draw, preservation, waits, creation, movement, removal, orders, timers, switches, modifying resources, setting objectives, displaying existing text, centering the view and pinging the minimap. The text selector uses entries from the first 1,024 map strings. Unit and technology IDs can be looked up in the kit’s balance editor.

Records containing unsupported operations, unusual owners or individually disabled rows are read-only. Original records keep their positions. To retire an editable trigger without renumbering the others, clear **Enabled**. **Duplicate** appends a disabled copy to edit and enable separately. Only newly appended triggers can be removed. Check victory and defeat for both players and any campaign branch markers after changing ownership or conditions. Native melee maps permit terrain edits only where compatible with their setup and cannot accept scenario triggers.

## Preview and export a copy

Choose **Export edits** and put the downloaded `map-edits.json` beside your project JSON. To resume later, open the project first, then open the edits with the same button.

```powershell
$edits = 'C:\Maps\map-edits.json'
$new = 'C:\Maps\New.scx'
$preview = .\coop-pack.exe map-editor $map --edits $edits | ConvertFrom-Json
if (!$preview.ok) { throw $preview.error }
$preview.warnings
$preview.reviewInGame
```

After reviewing the changes, export to a fresh filename.

```powershell
$copy = .\coop-pack.exe map-editor $map $new --edits $edits | ConvertFrom-Json
if (!$copy.ok) { throw $copy.error }
if ($copy.scenarioSha256 -ne $preview.scenarioSha256) { throw 'The scenario changed after preview.' }
.\coop-pack.exe inspect $new --before $map --details
```

For a solo map add `--solo` to the inspection command. The same preview and export checks run on a scratch copy using the source archive’s SHA-256. The kit reopens the edited map, checks every scenario byte, and inspects the player setup. If the source has changed, create a new project from it. The comparison reports original and changed record numbers. Check the exported map in game before sharing.

Use ordinary unprotected maps with one or two human players, standard triggers, and complete terrain and placement sections. The editor accepts up to 512 × 512 tiles, 8,192 placements, 8,192 trigger records and 255 locations. Each record supports up to 16 conditions and 64 actions. Projects and edits are limited to 16 MiB each. The editor does not create new scripts, execute maps, or send data to a server.

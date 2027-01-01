# Check a ground route before playtesting

Use `coop-pack terrain` on a single SCM or SCX to compare the same route at several square widths. Try a production exit to its rally point, then the rally point to a staging area near the target. The command reads the map and prints JSON. It never changes terrain, game pathfinding or unit limits.

## Check actual terrain flags

Save this example as `C:\Maps\routes.json` for a map of at least 64 × 64 build tiles. Coordinates, widths and distances are in **pixels**, measured from the top left. These widths illustrate a comparison. Choose sizes appropriate to your mod.

```json
{
  "footprints": [16, 32, 48],
  "routes": [
    { "from": [448, 976], "to": [1600, 976] },
    { "from": [1600, 976], "to": [1600, 384] }
  ]
}
```

Supply a folder containing your own matching classic tileset files. For example, a Badlands map needs both `badlands.cv5` and `badlands.vf4` directly inside the folder. The other file stems are `platform`, `install`, `ashworld`, `jungle`, `desert`, `ice` and `twilight`. Keep the data local and separate from your shared project. The kit includes no tileset files.

```powershell
.\coop-pack.exe terrain C:\Maps\Basin.scx C:\Maps\routes.json C:\MyTilesets
```

The map's [ERA](https://docs.scmjs.dev/chk/era/) selects the file pair. Each [MTXM tile](https://docs.scmjs.dev/chk/mtxm/) selects a CV5 entry. The checker uses the walkable bit of each of its sixteen [VF4 minitiles](https://wiki.staredit.net/wiki/Terrain_Format). Check the reported file hashes if a mod ships replacements. A correctly sized file from a different revision can still give misleading results.

Optionally add `"blocked": [[512, 928, 96, 64]]` to the recipe to mark a building, mineral wall or planned obstacle. Each rectangle is `[left, top, width, height]` in multiples of eight pixels. Static walkability ignores unit records, so add obstacles explicitly.

## Plan a choke without tileset files

Save the following as `C:\Maps\choke.json`. On a 64 × 64 map it describes a wall with a single 32-pixel opening. The first two widths fit. A 48-pixel square cannot pass. On taller maps, extend the lower wall to the bottom or the search may find another way around.

```json
{
  "planning": "open",
  "blocked": [[960, 0, 32, 960], [960, 992, 32, 1056]],
  "footprints": [16, 32, 48],
  "routes": [{ "from": [448, 976], "to": [1600, 976] }]
}
```

```powershell
.\coop-pack.exe terrain C:\Maps\Basin.scx C:\Maps\choke.json
```

Planning uses the map dimensions and **ignores actual terrain flags**. Use `"planning": "blocked"` with an `open` rectangle list to draw corridors instead. Blocked rectangles apply last. Omit both `planning` and `open` when supplying tileset data.

## Read the report

- `allConnected` means every requested check found a route. A valid report can contain failures. Check this field when automating reviews.
- `largestConnected` is the largest tested width that got through, or `null`. A smaller width succeeding where a larger one fails suggests a bottleneck. Check both endpoints first.
- `blocked` means the footprint does not fit at the reported start, goal or both. Move the endpoint or clear the spawn area.
- `disconnected` means both endpoints fit but no route connects them. `closest` is a reachable center nearest the goal by horizontal plus vertical distance. When available, `tightSpot` marks the first interior point on a route for the previous footprint where the larger square cannot fit. Inspect that point in the editor. Another part of the route may also need widening.
- `connected` includes a shortest four-direction grid distance. Check the snapped `from` and `to` centers in each result. Centers shift by up to four pixels per axis to put the footprint edges on the eight-pixel grid, with ties toward the right or bottom. No diagonal corner cutting is allowed.

Use ordinary non-EUD exports up to 512 × 512 tiles with one complete MTXM section. Request 1–8 increasing widths from 8 to 512 pixels in steps of eight, 1–128 routes, and up to 1,024 rectangles per list. Split large reviews into batches. A batch can cover 67,108,864 walk cells across its route and width combinations, or 16 combinations on a 512 × 512 map.

This is a static geometry check. Actual unit collision boxes, region links, ramps, doors, traffic and orders can change the outcome. Test the route with the real units, buildings and army sizes in game. For starting armies, see [Formations](FORMATIONS.md).

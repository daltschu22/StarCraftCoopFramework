# Replace graphics and sounds

Use `coop-pack.exe reskin` with a trusted mod and art or audio you have permission to distribute. It copies individual game resources into a fresh project, previews the result and optionally exports a new verified ZIP. The source project and its checksum list stay intact. Keep the earlier ZIP to resume an existing save.

Use `coop-pack.exe init` first for a loose map or campaign. For a project with a separately reviewed native client, start from the clean data mod with its client requirement declared in `mod.json`. Keep the client DLL outside the project.

## Prepare a recipe

Put `skin.json` and the replacement files in a separate working folder. In this example the new files are `audio/ready.wav` and `art/portrait.webm`. Replace the example targets with the exact resource names your game opens. Run `coop-pack.exe check` on the enclosing mod or its ZIP and paste the full `campaignSha256` into `sourceSha256`.

```json
{
  "sourceSha256": "paste the full campaignSha256 here",
  "replacements": [
    { "target": "sound/custom/ready.wav", "source": "audio/ready.wav" },
    { "target": "portrait/custom/idle.webm", "source": "art/portrait.webm" }
  ]
}
```

- Each `target` starts inside `assets/`. Omit that prefix. A new file adds an override and enables assets if necessary. Existing targets retain their path casing. A target can appear only once, ignoring case.
- A `source` starts beside the recipe. Both paths use forward slashes and ordinary ASCII filenames with letters, digits, spaces, dots, underscores or hyphens. Do not use links or parent paths. Optionally include a lowercase `sha256` on each replacement to pin its exact bytes.
- Match the file extensions. Supported types are `.anim`, `.dds`, `.grp`, `.lod`, `.lof`, `.loo`, `.los`, `.lou`, `.ogg`, `.pcx`, `.png`, `.vr4`, `.wav`, `.webm` and `.wpe`. Export the correct format in your art or audio tool first. The kit copies those bytes as supplied.
- Use the script build tools for `scmod/`. This command preserves the script, client requirement, map bytes, rules and HD preference. Choose the appropriate Classic or HD paths yourself.

## Preview and verify

Run from the Map Kit folder in PowerShell. Use a new ZIP outside the project.

```powershell
$source = '.\Outpost'
$edits = '.\Art changes\skin.json'
$zip = '.\Outpost revised.zip'
$plan = .\coop-pack.exe reskin $source --edits $edits | ConvertFrom-Json
if ($LASTEXITCODE -or !$plan.canPackage) { throw 'Review the recipe and art blockers.' }
$plan.changes
$plan.art
$plan.maps
```

Review each `target` and its before and after hashes. A null `before` means a new resource. For stricter checks, copy each `after` hash into that replacement’s `sha256` field before exporting. Resolve any art blockers first.

```powershell
$built = .\coop-pack.exe reskin $source $zip --edits $edits | ConvertFrom-Json
if ($LASTEXITCODE -or $built.campaignSha256 -ne $plan.campaignSha256) { throw 'Review changes since preview.' }
.\coop-pack.exe verify $zip --sha256 $built.archiveSha256
```

Read the art warnings. The kit does not decode every format or check whether an override is requested. Test the new ZIP in Classic and HD as appropriate. Check animation, selection masks, portraits and audio in game. With a snapshot client, use the kit’s `assets` report to check the paths actually opened. Verify directory clients in game.

# Working with a map author

For a request to prepare, inspect or package StarCraft maps, follow [custom/AGENTS.md](custom/AGENTS.md). The same guide ships at the root of the standalone map kit. Map authors can keep using their existing editor and their own project directories.

In this source checkout, use `(Get-Content -Raw .\local\custom.json | ConvertFrom-Json).kit` to find the last kit built here. If a build is needed, see [the Windows preview instructions](windows/README.md#build-the-map-kit-and-player-preview). Run the packager from the kit folder with absolute paths to the selected maps. Keep the original maps intact.

For a normal custom map, start with `inspect`. When asked to adapt a map, follow the [map readiness playbook](custom/MAP-READINESS.md). Use the author's source when available and verify the new export with `inspect --before`. Report what changed and what still needs a two-player playtest. Single maps can be opened directly. Use the campaign manifest when the author wants explicit ordering, alternate difficulties, branching or briefing overrides. Keep rules specific to the ModDB campaign separate from custom content.

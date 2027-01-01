# Build a standalone map kit, or a kit and a preview from an extracted launcher.
[CmdletBinding()]
param([string]$Base = "$PSScriptRoot\..\local\base", [switch]$KitOnly, [switch]$Scripts, [switch]$ReleaseKit, [switch]$Engine)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($Engine -and (!$KitOnly -or !$Scripts -or $ReleaseKit)) {
    throw 'Use -Engine only with -KitOnly -Scripts for a separate developer kit.'
}
if ($ReleaseKit) {
    if (!$KitOnly -or !$PSBoundParameters.ContainsKey('Base')) { throw 'Use -ReleaseKit with -KitOnly and the release player -Base.' }
    $Scripts = $true
}
if ($Scripts -and !$KitOnly) { throw 'Use -KitOnly -Scripts to build the optional author kit.' }
$standalone = $KitOnly -and !$PSBoundParameters.ContainsKey('Base')
if ($standalone) {
    & "$PSScriptRoot\get-runtime.ps1" -MapKitOnly -WithCargoAbout:$Scripts
} else {
    $base = (Resolve-Path -LiteralPath $Base).Path
    $manifest = Get-Content -Raw -LiteralPath "$base\build.json" -Encoding UTF8 | ConvertFrom-Json
}
$local = (New-Item -ItemType Directory -Path "$root\local" -Force).FullName
$stage = (New-Item -ItemType Directory -Path "$local\custom-$([guid]::NewGuid().ToString('N'))").FullName
$kit = (New-Item -ItemType Directory -Path "$stage\Map Kit").FullName
$app = "$stage\Campaign Co-op"
$compiler = "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$encoding = [Text.UTF8Encoding]::new($false)
$info = [ordered]@{ kit = $kit }
function Copy-CoopPart([string]$Source,[string]$Relative,[string]$Destination) {
    if ($Relative -notmatch '^[a-zA-Z0-9 @_.-]+(/[a-zA-Z0-9 @_.-]+)*$' -or $Relative.Contains('..')) {
        throw 'Unexpected file in base manifest'
    }
    $from = Join-Path $Source $Relative
    $to = Join-Path $Destination $Relative
    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $to)
    Copy-Item -LiteralPath $from -Destination $to
    if ($Source -eq $Base -and (Get-FileHash -LiteralPath $to).Hash -ne $manifest.$Relative) {
        throw "Different base file $Relative"
    }
}
function Export-CoopDirectory([string]$Source,[string]$Name) {
    $zip = "$stage\$Name.zip"
    & "$env:windir\System32\tar.exe" -a -cf $zip -C $Source .
    if ($LASTEXITCODE) {throw 'Packaging failed'}
    $check = "$stage\verify-$Name"
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $check)
    foreach ($f in Get-ChildItem -LiteralPath $Source -Recurse -File) {
        $relative = $f.FullName.Substring($Source.Length+1)
        if ((Get-FileHash -LiteralPath "$check\$relative").Hash -ne (Get-FileHash -LiteralPath $f.FullName).Hash) {
            throw "Failed to verify $relative"
        }
    }
    $info[$Name] = $zip
    $info["$Name-SHA256"] = (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant()
}
$toolFiles = @('custom/cli.mjs','custom/pack.mjs','custom/scenario.mjs','custom/mod.mjs','custom/client.mjs','custom/rules.mjs','custom/author.mjs',
    'custom/art.mjs','custom/repair.mjs','custom/playtest.mjs','custom/arsenal.mjs','custom/formations.mjs','custom/reskin.mjs','custom/terrain.mjs')
if ($standalone) {
    foreach ($dir in @('bin','licenses','lib\broodmap\pkg')) {
        $null = New-Item -ItemType Directory -Force -Path "$kit\$dir"
    }
    Copy-Item -LiteralPath "$local\node-v24.24.0-win-x64\node.exe","$local\stormlib940\x64\StormLib.dll" -Destination "$kit\bin"
    Copy-Item -LiteralPath "$local\node-v24.24.0-win-x64\LICENSE" -Destination "$kit\licenses\Node.txt"
    Copy-Item -LiteralPath "$local\STORMLIB-NOTICES.txt" -Destination "$kit\licenses"
    foreach ($file in @('LICENSE-APACHE','LICENSE-MIT','package.json','node-entry.js','pkg/broodmap_wasm.js','pkg/broodmap_wasm_bg.wasm')) {
        Copy-CoopPart "$local\broodmap-0.3.0\package" $file "$kit\lib\broodmap"
    }
} else {
    foreach ($name in $manifest.PSObject.Properties.Name) {
        if ($name -match '^(bin/(node.exe|StormLib.dll)|lib/broodmap/.+|licenses/(Node|STORMLIB-NOTICES).txt)$') {
            Copy-CoopPart $base $name $kit
        }
        if (!$KitOnly -and $name -ne 'release.txt') { Copy-CoopPart $base $name $app }
    }
}
foreach ($name in $toolFiles) { Copy-CoopPart $root $name $kit }
foreach ($name in (& "$PSScriptRoot\scenario-tools.ps1")) {
    if ($name.StartsWith('custom/')) { Copy-CoopPart $root $name $kit }
    else { Copy-CoopPart "$root\custom" $name $kit }
}
foreach ($name in 'TECH.md','ARSENAL.md','FORMATIONS.md','RESKIN.md','TERRAIN.md','DOCTRINES.md',
    'doctrines/infantry-first.json','doctrines/armor-first.json','review/index.html','review/review.js','review/review.css',
    'editor/index.html','editor/editor.css','editor/editor.js','editor/rules.js') {
    Copy-CoopPart "$root\custom" $name $kit
}
Copy-Item -LiteralPath "$root\custom\AGENTS.md" -Destination "$kit\AGENTS.md"
Copy-Item -LiteralPath "$root\custom\MODS.md" -Destination "$kit\MODS.md"
Copy-Item -LiteralPath "$root\custom\MAP-READINESS.md" -Destination "$kit\MAP-READINESS.md"
& $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ /main:ReadScenario /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$kit\bin\coop-inspect.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs" "$root\custom\ReadScenario.cs"
if ($LASTEXITCODE) {throw 'Inspector build failed'}
& $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ /main:EditCopy /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$kit\bin\coop-edit-copy.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs" "$root\custom\EditCopy.cs"
if ($LASTEXITCODE) {throw 'Map copy helper build failed'}
if ($Scripts) {
    . "$PSScriptRoot\env.ps1"
    $scriptRoot = "$root\custom\scripting"
    if ($ReleaseKit) {
        $tools = "$local\lua-release"
    } else {
        $tools = "$stage\tools"
        Push-Location -LiteralPath $scriptRoot
        try { & "$PSScriptRoot\build-script-code.ps1" -Tools $tools -Engine:$Engine }
        finally { Pop-Location }
    }
    Copy-Item -LiteralPath "$tools\scmod-script.exe" -Destination $kit
    Copy-Item -LiteralPath "$tools\SCRIPT-NOTICES.txt" -Destination "$kit\licenses"
    Copy-Item -LiteralPath "$scriptRoot\NOTICES.txt" -Destination "$kit\licenses\Lua-NOTICES.txt"
    Copy-Item -LiteralPath "$scriptRoot\QUICKSTART.md" -Destination "$kit\SCRIPTING.md"
    Copy-Item -LiteralPath "$scriptRoot\RTS.md" -Destination "$kit\RTS.md"
    Copy-CoopPart $root 'custom/scripts.mjs' $kit
    Copy-CoopPart $root 'custom/lua.mjs' $kit
    if ($Engine) {
        foreach ($part in 'author/stage.mjs', 'author/place.mjs', 'author/units.mjs', 'author/example.json', 'author/infantry.json',
            'runtime/README.md', 'runtime/example/config.json', 'runtime/example/roster.lua',
            'runtime/example/staredit/briefing.ini', 'runtime/example/staredit/availability.ini') {
            Copy-CoopPart $root "custom/engine/units/$part" $kit
        }
    }
    $digest = (Get-FileHash -LiteralPath "$kit\scmod-script.exe").Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$kit\custom\script.sha256", $digest, $encoding)
    $examples = New-Item -ItemType Directory -Path "$kit\examples"
    foreach ($example in (& "$PSScriptRoot\script-examples.ps1")) {
        Copy-Item -LiteralPath "$scriptRoot\examples\$example" -Destination $examples.FullName
    }
    $null = New-Item -ItemType Directory -Path "$examples\ui"
    Copy-Item -LiteralPath "$tools\operator.png" -Destination "$examples\ui"
    if ($ReleaseKit) {
        & "$kit\bin\node.exe" --no-warnings "$PSScriptRoot\kit-lua.mjs" $Base $kit --write
        if ($LASTEXITCODE) { throw 'Unable to match the Map Kit to the included Lua client.' }
    }
}
& $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ "/out:$kit\coop-pack.exe" "$root\custom\PackCommand.cs"
if ($LASTEXITCODE) {throw 'CLI build failed'}
$help = & "$kit\coop-pack.exe" --help | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$help.ok) {throw 'Packager could not start'}
if ($Scripts) {
    if (!($help.usage -match 'coop-pack script ')) { throw 'Missing script command.' }
    Export-CoopDirectory $kit $(if ($ReleaseKit) { 'Coop-Map-Kit' } else { 'Coop-Script-Kit' })
} else {
    Export-CoopDirectory $kit 'Coop-Map-Kit'
}
if (!$KitOnly) {
    & "$PSScriptRoot\build-ui.ps1"
    Copy-Item -LiteralPath "$local\runtime\Campaign Co-op.exe" -Destination $app
    & $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$app\bin\coop-map.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs"
    if ($LASTEXITCODE) {throw 'Reference map helper build failed'}
    foreach ($name in @('runtime/mission.mjs','runtime/checkpoint.mjs','runtime/session.mjs','runtime/sharing.mjs','runtime/values.mjs','runtime/game.mjs','runtime/native.mjs','runtime/library.mjs',
        'runtime/launcher.mjs','runtime/update.mjs','runtime/room.mjs','runtime/diagnostics.mjs','runtime/network.mjs','windows/results.mjs','custom/pack.mjs','custom/scenario.mjs','custom/mod.mjs','custom/client.mjs','custom/lua.mjs','custom/rules.mjs','custom/player.mjs')) {
        Copy-CoopPart $root $name $app
    }
    Copy-Item -LiteralPath "$kit\bin\coop-inspect.exe" -Destination "$app\bin"
    $desktop = "$root\native\target\x86_64-pc-windows-msvc\release\coop-desktop.exe"
    if (Test-Path -LiteralPath $desktop) {
        Copy-Item -LiteralPath $desktop -Destination "$app\bin"
        Copy-Item -LiteralPath "$local\DESKTOP-NOTICES.txt" -Destination "$app\licenses"
    } elseif (!(Test-Path -LiteralPath "$app\bin\coop-desktop.exe")) {
        throw 'Use a current player ZIP or build the desktop backend with windows\player-build.ps1 -Step helpers.'
    }
    # A base ZIP can contain the older store. Check the actual helper in
    # this preview before advertising support for shared campaign values.
    $previousDesktop = $env:COOP_TEST_DESKTOP
    try {
        $env:COOP_TEST_DESKTOP = "$app\bin\coop-desktop.exe"
        $checks = & "$app\bin\node.exe" --no-warnings --test "$root\windows\values.test.mjs"
        if ($LASTEXITCODE) {
            $checks | Write-Host
            throw 'Campaign save checks failed. Rebuild the Rust desktop with windows\player-build.ps1 -Step helpers -Component native.'
        }
    } finally { $env:COOP_TEST_DESKTOP = $previousDesktop }
    [IO.File]::WriteAllText("$app\custom\preview.txt", 'This preview uses a separate local save profile.', $encoding)
    Copy-Item -LiteralPath "$root\custom\PLAY.md" -Destination "$app\START HERE.txt"
    $updated = [ordered]@{}
    foreach ($file in (Get-ChildItem -LiteralPath $app -File -Recurse | Sort-Object FullName)) {
        $name = $file.FullName.Substring($app.Length + 1).Replace('\','/')
        if ($name -ne 'build.json') {
            $updated[$name] = (Get-FileHash -LiteralPath $file.FullName).Hash.ToLowerInvariant()
        }
    }
    [IO.File]::WriteAllText("$app\build.json", ($updated | ConvertTo-Json), $encoding)
    $info.app = $app
    Export-CoopDirectory $app 'Coop-Player-Preview'
}
$summary = if ($ReleaseKit) { 'release-kit.json' } elseif ($Scripts) { 'script-kit.json' } else { 'custom.json' }
[IO.File]::WriteAllText((Join-Path $local $summary), ($info | ConvertTo-Json), $encoding)
$info | ConvertTo-Json

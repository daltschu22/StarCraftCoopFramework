# Build a standalone map kit, or a kit and a preview from an extracted launcher.
[CmdletBinding()]
param([string]$Base = "$PSScriptRoot\..\local\base", [switch]$KitOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$standalone = $KitOnly -and !$PSBoundParameters.ContainsKey('Base')
if ($standalone) {
    & "$PSScriptRoot\get-runtime.ps1" -MapKitOnly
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
    if ($Relative -notmatch '^[a-zA-Z0-9 _.-]+(/[a-zA-Z0-9 _.-]+)*$' -or $Relative.Contains('..')) {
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
    'custom/art.mjs','custom/repair.mjs','custom/playtest.mjs')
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
        if (!$KitOnly) { Copy-CoopPart $base $name $app }
    }
}
foreach ($name in $toolFiles) { Copy-CoopPart $root $name $kit }
Copy-Item -LiteralPath "$root\custom\AGENTS.md" -Destination "$kit\AGENTS.md"
Copy-Item -LiteralPath "$root\custom\MODS.md" -Destination "$kit\MODS.md"
Copy-Item -LiteralPath "$root\custom\MAP-READINESS.md" -Destination "$kit\MAP-READINESS.md"
& $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ /main:ReadScenario /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$kit\bin\coop-inspect.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs" "$root\custom\ReadScenario.cs"
if ($LASTEXITCODE) {throw 'Inspector build failed'}
& $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ /main:EditCopy /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$kit\bin\coop-edit-copy.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs" "$root\custom\EditCopy.cs"
if ($LASTEXITCODE) {throw 'Map copy helper build failed'}
& $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ "/out:$kit\coop-pack.exe" "$root\custom\PackCommand.cs"
if ($LASTEXITCODE) {throw 'CLI build failed'}
$help = & "$kit\coop-pack.exe" --help | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$help.ok) {throw 'Packager could not start'}
Export-CoopDirectory $kit 'Coop-Map-Kit'
if (!$KitOnly) {
    & "$PSScriptRoot\build-ui.ps1"
    Copy-Item -LiteralPath "$local\runtime\Campaign Co-op.exe" -Destination $app
    & $compiler /nologo /optimize+ /platform:x64 /codepage:65001 /warnaserror+ /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$app\bin\coop-map.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs"
    if ($LASTEXITCODE) {throw 'Reference map helper build failed'}
    foreach ($name in @('runtime/mission.mjs','runtime/checkpoint.mjs','runtime/session.mjs','runtime/game.mjs','runtime/native.mjs',
        'runtime/launcher.mjs','runtime/room.mjs','runtime/diagnostics.mjs','runtime/network.mjs','windows/results.mjs','custom/pack.mjs','custom/scenario.mjs','custom/mod.mjs','custom/client.mjs','custom/rules.mjs','custom/player.mjs')) {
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
[IO.File]::WriteAllText("$local\custom.json", ($info | ConvertTo-Json), $encoding)
$info | ConvertTo-Json

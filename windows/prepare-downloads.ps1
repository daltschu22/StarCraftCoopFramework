# Prepare a trusted GitHub Actions download for the same two-player checks
# as a local build. Run from the corresponding checkout. No recompilation
# of the downloaded programs and no use of a real player profile.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Directory, [string]$KitDirectory)
$ErrorActionPreference = 'Stop'
$dir = (Resolve-Path -LiteralPath $Directory).Path
& "$PSScriptRoot\verify-downloads.ps1" -Directory $dir
$root = Split-Path -Parent $PSScriptRoot
$local = (New-Item -ItemType Directory -Path "$root\local" -Force).FullName
$stage = (New-Item -ItemType Directory -Path (Join-Path $local ('build-release-' + [guid]::NewGuid().ToString('N')))).FullName
$publicChecksums = @(Get-ChildItem -LiteralPath $dir -Filter 'Checksums*.txt' -File |
    Where-Object Name -CMatch '^Checksums(?:-v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?)?\.txt$')
$public = $publicChecksums.Count -eq 1
$suffix = if ($public) { $publicChecksums[0].Name.Substring('Checksums'.Length, $publicChecksums[0].Name.Length - 'Checksums.txt'.Length) } else { '' }
$publicKitName = "StarCraftCoopMapKit$suffix.zip"
$zip = Get-ChildItem -LiteralPath $dir -Filter '*.zip' -File | Where-Object Name -CNE $publicKitName
$exe = Get-ChildItem -LiteralPath $dir -Filter '*.exe' -File
$checksums = Get-ChildItem -LiteralPath $dir -Filter '*.txt' -File
function Get-CoopHash([string]$File) {
    (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$left = Join-Path $stage 'Host PC'
$right = Join-Path $stage 'Guest PC'
foreach ($copy in $left,$right) {
    [IO.Compression.ZipFile]::ExtractToDirectory($zip.FullName, $copy)
}
$manifest = Join-Path $left 'build.json'
$version = Get-CoopHash $manifest
if (!$public -and ($zip.BaseName -cne "Campaign-Coop-13515-$($version.Substring(0,10))" -or
    $exe.BaseName -cne "$($zip.BaseName)-$((Get-CoopHash "$root\runtime\Portable.cs").Substring(0,8))")) {
    throw 'Check out the matching launcher source and verify the download names.'
}
$files = (Get-Content -Raw -LiteralPath $manifest -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties
foreach ($file in $files) {
    if ($file.Name -notmatch '^[a-zA-Z0-9 @_.-]+(/[a-zA-Z0-9 @_.-]+)*$' -or $file.Name.Contains('..')) {
        throw 'Invalid package path.'
    }
    if ($file.Name -match '^(runtime/|route/|evidence/|windows/|custom/)' -or $file.Name -eq 'START HERE.txt') {
        $path = if ($file.Name -eq 'START HERE.txt') { 'PLAY.md' } else { $file.Name }
        if ((Get-CoopHash (Join-Path $root $path)) -cne $file.Value) { throw "Different source file $path" }
    }
}

# The EXE audit checks the embedded ZIP against the separate download and
# exercises the unpacker's first launch, reuse and repair paths.
$zipHash = Get-CoopHash $zip.FullName
$cache = Join-Path $stage ("First launch " + [char]0xE9 + '\Builds')
$audit = Join-Path $stage 'portable-audit.exe'
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /optimize+ /warnaserror+ "/out:$audit" "$PSScriptRoot\PortableAudit.cs"
if ($LASTEXITCODE) { throw 'Could not build the unpacker check.' }
& $audit $exe.FullName $zipHash $version $cache
if ($LASTEXITCODE) { throw 'Unpacker check failed.' }
$installed = Join-Path $cache ($version.Substring(0,16) + '-2')
$count = @($files).Count + 1
foreach ($copy in $left,$right,$installed) {
    if ((Get-CoopHash "$copy\build.json") -cne $version -or
        @(Get-ChildItem -LiteralPath $copy -Recurse -Force -File).Count -ne $count) {
        throw 'Unexpected launcher contents.'
    }
    foreach ($file in $files) {
        if ((Get-CoopHash (Join-Path $copy $file.Name)) -cne $file.Value) { throw "Damaged $($file.Name)" }
    }
}
$pkg = [ordered]@{
    mode = 'release'; version = $version; files = $count; host = $left; guest = $right
    archive = $zip.FullName; sha256 = $zipHash; bytes = $zip.Length
    portable = $exe.FullName; portableSha256 = Get-CoopHash $exe.FullName; portableBytes = $exe.Length
    checksums = $checksums.FullName; installed = $installed
}
if ($public) { $KitDirectory = $dir }
if ($KitDirectory) {
    $kitDir = (Resolve-Path -LiteralPath $KitDirectory).Path
    $archive = Join-Path $kitDir $(if ($public) { $publicKitName } else { 'Coop-Map-Kit.zip' })
    $hash = Get-CoopHash $archive
    if (!$public) {
        $listed = Get-Content -LiteralPath "$kitDir\Coop-Map-Kit-SHA256.txt" -Raw -Encoding ASCII
        if ($listed.TrimEnd() -cne "$hash  Coop-Map-Kit.zip") { throw 'Incorrect authoring kit checksum.' }
    }
    $kit = Join-Path $stage 'Map Kit'
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $kit)
    $compiled = @('bin/coop-inspect.exe','bin/coop-edit-copy.exe','coop-pack.exe')
    $expected = $compiled + @('AGENTS.md','MAP-READINESS.md','MODS.md','bin/node.exe','bin/StormLib.dll',
        'custom/cli.mjs','custom/pack.mjs','custom/scenario.mjs','custom/mod.mjs','custom/client.mjs','custom/rules.mjs','custom/author.mjs',
        'custom/art.mjs','custom/repair.mjs','custom/playtest.mjs','custom/arsenal.mjs','custom/formations.mjs','custom/reskin.mjs','custom/terrain.mjs',
        'TERRAIN.md','DOCTRINES.md','doctrines/infantry-first.json','doctrines/armor-first.json',
        'review/index.html','review/review.js','review/review.css',
        'TECH.md','ARSENAL.md','FORMATIONS.md','RESKIN.md','editor/index.html','editor/editor.css','editor/editor.js','editor/rules.js',
        'licenses/Node.txt','licenses/STORMLIB-NOTICES.txt')
    foreach ($part in 'LICENSE-APACHE','LICENSE-MIT','package.json','node-entry.js','pkg/broodmap_wasm.js','pkg/broodmap_wasm_bg.wasm') {
        $expected += "lib/broodmap/$part"
    }
    $expected += (& "$PSScriptRoot\scenario-tools.ps1")
    $lua = $null -ne $files['bin/lua/shieldbattery_64.dll']
    if ($lua) {
        $compiled += 'scmod-script.exe','custom/script.sha256','custom/lua.json','LUA-API.md','examples/ui/operator.png','licenses/SCRIPT-NOTICES.txt'
        $expected += 'scmod-script.exe','custom/script.sha256','custom/lua.json','LUA-API.md','examples/ui/operator.png','licenses/SCRIPT-NOTICES.txt',
            'SCRIPTING.md','RTS.md','custom/scripts.mjs','custom/lua.mjs','licenses/Lua-NOTICES.txt'
        foreach ($example in (& "$PSScriptRoot\script-examples.ps1")) { $expected += "examples/$example" }
    }
    $actual = @(Get-ChildItem -LiteralPath $kit -Recurse -File -Force | ForEach-Object {
        $_.FullName.Substring($kit.Length + 1).Replace('\','/')
    })
    if (Compare-Object $expected $actual -CaseSensitive) { throw 'Unexpected authoring kit contents.' }
    foreach ($name in $expected) {
        if ($compiled -contains $name) { continue }
        $source = if ($name.StartsWith('custom/')) { Join-Path $root $name }
            elseif ($name -eq 'SCRIPTING.md') { Join-Path $root 'custom\scripting\QUICKSTART.md' }
            elseif ($name -eq 'RTS.md') { Join-Path $root 'custom\scripting\RTS.md' }
            elseif ($name -match '^(editor|review|doctrines|navigation)/') { Join-Path "$root\custom" $name }
            elseif ($name.StartsWith('examples/')) { Join-Path "$root\custom\scripting" $name }
            elseif ($name.EndsWith('.md')) { Join-Path "$root\custom" $name }
            else { Join-Path $left $name }
        if ((Get-CoopHash $source) -cne (Get-CoopHash "$kit\$name")) { throw "Different kit file $name" }
    }
    if ($lua) {
        & "$left\bin\node.exe" --no-warnings "$PSScriptRoot\kit-lua.mjs" $left $kit
        if ($LASTEXITCODE) { throw 'The Map Kit does not match this launcher.' }
    }
    $pkg.kit = $kit
    $pkg.kitArchive = $archive
    $pkg.kitSha256 = $hash
    Write-Output "Verified the separate authoring kit ($($actual.Count) files)."
}
[IO.File]::WriteAllText("$local\release-package.json", ($pkg | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
Write-Output "Prepared build $($version.Substring(0,10)) from the downloaded ZIP and EXE for local play checks."

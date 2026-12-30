# Compile a reviewed local Rust module with the pinned game client.
# No module or source path is ever read from a map, ZIP or mod manifest.
[CmdletBinding()]
param(
    [Parameter(Mandatory,ParameterSetName='Rust')][string]$Source,
    [Parameter(Mandatory,ParameterSetName='Lua')][switch]$Lua,
    [Parameter(Mandatory)][string]$Output
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
if ($Lua) { $Source = "$coopRoot\custom\scripting\client" }
$source = (Resolve-Path -LiteralPath $Source).Path
if (!(Test-Path -LiteralPath "$source\mod.rs" -PathType Leaf)) { throw 'Select a trusted module folder containing mod.rs.' }
if (Test-Path -LiteralPath $Output) { throw 'Choose a new output folder.' }
$output = [IO.Path]::GetFullPath($Output, $pwd.Path)
& "$PSScriptRoot\player-build.ps1" -Step source
$player = Join-Path $coopTools 'sb-play'
$sdk = Join-Path $coopRoot 'custom\extensions'
$stage = New-Item -ItemType Directory -Path "$coopTools\client-$([guid]::NewGuid().ToString('N'))"
$target = "$coopTools\client-target"
$game = "$stage\game"
# Export the pinned files, independent of edits or artifacts in the player
# checkout. Keep this disposable build tree under local/ for troubleshooting.
& git.exe -C $player archive --format=tar "--output=$stage\source.tar" HEAD game package.json LICENSE client/icons/starcraft server/public/images/ranks
if ($LASTEXITCODE) { throw 'Could not export the pinned ShieldBattery source.' }
& "$env:windir\System32\tar.exe" -xf "$stage\source.tar" -C $stage.FullName
if ($LASTEXITCODE) { throw 'Could not extract the client source.' }
Remove-Item -LiteralPath "$stage\source.tar"
Push-Location -LiteralPath $stage.FullName
try {
    # Give Git a patch root here even when local/ is under another checkout.
    & git.exe init --quiet
    if ($LASTEXITCODE) { throw 'Could not initialize the build directory.' }
    foreach ($patch in "$coopRoot\coop-locators.patch","$coopRoot\coop-session.patch","$sdk\hooks.patch") {
        & git.exe apply --no-index --whitespace=error $patch
        if ($LASTEXITCODE) { throw "Could not apply $patch." }
    }
    if (!(Select-String -LiteralPath "$game\src\lib.rs" -Pattern '^mod extension;$' -Quiet)) {
        throw 'Extension patch missing from the client build.'
    }
    $author = New-Item -ItemType Directory -Path "$game\src\extension\author"
    Copy-Item -LiteralPath "$sdk\extension.rs" -Destination "$game\src"
    if ($Lua) {
        # Only this explicit build includes the interpreter. Its sources
        # and lockfile patch come from the checkout, never a mod project.
        $scriptRoot = "$coopRoot\custom\scripting"
        $library = New-Item -ItemType Directory -Path "$stage\scripting\src" -Force
        Copy-Item -LiteralPath "$scriptRoot\Cargo.toml" -Destination "$stage\scripting"
        foreach ($module in 'lib', 'units', 'events', 'images', 'actions', 'helpers', 'program', 'context', 'drawing', 'render', 'orders', 'damage', 'animations', 'cards', 'sound', 'mixer', 'values', 'saving') {
            Copy-Item -LiteralPath "$scriptRoot\src\$module.rs" -Destination $library.FullName
        }
        & git.exe apply --no-index --whitespace=error "$scriptRoot\client.patch"
        if ($LASTEXITCODE) { throw 'Could not apply the pinned script client changes.' }
    }
    foreach ($file in Get-ChildItem -LiteralPath $source -File -Recurse -Filter '*.rs') {
        $name = $file.FullName.Substring($source.Length + 1)
        $dest = Join-Path $author.FullName $name
        $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest)
        Copy-Item -LiteralPath $file.FullName -Destination $dest
    }
    Set-Location -LiteralPath $game
    if ($Lua) {
        & "$PSScriptRoot\build-script-code.ps1" -ClientTarget $target
    } else {
        & cargo.exe build --locked --lib --release --target x86_64-pc-windows-msvc --target-dir $target
        if ($LASTEXITCODE) { throw 'Client build failed.' }
    }
    $null = New-Item -ItemType Directory -Path $output
    Copy-Item -LiteralPath "$target\x86_64-pc-windows-msvc\release\shieldbattery.dll" -Destination "$output\shieldbattery_64.dll"
    Copy-Item -LiteralPath "$stage\LICENSE" -Destination "$output\ShieldBattery-LICENSE.txt"
    if ($Lua) {
        Copy-Item -LiteralPath "$scriptRoot\NOTICES.txt" -Destination "$output\Lua-NOTICES.txt"
        $about = "$coopTools\about\cargo-about-0.9.3-x86_64-pc-windows-msvc\cargo-about.exe"
        if (Test-Path -LiteralPath $about) {
            & $about generate --locked --offline --fail -o "$output\DEPENDENCIES.txt" about.hbs
            if ($LASTEXITCODE) { throw 'Missing notices for this Lua client build.' }
        } else {
            Write-Warning 'Local build only. Run windows\get-runtime.ps1 and rebuild to include dependency notices before sharing.'
        }
    }
    $hash = (Get-FileHash -LiteralPath "$output\shieldbattery_64.dll" -Algorithm SHA256).Hash.ToLowerInvariant()
    @{client = @{api = 'snapshot-v1'; sha256 = $hash}} | ConvertTo-Json
} finally {
    Pop-Location
}

# Compile a reviewed local Rust module with the pinned game client.
# No module or source path is ever read from a map, ZIP or mod manifest.
[CmdletBinding()]
param(
    [Parameter(ParameterSetName='Lua')]
    [Parameter(ParameterSetName='Prepare')][switch]$Engine,
    [Parameter(Mandatory,ParameterSetName='Rust')][string]$Source,
    [Parameter(Mandatory,ParameterSetName='Lua')]
    [Parameter(Mandatory,ParameterSetName='Prepare')][switch]$Lua,
    [Parameter(Mandatory,ParameterSetName='Prepare')][switch]$PrepareOnly,
    [Parameter(Mandatory,ParameterSetName='Rust')]
    [Parameter(Mandatory,ParameterSetName='Lua')][string]$Output
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
if ($Lua) { $Source = "$coopRoot\custom\scripting\client" }
$source = (Resolve-Path -LiteralPath $Source).Path
if (!(Test-Path -LiteralPath "$source\mod.rs" -PathType Leaf)) { throw 'Select a trusted module folder containing mod.rs.' }
if (!$PrepareOnly) {
    if (Test-Path -LiteralPath $Output) { throw 'Choose a new output folder.' }
    $output = [IO.Path]::GetFullPath($Output, $pwd.Path)
}
& "$PSScriptRoot\player-build.ps1" -Step source | Out-Host
$player = Join-Path $coopTools 'sb-play'
$sdk = Join-Path $coopRoot 'custom\extensions'
$stage = New-Item -ItemType Directory -Path "$coopTools\client-$([guid]::NewGuid().ToString('N'))"
$target = "$coopTools\client-target"
$game = "$stage\game"
# Export the pinned files, independent of edits or artifacts in the player
# checkout. Keep this disposable build tree under local/ for troubleshooting.
$paths = @('game', 'package.json', 'LICENSE', 'client/icons/starcraft', 'server/public/images/ranks')
# overlay-ui watches these catalogs. Missing inputs rerun its build script
# and force a full DLL link even when every Rust source is unchanged.
if ($Lua) { $paths += 'server/public/locales/*/game.json' }
& git.exe -C $player archive --format=tar "--output=$stage\source.tar" HEAD @paths
if ($LASTEXITCODE) { throw 'Could not export the pinned ShieldBattery source.' }
& "$env:windir\System32\tar.exe" -xf "$stage\source.tar" -C $stage.FullName
if ($LASTEXITCODE) { throw 'Could not extract the client source.' }
Remove-Item -LiteralPath "$stage\source.tar"
Push-Location -LiteralPath $stage.FullName
try {
    # Give Git a patch root here even when local/ is under another checkout.
    & git.exe init --quiet
    if ($LASTEXITCODE) { throw 'Could not initialize the build directory.' }
    foreach ($patch in ($coopPatches + "$sdk\hooks.patch")) {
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
        foreach ($module in 'lib', 'units', 'events', 'images', 'actions', 'helpers', 'program', 'context', 'drawing', 'render', 'orders', 'routing', 'damage', 'animations', 'cards', 'sound', 'mixer', 'values', 'saving') {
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
    if ($Engine) {
        $expansion = Join-Path $coopRoot 'custom\engine'
        $runtime = New-Item -ItemType Directory -Force -Path "$stage\engine\units\runtime"
        foreach ($module in 'mod', 'dat', 'mission', 'side', 'tests', 'mission_tests') {
            Copy-Item -LiteralPath "$expansion\units\runtime\$module.rs" -Destination $runtime.FullName
        }
        foreach ($patch in 'movement.patch', 'pools\pools.patch', 'units\probe.patch', 'units\native\roster.patch') {
            & git.exe apply --no-index --whitespace=error (Join-Path $expansion $patch)
            if ($LASTEXITCODE) { throw "Could not apply engine patch $patch" }
        }
        $movement = New-Item -ItemType Directory -Force -Path "$game\src\bw_scr\game\movement"
        Copy-Item -LiteralPath "$expansion\movement.rs" -Destination "$game\src\bw_scr\game"
        Copy-Item -LiteralPath "$expansion\paths" -Recurse -Destination $movement.FullName
        Copy-Item -LiteralPath "$expansion\pools\engine_pools.rs","$expansion\pools\pool_profile.rs" -Destination "$game\src\bw_scr"
        Copy-Item -LiteralPath "$expansion\settings.rs" -Destination $author.FullName
        Copy-Item -LiteralPath "$expansion\units\coverage.rs" -Destination "$game\scr-analysis\src\unit_coverage.rs"
        $preview = New-Item -ItemType Directory -Force -Path "$game\src\bw_scr\unit_preview"
        Copy-Item -LiteralPath "$expansion\units\live.rs" -Destination "$game\src\bw_scr\unit_preview.rs"
        Copy-Item -LiteralPath "$expansion\units\tables.rs","$expansion\units\tests.rs" -Destination $preview.FullName
        $roster = New-Item -ItemType Directory -Force -Path "$game\src\bw_scr\roster_native"
        Copy-Item -LiteralPath "$expansion\units\native\plan.rs" -Destination "$game\scr-analysis\src\unit_plan.rs"
        Copy-Item -LiteralPath "$expansion\units\native\roster.rs" -Destination "$game\src\bw_scr\roster_native.rs"
        foreach ($file in 'columns.rs', 'display.rs', 'queue.rs', 'training.rs') {
            Copy-Item -LiteralPath "$expansion\units\native\$file" -Destination $roster.FullName
        }
    }
} finally {
    Pop-Location
}

if ($Lua) {
    # Cargo identifies the scripting path dependency by its absolute path.
    # Keep that path and the source timestamps on an unchanged build, but
    # always compare the entire tree against a fresh, patched export first.
    function Get-CoopTreeHash([string]$Directory) {
        $files = foreach ($item in Get-ChildItem -LiteralPath $Directory -Force -Recurse) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link in $Directory" }
            if (!$item.PSIsContainer) {
                $name = $item.FullName.Substring($Directory.Length + 1)
                "$((Get-FileHash -LiteralPath $item.FullName).Hash) $name"
            }
        }
        $bytes = [Text.Encoding]::UTF8.GetBytes(($files -join "`n"))
        [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))
    }
    $digest = Get-CoopTreeHash $stage.FullName
    $name = "client-$($digest.Substring(0,32))"
    $cached = Join-Path $coopTools $name
    if (!(Test-Path -LiteralPath $cached)) {
        $stage = Rename-Item -LiteralPath $stage.FullName -NewName $name -PassThru
    } elseif ((Get-CoopTreeHash $cached) -eq $digest) {
        # Only discard the disposable export created by this invocation.
        if ($stage.Parent.FullName -ne $coopTools -or $stage.Name -notmatch '^client-[0-9a-f]{32}$') {
            throw 'Unexpected client staging path.'
        }
        Remove-Item -LiteralPath $stage.FullName -Recurse -Force
        $stage = Get-Item -LiteralPath $cached
    }
    $game = Join-Path $stage.FullName 'game'
    if ($PrepareOnly) {
        # rust-cache reads this workspace's patched Cargo.lock and metadata.
        return $game
    }
}

Push-Location -LiteralPath $game
try {
    if ($Lua) {
        & "$PSScriptRoot\build-script-code.ps1" -ClientTarget $target -Engine:$Engine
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

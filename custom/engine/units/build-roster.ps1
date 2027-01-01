# Local solo trial only. Does not install, fetch or execute a game loader.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Install,
    [Parameter(Mandatory)][string]$Template,
    [Parameter(Mandatory)][string]$Output
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..")
. "$root\windows\env.ps1"
$destination = [IO.Path]::GetFullPath($Output, $pwd.Path)
$game = (Resolve-Path -LiteralPath $Install).Path
$map = (Resolve-Path -LiteralPath $Template).Path
if (Test-Path -LiteralPath $destination) { throw 'Choose a new output directory.' }
if ($destination.StartsWith($game.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Keep the trial outside your game installation.'
}
$previous = $env:SCMOD_TEST_UNITS_DAT
$previousTarget = $env:CARGO_TARGET_DIR
try {
    $env:CARGO_TARGET_DIR = "$root\local\unit-host-target"
    $manifest = "$PSScriptRoot\host\Cargo.toml"
    $stock = & python -B "$PSScriptRoot\stock\extract.py" $game
    if ($LASTEXITCODE) { throw 'Could not verify the original unit table.' }
    $stock = $stock | ConvertFrom-Json
    $source = Join-Path $root $stock.copy
    $null = New-Item -ItemType Directory -Path "$destination\data\arr"
    $env:SCMOD_TEST_UNITS_DAT = "$destination\data\arr\units.dat"
    $summary = & node "$PSScriptRoot\author\units.mjs" $source "$PSScriptRoot\author\example.json" $env:SCMOD_TEST_UNITS_DAT
    if ($LASTEXITCODE) { throw 'Failed to extend the unit table.' }
    $summary = $summary | ConvertFrom-Json
    if ($summary.baseSha256 -ne $stock.sha256 -or $summary.entries -ne 263 -or
        (Get-FileHash -LiteralPath $source).Hash -ne $stock.sha256) { throw 'Input table changed.' }
    & python -B "$PSScriptRoot\scenario\generate.py" $map "$destination\map" | Out-Host
    if ($LASTEXITCODE) { throw 'Failed to build the solo scenario.' }
    & cargo test --locked --manifest-path $manifest --target x86_64-pc-windows-msvc | Out-Host
    if ($LASTEXITCODE) { throw 'Host callback checks failed.' }
    & cargo build --locked --manifest-path $manifest --target x86_64-pc-windows-msvc --release | Out-Host
    if ($LASTEXITCODE) { throw 'Failed to build the trial plugin.' }
    # Keep native code out of shareable data. Only the explicit solo runner stages them together.
    Copy-Item -LiteralPath "$env:CARGO_TARGET_DIR\x86_64-pc-windows-msvc\release\scmod_roster.dll" -Destination $destination
    $hashes = [ordered]@{}
    foreach ($file in 'scmod_roster.dll','data\arr\units.dat','map\Roster.scx') {
        $hashes[$file] = (Get-FileHash -LiteralPath "$destination\$file").Hash.ToLowerInvariant()
    }
    if ($hashes['data\arr\units.dat'] -ne $summary.sha256) { throw 'Trial table changed.' }
    $report = [ordered]@{
        schema = 1
        files = $hashes
        sourceArchive = $stock.archive
        table = $summary
    } | ConvertTo-Json -Depth 6
    [IO.File]::WriteAllText("$destination\roster.json", $report)
    $report
} finally {
    $env:SCMOD_TEST_UNITS_DAT = $previous
    $env:CARGO_TARGET_DIR = $previousTarget
}

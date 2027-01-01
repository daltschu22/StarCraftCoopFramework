# Private solo experiment. Select the loader and approve both binaries
# independently. The ordinary launcher never scans this folder.
[CmdletBinding(DefaultParameterSetName='Live')]
param(
    [Parameter(Mandatory)][string]$Trial,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$PluginSha256,
    [Parameter(Mandatory,ParameterSetName='Prepare')][switch]$PrepareOnly,
    [Parameter(Mandatory,ParameterSetName='Live')][string]$Install,
    [Parameter(Mandatory,ParameterSetName='Live')][string]$Loader,
    [Parameter(Mandatory,ParameterSetName='Live')][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$LoaderSha256,
    [Parameter(ParameterSetName='Live')][switch]$Autoplay
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..")
$trialPath = (Resolve-Path -LiteralPath $Trial).Path
$record = Get-Content -LiteralPath "$trialPath\roster.json" -Raw | ConvertFrom-Json -AsHashtable
if ($record.schema -ne 1 -or $record.files['scmod_roster.dll'] -ne $PluginSha256) {
    throw 'The local plugin does not match the supplied SHA-256.'
}
$files = [ordered]@{
    'scmod_roster.dll' = 'mod\samase\scmod_roster.dll'
    'data\arr\units.dat' = 'mod\arr\units.dat'
    'map\Roster.scx' = 'Roster.scx'
}
foreach ($file in $files.Keys) {
    if ((Get-FileHash -LiteralPath "$trialPath\$file").Hash -ne $record.files[$file]) {
        throw "Trial file changed $file"
    }
}
if (!$PrepareOnly) {
    $binary = (Resolve-Path -LiteralPath $Loader).Path
    $game = (Resolve-Path -LiteralPath "$Install\x86_64\StarCraft.exe").Path
    $identity = Get-Content -LiteralPath "$root\evidence\identity.json" -Raw | ConvertFrom-Json
    if ((Get-FileHash -LiteralPath $game).Hash -ne $identity.x86_64.pe_sha) {
        throw 'Expected the pinned x64 game executable.'
    }
    if ([IO.Path]::GetExtension($binary) -ne '.exe' -or
        (Get-FileHash -LiteralPath $binary).Hash -ne $LoaderSha256) {
        throw 'Expected an independently approved Samase executable.'
    }
    if (Get-Process -Name StarCraft -ErrorAction SilentlyContinue) { throw 'A StarCraft process is active.' }
}
$stage = Join-Path $root ('local\roster-run-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path "$stage\mod\arr","$stage\mod\samase"
foreach ($file in $files.Keys) {
    $target = Join-Path $stage $files[$file]
    Copy-Item -LiteralPath "$trialPath\$file" -Destination $target
    if ((Get-FileHash -LiteralPath $target).Hash -ne $record.files[$file]) {
        throw "Staged file mismatch $file"
    }
}
[IO.File]::WriteAllText("$stage\mod\samase\plugins64", "samase/scmod_roster.dll" + [Environment]::NewLine)
if ($PrepareOnly) { return $stage }
$previous = $env:SCMOD_ROSTER_REPORT
$oldAuto = $env:SCMOD_ROSTER_AUTOPLAY
Push-Location -LiteralPath $stage
try {
    $env:SCMOD_ROSTER_REPORT = "$stage\observations.txt"
    $env:SCMOD_ROSTER_AUTOPLAY = if ($Autoplay) { '1' } else { '0' }
    Write-Output $env:SCMOD_ROSTER_REPORT
    & $binary "$stage\mod" --starcraft-exe $game --map "$stage\Roster.scx"
    if ($LASTEXITCODE) { throw "Samase exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
    $env:SCMOD_ROSTER_REPORT = $previous
    $env:SCMOD_ROSTER_AUTOPLAY = $oldAuto
}

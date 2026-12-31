# PowerShell 7. Rehearse authored Lua, then package a new copy with the
# Script Kit or the ordinary Map Kit. No game is started and the DLL is only read as data.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$Client,
    [Parameter(Mandatory)][string]$Project,
    [Parameter(Mandatory)][string]$Script,
    [Parameter(Mandatory)][string]$Output,
    [string]$Units,
    [string]$Config,
    [string]$Saved,
    [ValidatePattern('^C[0-9]{2}$')][string]$Mission = 'C01',
    [ValidateSet('regular','easy')][string]$Difficulty = 'regular',
    [ValidateRange(0,518400)][int]$LastFrame = 480
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$tool = (Resolve-Path -LiteralPath (Join-Path $Kit 'coop-pack.exe')).Path
$dll = (Resolve-Path -LiteralPath $Client).Path
$inputPath = (Resolve-Path -LiteralPath $Project).Path
$source = (Resolve-Path -LiteralPath $Script).Path
$output = [IO.Path]::GetFullPath($Output, $pwd.Path)
if ($output -notmatch '^[a-z]:\\[^:]+\.zip$' -or (Test-Path -LiteralPath $output)) {
    throw 'Choose a new local ZIP filename.'
}
$root = if (Test-Path -LiteralPath $inputPath -PathType Container) { $inputPath }
    elseif ($inputPath -match '\.(json|scm|scx)$') { Split-Path -Parent $inputPath }
if ($root -and $inputPath -ne $root -and (Split-Path -Leaf $inputPath) -ne 'mod.json' -and
    (Test-Path -LiteralPath (Join-Path $root 'mod.json'))) {
    throw 'Select the enclosing mod to preserve its rules, assets and client requirement.'
}
if ($root -and ($inputPath -eq $root -or $inputPath -match '\.json$') -and $output.StartsWith($root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a ZIP outside the original project.'
}
if ($root -and (Test-Path -LiteralPath (Join-Path $root 'bin\shieldbattery_64.dll'))) {
    throw 'The source includes a game client. Review its gameplay dependencies and select a clean data project.'
}
function Invoke-MapKitCommand {
    $result = & $tool @args | ConvertFrom-Json
    if ($LASTEXITCODE -or !$result.ok) { throw "Map Kit failed. $($result.error)" }
    return $result
}
function Write-ScriptSummary($verified, $rehearsal) {
    [ordered]@{
        output = $output
        archiveSha256 = $verified.archiveSha256
        packCode = $verified.campaignSha256.Substring(0, 10)
        client = $verified.mod.client
        missions = $verified.missions
        art = $verified.art
        checkedThroughFrame = $rehearsal.lastFrame
        simulatedFirstWrite = $rehearsal.firstWrite
        simulatedFirstUnitWrite = $rehearsal.firstUnitWrite
        simulatedOverlayFrames = $rehearsal.overlayFrames
        instructions = $rehearsal.instructions
        skippedAnimations = $rehearsal.skippedAnimations
        scriptWarnings = $rehearsal.warnings
        images = $rehearsal.images
        commands = $rehearsal.commands
        saved = $rehearsal.saved
        proposal = $rehearsal.proposal
        soundFrames = $rehearsal.soundFrames
        simulatedSoundEvents = $rehearsal.soundCount
        simulatedActionsAccepted = $rehearsal.actionsAccepted
        simulatedActionsIgnored = $rehearsal.actionsIgnored
    } | ConvertTo-Json -Depth 32
}
# Prefer the bundled author tool. Keep the Cargo path for older Map Kits.
if ((Invoke-MapKitCommand --help).usage -match 'coop-pack script ') {
    $extra = @()
    if ($Units) { $extra = @('--units', (Resolve-Path -LiteralPath $Units).Path) }
    if ($Config) { $extra += @('--config', (Resolve-Path -LiteralPath $Config).Path) }
    if ($Saved) { $extra += @('--saved', (Resolve-Path -LiteralPath $Saved).Path) }
    $extra += @('--mission', $Mission.ToUpperInvariant(), '--difficulty', $Difficulty.ToLowerInvariant())
    $built = Invoke-MapKitCommand script $inputPath $output --lua $source --client $dll --frames $LastFrame @extra
    $verified = Invoke-MapKitCommand verify $output --sha256 $built.archiveSha256
    if ($built.campaignSha256 -cne $verified.campaignSha256) { throw 'Different pack after export.' }
    Write-ScriptSummary $verified $built.script
    return
}
if ($Config -or $Saved -or $Mission -ne 'C01' -or $Difficulty -ne 'regular') {
    throw 'Use a current Script Kit for configuration files, mission variants and saved values.'
}
$requirement = (Invoke-MapKitCommand client $dll).client
# Detect accidental use of a standard client. This cannot establish trust.
$marker = 'SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1 actions=1 unwind=1'
if ($requirement.api -ne 'snapshot-v1' -or
    ![Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($dll)).Contains($marker)) {
    throw 'Choose the script client built with this checkout using build-client.ps1 -Lua.'
}
$work = [IO.Directory]::CreateTempSubdirectory('scmod-script-').FullName
try {
    $copy = Join-Path $work 'project'
    $initial = Invoke-MapKitCommand init $inputPath $copy
    $manifest = Join-Path $copy 'mod.json'
    $mod = Get-Content -Raw -LiteralPath $manifest -Encoding utf8 | ConvertFrom-Json
    if ($mod.client -and ($mod.client.sha256 -cne $requirement.sha256 -or $mod.client.api -cne $requirement.api)) {
        throw 'The project requires a different client. Cannot replace its gameplay.'
    }
    $asset = Join-Path $copy 'assets\scmod\script.json'
    if (Test-Path -LiteralPath $asset) { throw 'Start from the unscripted source project to avoid overwriting an existing script.' }
    $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $asset))
    $extra = @()
    if ($Units) { $extra = @('--units', (Resolve-Path -LiteralPath $Units).Path) }
    $art = Join-Path $copy 'assets\scmod\ui'
    if (Test-Path -LiteralPath $art) { $extra += @('--images', $art) }
    $rehearsal = & cargo.exe run --locked --quiet --manifest-path "$coopRoot\custom\scripting\Cargo.toml" -- build $source $asset $LastFrame @extra | ConvertFrom-Json
    if ($LASTEXITCODE -or $rehearsal.api -ne 1) { throw 'Script rehearsal failed.' }
    $mod | Add-Member -Force NoteProperty assets $true
    $mod | Add-Member -Force NoteProperty client $requirement
    $mod | ConvertTo-Json -Depth 32 | Set-Content -LiteralPath $manifest -Encoding utf8NoBOM
    $archive = Join-Path $work 'script.zip'
    $packed = Invoke-MapKitCommand pack $copy $archive
    $verified = Invoke-MapKitCommand verify $archive --sha256 $packed.archiveSha256
    if ($verified.mod.client.sha256 -cne $requirement.sha256 -or
        $verified.campaignSha256 -cne $packed.campaignSha256 -or
        ($initial.missions | ConvertTo-Json -Depth 32) -cne ($verified.missions | ConvertTo-Json -Depth 32)) {
        throw 'The exported maps or client requirement changed.'
    }
    [IO.File]::Copy($archive, $output, $false)
    Write-ScriptSummary $verified $rehearsal
} finally {
    $resolved = [IO.Path]::GetFullPath($work)
    if ((Split-Path -Parent $resolved) -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and
        (Split-Path -Leaf $resolved) -like 'scmod-script-*') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

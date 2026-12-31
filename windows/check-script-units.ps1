# Real games on loopback. All runs use the same disposable encounter.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$Client,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$TrustSha256,
    [Parameter(Mandatory)][string]$Install,
    [string]$Launcher,
    [switch]$ReactionOnly,
    [switch]$HitsOnly
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
if ((Get-FileHash -LiteralPath $Client).Hash.ToLowerInvariant() -cne $TrustSha256) {
    throw 'Select the independently reviewed script client.'
}
$tool = (Resolve-Path -LiteralPath (Join-Path $Kit 'coop-pack.exe')).Path
$help = & $tool --help | ConvertFrom-Json
if (!$help.ok -or !($help.usage -match 'coop-pack playtest ')) { throw 'Build the current Map Kit before running this test.' }
if (!$Launcher) { $Launcher = (Get-Content -Raw -LiteralPath "$coopTools\release-package.json" | ConvertFrom-Json).host }
$folder = New-Item -ItemType Directory -Path "$coopTools\desktop-unit-$([guid]::NewGuid().ToString('N'))"
$project = Join-Path $folder.FullName 'campaign'
python "$coopRoot\custom\test_maps.py" $project --live
if ($LASTEXITCODE) { throw 'Failed to create the diagnostic maps.' }
$source = Get-Content -LiteralPath "$coopRoot\custom\scripting\tests\encounter.lua" -Raw -Encoding utf8
$recipe = Join-Path $folder.FullName 'encounter.json'
$base = & $tool triggers $project --mission C01 --record 1 | ConvertFrom-Json
if (!$base.ok) { throw 'Could not read the diagnostic mission.' }
$placements = @(@{slot=6; type=37; x=352; y=448})
if ($ReactionOnly -and $HitsOnly) { throw 'Select only one focused encounter.' }
$modes = if ($ReactionOnly) { 'reaction' } elseif ($HitsOnly) { 'hits','hud' } else { 'control','stun','reaction','hits','hud' }
$results = foreach ($mode in $modes) {
    if ((Get-Process -Name StarCraft -ErrorAction SilentlyContinue) -or
        (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -Match 'desktop-audit|ui-audit|audit.mjs|sweep.mjs')) {
        throw 'Close other games and audits first.'
    }
    $path = Join-Path $folder.FullName "$mode.lua"
    $units = $placements
    if ($mode -in 'hits','hud') {
        $units += @(@{slot=2; type=1; x=256; y=496}, @{slot=6; type=37; x=864; y=448})
    }
    @{ sourceSha256=$base.sourceSha256; units=$units } |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $recipe -Encoding utf8NoBOM
    if ($mode -eq 'hud') {
        # Repeat the same starting placements without reading or changing combat.
        [IO.File]::WriteAllText($path, "return function(frame, game, ui) ui.text(20,20,16,0xffffffff,'Encounter') end")
    } elseif ($mode -in 'reaction','hits') {
        $name = if ($mode -eq 'hits') { 'impact' } else { 'stagger' }
        $example = Get-Content -LiteralPath "$coopRoot\custom\scripting\examples\$name.lua" -Raw -Encoding utf8
        $test = Get-Content -LiteralPath "$coopRoot\custom\scripting\tests\$mode.lua" -Raw -Encoding utf8
        [IO.File]::WriteAllText($path, "local react = (function()`n$example`nend)()`n$test")
    } else {
        $flag = ($mode -eq 'stun').ToString().ToLowerInvariant()
        [IO.File]::WriteAllText($path, "local stagger = $flag" + [Environment]::NewLine + $source)
    }
    $zip = Join-Path $folder.FullName "$mode.zip"
    $pack = & "$PSScriptRoot\pack-script.ps1" -Kit $Kit -Client $Client -Project $project -Script $path -Output $zip | ConvertFrom-Json
    if ($pack.client.sha256 -cne $TrustSha256) { throw 'Unexpected client requirement.' }
    Write-Host "Starting $mode encounter in C01 Regular with P1 and P2"
    $run = & $tool playtest $zip --launcher $Launcher --install $Install --mission C01 --frames 480 --encounter $recipe --client $Client --trust-sha256 $TrustSha256 | ConvertFrom-Json
    $run | ConvertTo-Json -Depth 16 | Set-Content -LiteralPath "$folder\$mode.json" -Encoding utf8NoBOM
    if (!$run.ok -or $run.cleanupWarning -or $run.decision -ne 'RETRY' -or $run.frame -ne 312 -or
        $run.players.Count -ne 2 -or ($run.slots -join ',') -ne '1,2') {
        throw "Unexpected encounter result. $($run.error)"
    }
    $states = foreach ($side in $run.players) {
        if ($side.lastSynced -ne 240 -or $side.lastState.frame -ne 240 -or !$side.snapshotConfirmed -or
            !$side.script.ready -or $side.script.stopped -or
            $side.assets.requested -notcontains 'scmod/script.json') { throw 'Missing synchronized state or script receipt.' }
        if ($mode -eq 'hud' -and !$side.script.painted) { throw 'Missing HUD draw on a player.' }
        $side.lastState | ConvertTo-Json -Depth 8 -Compress
    }
    if ($states[0] -cne $states[1]) { throw 'Differing unit observations.' }
    $state = $run.players[0].lastState
    if ($mode -eq 'hud') {
        Write-Host 'PASS both players drew the HUD and stayed in sync through combat.'
        continue
    }
    if ($mode -eq 'hits') {
        $first, $shot = $state.minerals
        $shield, $encoded = $state.gas
        $weapon = [Math]::Floor($encoded / 1000)
        $fatal = $encoded % 1000
        Write-Host "Ghost weapon $weapon at $first, Marine weapon 0 at $shot, shield hit $shield, kill $fatal"
        if ($weapon -ne 2 -or $first -le 0 -or $shot -le $first -or $shield -le 0 -or $fatal -le $shot) {
            throw 'Expected distinct attackers, a selective stun, shield damage and a fatal hit.'
        }
        Write-Host 'PASS both players reported the same impacts and weapon-specific effect.'
        continue
    }
    if ($mode -eq 'reaction') {
        $hit, $wound = $state.minerals
        $awake, $resumed = $state.gas
        Write-Host "First attack $hit, HP drop $wound, recovery $awake, attack after recovery $resumed"
        if ($hit -le 0 -or $wound -le $hit -or ($awake - $wound) -notin (56..64) -or $resumed -le $awake) {
            throw 'Expected a real hit, an eight-tick stagger and resumed combat.'
        }
        Write-Host 'PASS the example interrupted an attacking unit after HP loss on both clients.'
        continue
    }
    $row = [pscustomobject]@{
        mode=$mode; firstMovement=$state.minerals[0]; firstDamage=$state.minerals[1]
        firstActive=$state.gas[0]; checks=$state.gas[1]
    }
    Write-Host ($row | ConvertTo-Json -Compress)
    $row
}
if ($ReactionOnly -or $HitsOnly) { return }
$control, $stun = $results
if ($control.checks -ne 31 -or $stun.checks -ne 31 -or $control.firstMovement -le 0 -or
    $control.firstDamage -le 0 -or $stun.firstActive -le $control.firstDamage -or
    $stun.firstMovement -lt $stun.firstActive -or $stun.firstDamage -le $stun.firstMovement) {
    throw 'Expected verified health, shield and attack changes, delayed movement and resumed combat.'
}
Write-Host 'PASS both players observed the same unit changes, recovery and retry in both encounters.'

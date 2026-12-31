# Rehearse the same original exercise offline and in two isolated, private clients.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$Client,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$TrustSha256,
    [Parameter(Mandatory)][string]$Install,
    [string]$Launcher,
    [ValidateSet('operations','combat','poses','cards','voices','targeting')][string]$Case = 'operations',
    [switch]$HD,
    [switch]$Classic,
    [switch]$Encounter,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
if ($HD -and $Classic) { throw 'Choose one graphics mode at a time.' }
if ($Encounter -and ($Case -ne 'operations' -or $Offline)) { throw 'Use -Encounter with the live operations exercise.' }
if ((Get-FileHash -LiteralPath $Client).Hash.ToLowerInvariant() -cne $TrustSha256) {
    throw 'Choose the exact reviewed Lua client.'
}
$tool = (Resolve-Path -LiteralPath (Join-Path $Kit 'coop-pack.exe')).Path
if (!$Launcher -and !$Offline) { $Launcher = (Get-Content -Raw -LiteralPath "$coopTools\release-package.json" | ConvertFrom-Json).host }
$folder = New-Item -ItemType Directory -Path "$coopTools\desktop-scene-$([guid]::NewGuid().ToString('N'))"
$project = Join-Path $folder.FullName 'campaign'
$mode = if ($Case -eq 'cards') { '--live-cards' } else { '--live-controls' }
python "$coopRoot\custom\test_maps.py" $project $mode
if ($LASTEXITCODE) { throw 'Could not build the diagnostic map.' }
$tests = Join-Path $coopRoot 'custom\scripting\tests'
$script = Join-Path $tests "$Case.lua"
$config = Join-Path $tests "$Case.json"
$units = Join-Path $tests 'field.json'
if ($Case -eq 'combat') { $units = Join-Path $tests 'combat-field.json' }
if ($Case -eq 'targeting') {
    $examples = Join-Path $coopRoot 'custom\scripting\examples'
    $script = Join-Path $examples 'beacon.lua'
    $config = Join-Path $examples 'beacon.json'
    $units = Join-Path $examples 'beacon-field.json'
}
$zip = Join-Path $folder.FullName "$Case.zip"
$options = @('--units',$units)
$fixture = @()
if ($HD) {
    $requested = Join-Path $folder 'hd'
    $made = & $tool init $project $requested | ConvertFrom-Json
    if ($LASTEXITCODE -or !$made.ok) { throw 'Could not prepare the HD project.' }
    $meta = Get-Content -Raw -LiteralPath "$requested\mod.json" | ConvertFrom-Json
    $meta | Add-Member -Force NoteProperty hd $true
    $meta | ConvertTo-Json -Depth 32 | Set-Content -LiteralPath "$requested\mod.json" -Encoding utf8NoBOM
    $project = $requested
}
if ($Case -eq 'voices') {
    $base = Join-Path $folder 'project'
    $created = & $tool init $project $base | ConvertFrom-Json
    if ($LASTEXITCODE -or !$created.ok) { throw 'Could not prepare the audio project.' }
    $mod = Get-Content -Raw -LiteralPath "$base\mod.json" | ConvertFrom-Json
    $mod | Add-Member -Force NoteProperty assets $true
    $mod | ConvertTo-Json -Depth 32 | Set-Content -LiteralPath "$base\mod.json" -Encoding utf8NoBOM
    $sound = New-Item -ItemType Directory -Path "$base\assets\scmod\sound" -Force
    @'
import pathlib,sys,wave
for name, frames in [('start',20),('turn',25),('finish',30)]:
    with wave.open(str(pathlib.Path(sys.argv[1])/(name+'.wav')),'wb') as out:
        out.setparams((1,2,8000,0,'NONE',''))
        out.writeframes(bytes(frames*336*2))
'@ | python - $sound.FullName
    if ($LASTEXITCODE) { throw 'Could not generate diagnostic WAV files.' }
    $project = $base
    $fixture = @('--sounds',$sound.FullName)
}
if ($Case -eq 'poses') {
    # The tiny test directory contains two available starts. It never
    # enters a project or game. The live trial uses BW's installed table.
    $mock = [byte[]]::new(50)
    $mock[0] = 42
    $mock[2] = 5
    [Text.Encoding]::ASCII.GetBytes('SCPE').CopyTo($mock,6)
    $mock[10] = 12
    $mock[36] = $mock[38] = 2
    $mock[42] = 1
    $mock[44] = 6
    $mock[46] = $mock[47] = 255
    $file = Join-Path $folder 'offline.bin'
    [IO.File]::WriteAllBytes($file,$mock)
    $fixture = @('--iscript',$file)
    $options = @()
}
$trial = & "$Kit\scmod-script.exe" check $script 480 --config $config --units $units --width 2048 --height 2048 @fixture | ConvertFrom-Json
if ($LASTEXITCODE -or !$trial) { throw 'Rehearsal failed.' }
if ($Case -eq 'operations' -and ($trial.counters.'Minerals(1)' -ne 1019 -or $trial.counters.'Minerals(2)' -ne 15 -or
        $trial.counters.'Gas(1)' -ne 1 -or $trial.counters.'Gas(2)' -ne 1 -or $trial.unitEventCount -ne 8)) {
    throw 'Check the simulated orders, appearance, deaths and kill credit.'
}
if ($Case -eq 'combat' -and ($trial.counters.'Minerals(1)' -ne 1536 -or $trial.counters.'Minerals(2)' -ne 184 -or
        $trial.counters.'Gas(1)' -ne 15 -or $trial.counters.'Gas(2)' -ne 1 -or $trial.weaponHits -ne 3)) {
    throw 'Check simulated damage, survival and finishing credit.'
}
if ($Case -eq 'poses' -and ($trial.counters.'Minerals(1)' -ne 58 -or $trial.counters.'Minerals(2)' -ne 3)) {
    throw 'Check simulated pose and restoration.'
}
if ($Case -eq 'voices' -and ($trial.soundCount -ne 10 -or $trial.counters.'Minerals(2)' -ne 91)) {
    throw 'Check audio timing, targeting and skip.'
}
if ($Case -eq 'targeting' -and ($trial.actionsAccepted -ne 1 -or $trial.actionsIgnored -ne 1 -or
        $trial.counters.'Gas(2)' -ne 1 -or $trial.counters.'Minerals(2)' -ne 30)) {
    throw 'Check selection, owner and target delivery.'
}
if ($Case -eq 'cards' -and (($trial.commands.'106'.keep -join ',') -ne '7,286,236' -or $trial.counters.'Minerals(2)' -ne 1)) {
    throw 'Check card declaration and simulated selection.'
}
$link = @('--client', $Client)
$approval = @('--client', $Client, '--trust-sha256', $TrustSha256)
if ($Launcher -and (Test-Path -LiteralPath "$Kit\custom\lua.json")) {
    $included = Join-Path $Launcher 'bin\lua\shieldbattery_64.dll'
    if ((Test-Path -LiteralPath $included) -and (Get-FileHash -LiteralPath $included).Hash.ToLowerInvariant() -ceq $TrustSha256) {
        $link = @()
        $approval = @('--allow-scripts')
    }
}
$built = & $tool script $project $zip @link --lua $script --config $config @options --frames 480 | ConvertFrom-Json
if ($LASTEXITCODE -or !$built.ok -or $built.mod.client.sha256 -cne $TrustSha256) { throw "Could not package the exercise. $($built.error)" }
Write-Host "PASS $Case rehearsal and pack $($built.packCode)"
if ($Offline) { return }
if ((Get-Process -Name StarCraft -ErrorAction SilentlyContinue) -or
    (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -Match 'desktop-audit|ui-audit|audit.mjs|sweep.mjs')) {
    throw 'Close other games and audits first.'
}
Write-Host "Starting $Case in C01 Regular with P1 and P2"
if ($Case -eq 'targeting') {
    Write-Host 'In the P2 window, select the Zealot, click Mark point and then click the ground.'
}
$display = @()
if ($Classic) { $display = @('--graphics','classic') }
if ($Encounter) {
    $original = (Get-FileHash -LiteralPath $zip).Hash
    $source = & $tool triggers $zip --mission C01 --record 1 | ConvertFrom-Json
    if ($LASTEXITCODE -or !$source.ok) { throw 'Missing original C01 hash.' }
    $recipe = Join-Path $folder 'encounter.json'
    @{ sourceSha256=$source.sourceSha256; units=@(@{slot=1; type=7; x=352; y=720}) } |
        ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $recipe -Encoding utf8NoBOM
    $display += @('--encounter', $recipe)
}
$r = & $tool playtest $zip --launcher $Launcher --install $Install --mission C01 --frames 480 @approval @display | ConvertFrom-Json
$r | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath "$folder\result.json" -Encoding utf8NoBOM
if (!$r.ok -or $r.cleanupWarning -or $r.stop -ne 'checkpoint' -or $r.frame -ne 480 -or $r.players.Count -ne 2 -or ($r.slots -join ',') -ne '1,2') {
    throw "Unexpected exercise result. $($r.error)"
}
if ($Encounter) {
    if ($r.encounter.sourceSha256 -cne $source.sourceSha256 -or $r.encounter.units.Count -ne 1 -or
        $r.encounter.mapSha256 -ceq $source.sourceSha256 -or $r.testPack -ceq $r.sourcePack -or
        (Get-FileHash -LiteralPath $zip).Hash -cne $original) {
        throw 'The encounter should change only the test variant in a disposable copy.'
    }
    Write-Host 'PASS a staged encounter with mission information and an unchanged source ZIP'
}
$states = foreach ($side in $r.players) {
    if ($side.lastSynced -ne 480 -or $side.lastState.frame -ne 480 -or !$side.snapshotConfirmed -or !$side.script.ready -or $side.script.stopped) {
        throw 'Missing state, asset receipt or script result.'
    }
    $side.lastState | ConvertTo-Json -Depth 8 -Compress
    if ($HD -and (!$r.hdRequested -or $side.script.graphics -ne 'hd')) {
        throw 'Could not confirm HD rendering on both clients.'
    }
    if ($Classic -and ($r.testGraphics -ne 'classic' -or $side.script.graphics -ne 'classic')) {
        throw 'Could not confirm Classic rendering on both clients.'
    }
    if ($Case -in 'operations','combat') {
        $credit = $side.script.credit
        $at = if ($Case -eq 'operations') { 166 } else { 364 }
        if ($credit.frame -ne $at -or $credit.slot -ne 1 -or $credit.type -ne 37 -or
            $credit.kills -ne 1 -or $credit.points -ne 50) { throw 'Missing one P1 kill and 50 points.' }
    }
    if ($side.script.graphics) { Write-Host "$($side.role) rendered in $($side.script.graphics)" }
    if ($Case -eq 'voices') {
        $extra = [int]($side.role -eq 'guest')
        $audio = $side.script.audio
        if (!$audio.game -or !$audio.output -or $audio.play -ne (6 + $extra) -or $audio.stop -ne (1 + $extra)) {
            throw "Check the game cue, audio output and local delivery to $($side.role)."
        }
    }
    if ($Case -eq 'cards' -and ($side.script.cards.'106'.icons -ne 3 -or $side.script.cards.'106'.kept -ne 4 -or $side.script.cards.'106'.original -ne 10)) {
        throw 'Expected three distinct icons with four conditional rows on the command center.'
    }
}
if ($states[0] -cne $states[1]) { throw 'Players observed different states.' }
$state = $r.players[0].lastState
$observed = ($state.minerals -join ',') + ' / ' + ($state.gas -join ',')
Write-Host "Both players at frame 480 reported $observed"
if ($Case -eq 'operations' -and $observed -ne '1023,15 / 1,1') {
    throw 'Check unit orders, movement, appearance, creation, removal, death counters and credit.'
}
if ($Case -eq 'combat' -and $observed -ne '1536,184 / 15,1') {
    throw 'Check raw rifle damage, scaling, survival and finishing credit.'
}
if ($Case -eq 'poses' -and ($observed -notmatch '^58,7 / 0,\d+$')) {
    throw 'Check pose, elapsed time and movement after the pose.'
}
if ($Case -eq 'cards' -and $state.minerals[0] -ne 1) { throw 'No command center.' }
if ($Case -eq 'voices' -and ($state.minerals -join ',') -ne '3,91') { throw 'Unexpected audio timing.' }
if ($Case -eq 'targeting') {
    $a = $r.players[0].script.recentActions[0]
    if ($a.slot -ne 2 -or $a.id -ne 54 -or $a.frame -ne $state.minerals[1] -or
        $a.x -ne $state.minerals[0] -or $a.y -ne $state.gas[0] -or $state.gas[1] -le 0 -or
        ($a | ConvertTo-Json -Compress) -cne ($r.players[1].script.recentActions[0] | ConvertTo-Json -Compress)) {
        throw 'Both clients must report the P2 selection, target coordinates and delivery frame.'
    }
}
Write-Host "PASS $Case in a local pair"

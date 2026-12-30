# Two real games on loopback. Uses an original, disposable HUD fixture.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$Client,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$TrustSha256,
    [Parameter(Mandatory)][string]$Install,
    [string]$Launcher,
    [switch]$Actions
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
$folder = New-Item -ItemType Directory -Path "$coopTools\desktop-hud-$([guid]::NewGuid().ToString('N'))"
$project = Join-Path $folder.FullName 'campaign'
$previous = $env:COOP_QA_RELEASE
try {
    $env:COOP_QA_RELEASE = '1'
    $mode = if ($Actions) { '--live-controls' } else { '--live' }
    python "$coopRoot\custom\test_maps.py" $project $mode
    if ($LASTEXITCODE) { throw 'Failed to create the diagnostic maps.' }
} finally {
    $env:COOP_QA_RELEASE = $previous
}
$manifest = Join-Path $coopRoot 'custom\scripting\Cargo.toml'
$example = Join-Path $coopRoot 'custom\scripting\examples\radio.lua'
$base = Join-Path $folder.FullName 'project'
$created = & $tool init $project $base | ConvertFrom-Json
if ($LASTEXITCODE -or !$created.ok) { throw 'Could not prepare the diagnostic project.' }
$mod = Get-Content -Raw -LiteralPath "$base\mod.json" | ConvertFrom-Json
$mod | Add-Member -Force NoteProperty assets $true
$mod | ConvertTo-Json -Depth 32 | Set-Content -LiteralPath "$base\mod.json" -Encoding utf8NoBOM
$images = New-Item -ItemType Directory -Path "$base\assets\scmod\ui" -Force
& cargo.exe run --locked --quiet --manifest-path $manifest --example portrait -- "$images\operator.png"
if ($LASTEXITCODE) { throw 'Could not make the diagnostic sheet.' }
$zip = "$folder\radio.zip"
$extra = @{}
$frames = 480
if ($Actions) {
    $frames = 1440
    $radio = Get-Content -Raw -LiteralPath $example -Encoding utf8
    $transfer = Get-Content -Raw -LiteralPath "$coopRoot\custom\scripting\examples\transfer.lua" -Encoding utf8
    $example = "$folder\actions.lua"
    $fixture = @"
local radio = (function()
$radio
end)()
local transfer = (function()
$transfer
end)()
return function(frame, game, ui)
    if frame == 1 then
        for p = 1, 2 do
            game.set_minerals(p, 100)
            game.set_gas(p, 0)
        end
    end
    radio(frame, game, ui)
    transfer(frame, game, ui)
end
"@
    [IO.File]::WriteAllText($example, $fixture)
    $extra.Units = "$coopRoot\custom\scripting\examples\actions.json"
}
$pack = & "$PSScriptRoot\pack-script.ps1" -Kit $Kit -Client $Client -Project $base -Script $example -Output $zip @extra | ConvertFrom-Json
if ($pack.client.sha256 -cne $TrustSha256 -or ($pack.images.'operator.png' -join ',') -ne '128,32' -or
    (!$Actions -and $pack.simulatedOverlayFrames -ne 240) -or
    ($Actions -and ($pack.simulatedActionsAccepted -ne 2 -or $pack.simulatedActionsIgnored -ne 2))) {
    throw 'Unexpected rehearsal or client requirement.'
}
if ((Get-Process -Name StarCraft -ErrorAction SilentlyContinue) -or
    (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -Match 'desktop-audit|ui-audit|audit.mjs|sweep.mjs')) {
    throw 'Close other games and audits first.'
}
Write-Host 'Starting the radio HUD in C01 Regular with P1 and P2'
if ($Actions) { Write-Host 'In each game window click Send once before the 1440-frame checkpoint.' }
$run = & $tool playtest $zip --launcher $Launcher --install $Install --mission C01 --frames $frames --client $Client --trust-sha256 $TrustSha256 | ConvertFrom-Json
$run | ConvertTo-Json -Depth 16 | Set-Content -LiteralPath "$folder\hud.json" -Encoding utf8NoBOM
$checkpoint = if ($Actions) { $frames } else { 240 }
if (!$run.ok -or $run.cleanupWarning -or
    ($Actions -and ($run.stop -ne 'checkpoint' -or $run.frame -ne $checkpoint)) -or
    (!$Actions -and ($run.decision -ne 'RETRY' -or $run.frame -ne 312)) -or
    $run.players.Count -ne 2 -or ($run.slots -join ',') -ne '1,2') { throw "Unexpected HUD result. $($run.error)" }
$states = foreach ($side in $run.players) {
    if ($side.lastSynced -ne $checkpoint -or $side.lastState.frame -ne $checkpoint -or !$side.snapshotConfirmed -or
        $side.assets.requested -notcontains 'scmod/script.json' -or $side.assets.requested -notcontains 'scmod/ui/operator.png' -or
        !$side.script.ready -or !$side.script.painted -or $side.script.stopped -or $side.script.textures -ne 1 -or $side.script.animated -ne 1) {
        throw 'Missing synchronized state, asset receipt or animation. Use a Map Kit with script diagnostics.'
    }
    if ($Actions) {
        if ($side.script.actionCount -ne 2 -or ($side.lastState.minerals -join ',') -ne '50,50' -or
            ($side.lastState.gas -join ',') -ne '25,25' -or
            (($side.script.recentActions.slot | Sort-Object) -join ',') -ne '1,2') {
            throw 'Expected one successful transfer from each player.'
        }
        foreach ($event in $side.script.recentActions) {
            if ($event.id -ne (100 + $event.slot) -or $event.issued -ge $event.frame) {
                throw 'Unexpected sender, button or action frame.'
            }
        }
        Write-Host ($side.script.recentActions | ConvertTo-Json -Compress)
        $side.script.recentActions | ConvertTo-Json -Compress
    }
    $side.lastState | ConvertTo-Json -Depth 8 -Compress
}
if ($Actions) {
    if ($states.Count -ne 4 -or $states[0] -cne $states[2] -or $states[1] -cne $states[3]) {
        throw 'Differing action delivery or game state.'
    }
    Write-Host 'PASS both transfers agreed on sender, delivery frame and resources at 1440.'
    return
}
if ($states[0] -cne $states[1]) { throw 'Differing game state during HUD test.' }
Write-Host 'PASS both players loaded the sheet, submitted different cells, synchronized at 240 and retried at 312.'

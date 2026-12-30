# Run only with the reviewed Lua client and an idle local game install.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$Client,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$TrustSha256,
    [Parameter(Mandatory)][string]$Install,
    [string]$Launcher,
    [ValidateSet('all','victory','defeat','limit','failure')][string]$Case = 'all'
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
if ((Get-FileHash -LiteralPath $Client).Hash.ToLowerInvariant() -cne $TrustSha256) {
    throw 'Select the independently reviewed script client.'
}
$tool = (Resolve-Path -LiteralPath (Join-Path $Kit 'coop-pack.exe')).Path
$help = & $tool --help | ConvertFrom-Json
if (!$help.ok -or !($help.usage -match 'coop-pack script ') -or !($help.usage -match 'playtest .*--solo')) {
    throw 'Extract a current Map Kit with Lua and solo testing support.'
}
if (!$Launcher) { $Launcher = (Get-Content -Raw -LiteralPath "$coopTools\release-package.json" | ConvertFrom-Json).host }
$included = Join-Path $Launcher 'bin\lua\shieldbattery_64.dll'
$useIncluded = (Test-Path -LiteralPath "$Kit\custom\lua.json") -and
    (Test-Path -LiteralPath $included) -and (Get-FileHash -LiteralPath $included).Hash.ToLowerInvariant() -ceq $TrustSha256
$folder = New-Item -ItemType Directory -Path "$coopTools\desktop-script-solo-$([guid]::NewGuid().ToString('N'))"
$project = Join-Path $folder.FullName 'campaign'
python "$coopRoot\custom\test_maps.py" $project --live-solo
if ($LASTEXITCODE) { throw 'Failed to create the solo diagnostics.' }
$modes = if ($Case -eq 'all') { 'victory','defeat','limit','failure' } else { $Case }
foreach ($mode in $modes) {
    if ((Get-Process -Name StarCraft -ErrorAction SilentlyContinue) -or
        (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -Match 'desktop-audit|ui-audit|audit.mjs|sweep.mjs')) {
        throw 'Close other games and audits first.'
    }
    $map = if ($mode -eq 'defeat') { "$project\defeat.scx" } else { "$project\victory.scx" }
    $inputFile = $map
    $extra = @()
    $seconds = if ($mode -eq 'limit') { 2 } else { 60 }
    if ($mode -in 'victory','failure') {
        $script = Join-Path $folder.FullName "$mode.lua"
        $inputFile = Join-Path $folder.FullName "$mode.zip"
        $amount = if ($mode -eq 'failure') { -1 } else { 150 }
        # Only the deliberate failure writes an invalid value. Its rehearsal
        # stops early so we can verify the live diagnostic and cleanup.
        $source = @"
return function(frame, game, ui)
    if frame == 96 then game.set_minerals(3, $amount) end
    ui.text(40, 100, 22, 0xffffffff, "Pilot  " .. game.minerals(3))
end
"@
        [IO.File]::WriteAllText($script, $source)
        $frames = if ($mode -eq 'failure') { 48 } else { 480 }
        $link = @()
        if (!$useIncluded) { $link = @('--client', $Client) }
        $built = & $tool script $map $inputFile --lua $script --frames $frames @link | ConvertFrom-Json
        if (!$built.ok -or $built.mod.client.sha256 -cne $TrustSha256 -or $built.mod.mode -ne 'solo') {
            throw "Unexpected client or mode. $($built.error)"
        }
        $extra = @('--allow-scripts')
        if (!$useIncluded) { $extra = @('--client', $Client, '--trust-sha256', $TrustSha256) }
    }
    Write-Host "Starting $mode test in C01 Regular with P3 versus P6"
    $r = & $tool playtest $inputFile --solo --seconds $seconds --launcher $Launcher --install $Install @extra | ConvertFrom-Json
    $code = $LASTEXITCODE
    $r | ConvertTo-Json -Depth 16 | Set-Content -LiteralPath "$folder\$mode.json" -Encoding utf8NoBOM
    if (!$r -or $r.players.Count -ne 1) { throw "Expected a solo report. $($r.error)" }
    $side = $r.players[0]
    if ($r.cleanupWarning -or $side.role -ne 'solo' -or !$side.playing -or
        ($r.slots -join ',') -ne '3' -or $side.samples -ne 0 -or $null -ne $side.lastSynced -or
        $r.coop -or $r.requestedSeconds -ne $seconds -or $r.requestedFrames) {
        throw "Unexpected solo state. $($r.error)"
    }
    if ($mode -in 'victory','failure' -and (!$side.snapshotConfirmed -or !$side.script.ready -or
        $side.assets.requested -notcontains 'scmod/script.json')) { throw 'No script receipt.' }
    if ($mode -eq 'failure') {
        if ($r.ok -or $code -ne 1 -or !$side.script.stopped -or $side.script.stoppedAt -ne 96 -or
            $r.error -notmatch 'script stopped on solo at frame 96\.' -or $r.outcome -or
            $side.script.error -notmatch 'scenario\.lua.*:2:.*integer counter') {
            throw "Expected a script failure at frame 96. $($r.error)"
        }
    } elseif (!$r.ok -or $code) { throw "Solo test failed. $($r.error)" }
    elseif ($mode -eq 'limit') {
        if ($r.stop -ne 'time-limit' -or $r.outcome) { throw 'Expected a clean interruption without a result.' }
    } elseif ($r.stop -ne 'result' -or $r.outcome -ne $mode -or ($mode -eq 'victory' -and !$side.script.painted)) {
        throw "Missing result or script drawing in $mode."
    }
    Write-Host "PASS solo $mode"
}

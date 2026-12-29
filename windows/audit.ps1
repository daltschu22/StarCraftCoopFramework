# Select Resume, Release or ReleaseEasy for live games. The default only
# verifies existing captures and never starts StarCraft.
param(
    [ValidateSet('Recheck', 'Resume', 'Release', 'ReleaseEasy')][string]$Mode = 'Recheck',
    [string[]]$Only = @(),
    [ValidateRange(1, 2)][int]$Pairs = 1
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
function Assert-CoopGamesClosed {
    if (Get-Process -Name StarCraft -ErrorAction SilentlyContinue) {
        throw 'Close StarCraft before starting another pair.'
    }
}
function Invoke-CoopCheck {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE) { throw "Check failed in $Program $($Arguments[0])" }
}

Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $packaged = $Mode -in 'Release', 'ReleaseEasy'
    if ($Pairs -gt 1 -and $Mode -ne 'Resume') { throw 'Parallel pairs are only supported for Resume.' }
    if ($packaged) {
        $pkg = Get-Content -LiteralPath .\local\release-package.json -Raw | ConvertFrom-Json
        if ($pkg.mode -ne 'release' -or (Get-FileHash -LiteralPath $pkg.archive).Hash -ne $pkg.sha256) {
            throw 'Rebuild and verify the portable archive first.'
        }
        $node = Join-Path $pkg.host 'bin\node.exe'
        $list = if ($Mode -eq 'ReleaseEasy') { '--list-easy' } else { '--list' }
        $available = @(& $node --no-warnings windows/room-audit.mjs $list)
    } else {
        $node = (Get-Command node.exe).Source
        $available = @(& $node windows/cases.mjs --suites)
    }
    if ($LASTEXITCODE -or !$available.Count) { throw 'Cannot read the audit list.' }
    foreach ($name in $Only) {
        if ($available -cnotcontains $name) { throw "Unknown check $name. Choose from $available" }
    }
    $selected = if ($Only.Count) { $Only } else { $available }
    if (!$Only.Count -and $Mode -eq 'Resume') {
        # Exercise all mission paths and branch destinations before the
        # extra defeat, timing and alternative-order cases.
        $selected = @('progression', 'splits') + @($available | Where-Object { $_ -notin 'progression', 'splits' })
    }
    if ($Mode -ne 'Recheck') { Assert-CoopGamesClosed }
    Invoke-CoopCheck python @('windows/inputs.py')
    if (!$packaged) {
        # inputs.py has just rebuilt every case from the verified archive.
        $inputs = (Get-FileHash -Algorithm SHA256 -LiteralPath .\evidence\inputs.tsv).Hash.ToLowerInvariant()
    }
    if (!$Only.Count -and $Mode -ne 'ReleaseEasy') {
        foreach ($script in 'balance', 'switch_paths', 'turn_order') {
            Invoke-CoopCheck python @("windows/$script.py")
        }
        if ($Mode -eq 'Release') {
            Invoke-CoopCheck $node @('--no-warnings', 'windows/playable.mjs')
            Invoke-CoopCheck $node @('--no-warnings', 'windows/desktop-audit.mjs', 'release', 'files')
            Invoke-CoopCheck $node @('--no-warnings', 'windows/desktop-audit.mjs', 'release', 'compatibility')
            & "$PSScriptRoot\audit-ui.ps1" -Mode release -Report
            & "$PSScriptRoot\audit-ui.ps1" -Mode release -Installed -Live
            if ($pkg.kit) {
                foreach ($exercise in 'custom', 'custom-resume') {
                    Assert-CoopGamesClosed
                    Invoke-CoopCheck $node @('--no-warnings', 'windows/desktop-audit.mjs', 'release', $exercise)
                }
            }
            Assert-CoopGamesClosed
            Invoke-CoopCheck $node @('--no-warnings', 'windows/desktop-audit.mjs', 'release', 'reconnect')
        }
    }
    $jobs = @($selected)
    if ($Mode -eq 'Recheck' -or $Pairs -gt 1) {
        # Share one queue across x64 suites so a lone long mission doesn't
        # leave the other pair idle. The 32-bit build has a separate cache.
        $x64 = @($selected | Where-Object { $_ -ne 'quick' })
        $jobs = @()
        if ($x64.Count) { $jobs += ($x64 -join ',') }
        if ($selected -contains 'quick') { $jobs += 'quick' }
    }
    $failures = @()
    foreach ($name in $jobs) {
        if ($Mode -ne 'Recheck') { Assert-CoopGamesClosed }
        if ($packaged) {
            $arguments = @('--no-warnings', 'windows/room-audit.mjs', $name, 'x86_64', $pkg.host, $pkg.guest)
            $log = "local/room-release-$name.log"
        } else {
            $arch = if ($name -eq 'quick') { 'x86' } else { 'x86_64' }
            $flag = if ($Mode -eq 'Recheck') { '--verify-only' } else { '--resume' }
            $arguments = @('windows/sweep.mjs', $name, $arch, $flag, "--inputs-sha256=$inputs")
            if ($Pairs -gt 1) { $arguments += '--jobs=2' }
            $prefix = if ($Mode -eq 'Recheck') { 'recheck' } else { 'sweep' }
            $label = if ($name.Contains(',')) { 'batch' } else { $name }
            $log = "local/$prefix-$label-$arch.log"
        }
        Write-Output "Starting $Mode $name"
        & $node @arguments 2>&1 | Tee-Object -FilePath $log
        if ($LASTEXITCODE) {
            $retryNames = $name.Split(',')
            if ($retryNames.Count -gt 1 -and (Get-Content -LiteralPath $log -Tail 1) -match '^Incomplete suites ([A-Za-z0-9,]+)$') {
                $incomplete = $Matches[1].Split(',')
                if (!@($incomplete | Where-Object { $retryNames -cnotcontains $_ }).Count) { $retryNames = $incomplete }
            }
            $failures += $retryNames
        }
    }
    if ($failures.Count) {
        $retry = ".\windows\audit.ps1 -Mode $Mode -Only '" + ($failures -join "','") + "'"
        if ($Pairs -gt 1) { $retry += " -Pairs $Pairs" }
        throw "Incomplete checks in $failures. See the logs in local. Retry just these checks with `n$retry"
    }
    if (!$Only.Count -and !$packaged) {
        foreach ($report in 'coverage', 'opening-balance', 'pressure') {
            Invoke-CoopCheck $node @("windows/$report.mjs", '--publish')
        }
        Invoke-CoopCheck $node @('windows/review.mjs', '--complete')
    }
    Write-Output "Passed $(@($selected).Count) $Mode checks."
} finally {
    Pop-Location
}

# Give a player opening the launcher during a sweep time to start a room.
# A setup window already idle at the start can remain open.
param([int]$SiblingId = 0, [int]$SupervisorId = 0, [int]$MeasureWorker = 0)
$ErrorActionPreference = 'Stop'

if ($MeasureWorker) {
    # Count only private, resident memory for this worker and both games.
    $clients = @(Get-CimInstance Win32_Process -Filter "Name='StarCraft.exe' AND ParentProcessId=$MeasureWorker" -Property ProcessId)
    if ($clients.Count -ne 2) { return }
    $measurements = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property WorkingSetPrivate,IDProcess `
        -Filter "IDProcess=$MeasureWorker OR IDProcess=$($clients[0].ProcessId) OR IDProcess=$($clients[1].ProcessId)")
    if ($measurements.Count -eq 3) {
        [math]::Floor(($measurements | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB)
    }
    return
}
$sweepStart = if ($SupervisorId) { (Get-Process -Id $SupervisorId).StartTime }
function Test-CoopPlayerActive {
    foreach ($app in (Get-Process -Name 'Campaign Co-op' -ErrorAction SilentlyContinue)) {
        # The launcher requires StarCraft to be closed BEFORE it can open
        # a room. Waiting for an established connection alone would keep
        # blocking a new host or guest with the next diagnostic pair.
        if ($sweepStart -and $app.StartTime -gt $sweepStart) { return $true }
        $children = Get-CimInstance -ClassName Win32_Process -Property ProcessId `
            -Filter "Name='node.exe' AND ParentProcessId=$($app.Id)"
        foreach ($worker in $children) {
            $connections = Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection `
                -Filter "OwningProcess=$($worker.ProcessId)" -Property State
            foreach ($connection in $connections) {
                # Listening, opening or established. Exclude closing sockets.
                if ($connection.State -in 2,3,4,5) { return $true }
            }
        }
    }
    return $false
}

$announced = $false
while (Test-CoopPlayerActive) {
    if (!$announced) { Write-Output 'Waiting for the player to close the co-op launcher or room before testing.' }
    $announced = $true
    Start-Sleep -Seconds 4
    if ($sweepStart -and (Get-Process -Id $SupervisorId).StartTime -ne $sweepStart) {
        throw 'Audit supervisor changed while waiting for the player.'
    }
}

# A parallel sweep may overlap one other pair from this same supervisor.
# Never exempt a game by name alone or trust a stale process ID.
if ($SiblingId) {
    $games = @(Get-CimInstance Win32_Process -Filter "Name='StarCraft.exe'" -Property ParentProcessId)
    if ($games.Count) {
        $worker = Get-CimInstance Win32_Process -Filter "Name='node.exe' AND ProcessId=$SiblingId"
        $scriptPath = Join-Path $PSScriptRoot 'pair.mjs'
        if (!$SupervisorId -or !$worker -or $worker.ParentProcessId -ne $SupervisorId -or
            !$worker.CommandLine -or $worker.CommandLine.IndexOf($scriptPath, [StringComparison]::OrdinalIgnoreCase) -lt 0 -or
            $games.Count -gt 2 -or @($games | Where-Object { $_.ParentProcessId -ne $SiblingId }).Count) {
            throw 'Close StarCraft before the paired check'
        }
    }
}

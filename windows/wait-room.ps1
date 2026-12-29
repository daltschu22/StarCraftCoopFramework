# A launcher can have a room open before either game starts. Check only the
# connection state of its worker. An idle setup window can remain open.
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
function Test-CoopOpenRoom {
    foreach ($app in (Get-Process -Name 'Campaign Co-op' -ErrorAction SilentlyContinue)) {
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
while (Test-CoopOpenRoom) {
    if (!$announced) { Write-Output 'Waiting for the active co-op room to close before testing.' }
    $announced = $true
    Start-Sleep -Seconds 4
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

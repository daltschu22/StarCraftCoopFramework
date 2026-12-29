# A launcher can have a room open before either game starts. Check only the
# connection state of its worker. An idle setup window can remain open.
$ErrorActionPreference = 'Stop'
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

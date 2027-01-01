# Build a fresh Roster pack from local data and run one private C01 game.
# Neither the standalone host plugin nor a third-party loader is used.
[CmdletBinding(DefaultParameterSetName='Auto')]
param(
    [Parameter(Mandatory)][string]$Install,
    [Parameter(Mandatory)][string]$Template,
    [string]$Recipe = "$PSScriptRoot\..\author\example.json",
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$Launcher,
    [Parameter(Mandatory)][string]$Client,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$TrustSha256,
    [Parameter(ParameterSetName='Manual')][switch]$Manual,
    [Parameter(ParameterSetName='Control')][switch]$Control,
    [ValidateRange(45,300)][int]$Seconds = 75
)
$ErrorActionPreference = 'Stop'
$units = Split-Path -Parent $PSScriptRoot
$root = [IO.Path]::GetFullPath("$units\..\..\..")
$exe = (Resolve-Path -LiteralPath "$Kit\coop-pack.exe").Path
$clientFile = (Resolve-Path -LiteralPath $Client).Path
if ((Get-FileHash -LiteralPath $clientFile).Hash -ne $TrustSha256) {
    throw 'The selected client does not match the reviewed SHA-256.'
}
if (Get-Process -Name 'StarCraft*' -ErrorAction SilentlyContinue) {
    throw 'A StarCraft session is already running.'
}
$work = "$root\local\roster-native-$([guid]::NewGuid().ToString('N'))"
$null = New-Item -ItemType Directory -Path $work
$map = "$work\project"
$assets = "$map\assets\scmod\data"
$zip = "$work\roster.zip"
$stock = & python -B "$units\stock\extract.py" $Install
if ($LASTEXITCODE) { throw 'The classic unit data could not be verified.' }
$source = Join-Path $root ($stock | ConvertFrom-Json).copy
& python -B "$units\scenario\generate.py" $Template $map | Out-Host
if ($LASTEXITCODE) { throw 'Could not generate Roster.scx.' }
$null = New-Item -ItemType Directory -Path $assets
$description = & node "$units\author\units.mjs" $source $Recipe "$assets\units.dat" --roster
if ($LASTEXITCODE) { throw 'Invalid infantry recipe.' }
$table = $description | ConvertFrom-Json
if ((Get-FileHash -LiteralPath "$map\Roster.scx").Hash -ne '9a906935a55e2866bba6810340fdc892abbc3f6be59bf6f7650bd22a6aa77abd' -or
    (Get-FileHash -LiteralPath "$assets\units.dat").Hash -ne $table.sha256) {
    throw 'Expected the reviewed Roster map and the freshly authored table.'
}
$description | Set-Content -LiteralPath "$work\definitions.json" -Encoding utf8
# The client checks exact script and engine file identities, including newlines.
$manifest = '{"format":1,"id":"native-roster","version":"1.0.0","title":"Native Roster","mode":"solo","gameBuild":13515,"players":1,"assets":true,"entry":"Roster.scx"}'
$config = '{"requires":["info","diagnostics","orders","engine-dat"]}'
$observer = 'return function(f,g) if f==1 or f==24 or f==240 then g.log("Roster rows "..g.dat_count("units").." marines "..#g.units(1,0)) end end'
[IO.File]::WriteAllText("$map\mod.json", $manifest)
[IO.File]::WriteAllText("$assets\engine.json", '{"tables":["units"],"briefing":false,"availability":false,"choices":[]}' + [char]10)
[IO.File]::WriteAllText("$work\config.json", $config)
[IO.File]::WriteAllText("$work\observe.lua", $observer + [char]13 + [char]10)
& $exe script $map $zip --config "$work\config.json" --lua "$work\observe.lua" --client $clientFile --frames 240 | Out-Null
if ($LASTEXITCODE) { throw 'Failed to pack the Roster observer.' }
& $exe verify $zip --sha256 (Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant() | Out-Null
if ($LASTEXITCODE) { throw 'The local pack did not verify.' }
$probe = $env:SB_COOP_UNIT_PROBE
$roster = $env:SB_COOP_ROSTER
$orders = $env:SB_COOP_ROSTER_ORDERS
$previousPin = $env:SB_COOP_ROSTER_DAT_SHA256
try {
    $env:SB_COOP_ROSTER_DAT_SHA256 = $table.sha256
    $env:SB_COOP_UNIT_PROBE = '1'
    $env:SB_COOP_ROSTER = if ($Control) { '0' } else { '1' }
    $env:SB_COOP_ROSTER_ORDERS = if ($Manual -or $Control) { '0' } else { '1' }
    $out = & $exe playtest $zip --launcher $Launcher --install $Install --mission C01 --difficulty regular --solo --seconds $Seconds --client $clientFile --trust-sha256 $TrustSha256.ToLowerInvariant()
    $status = $LASTEXITCODE
    $out | Set-Content -LiteralPath "$work\result.json" -Encoding utf8
    Write-Host "Saved $work\result.json"
    $result = $out | ConvertFrom-Json
    if ($status -or !$result.ok -or !$result.players[0].snapshotConfirmed) {
        throw 'The private playtest did not finish cleanly.'
    }
    $engine = $result.players[0].script.engine
    $proof = $engine.nativeRoster
    if ($Control) {
        if ($proof -or !$engine.unitTableCopy.verified) { throw 'Unexpected control result.' }
    } elseif (!$proof -or $proof.frame -lt 240) {
        throw 'All native IDs must survive through frame 240. Check the client, kit and time limit.'
    } else {
        if ($proof.ids.Count -ne $table.roster.Count + 1 -or !$proof.templates) {
            throw 'Live roster length or client version mismatch.'
        }
        foreach ($row in $table.roster) {
            $i = $row.id - 260
            if ($proof.ids[$i] -ne $row.id -or $proof.templates[$i] -ne $row.from -or
                $proof.hp[$i] -ne $row.hp -or $proof.armor[$i] -ne $row.armor -or
                $proof.sight[$i] -ne $row.sight) { throw "Live unit $($row.id) differs from the recipe." }
        }
        if (!$Manual -and (!$proof.moved -or $proof.depotHp256 -ge $proof.initialDepotHp256)) {
            throw 'Did not observe all moves and target damage.'
        }
    }
    $engine | ConvertTo-Json -Depth 5
} finally {
    $env:SB_COOP_UNIT_PROBE = $probe
    $env:SB_COOP_ROSTER = $roster
    $env:SB_COOP_ROSTER_ORDERS = $orders
    $env:SB_COOP_ROSTER_DAT_SHA256 = $previousPin
}

# Start two independent loopback room clients and an offscreen copy of the
# actual window. No game session, external service or player profile.
[CmdletBinding()]
param([string]$Install, [switch]$Release)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$local = Join-Path $root 'local'
$options = @()
if ($Release) {
    $build = Get-Content -Raw -LiteralPath "$local\release-package.json" -Encoding UTF8 | ConvertFrom-Json
    if (!$build.kit -or (Get-FileHash -LiteralPath $build.kitArchive).Hash -ne $build.kitSha256) {
        throw 'Prepare a matching map kit with prepare-downloads.ps1 -KitDirectory first.'
    }
    $node = Join-Path $build.host 'bin\node.exe'
    $app = $build.guest
    $options += '--release'
} else {
    $build = Get-Content -Raw -LiteralPath "$local\custom.json" -Encoding UTF8 | ConvertFrom-Json
    if (!$build.app) { throw 'Build the full custom preview first.' }
    $node = Join-Path $build.app 'bin\node.exe'
    $app = Join-Path (Split-Path -Parent $build.app) 'verify-Coop-Player-Preview'
}
if ((Split-Path -Parent (Split-Path -Parent $app)) -ne $local) {throw 'Expected an independent test extraction'}
$log = @(& $node --no-warnings "$root\custom\test.mjs" @options)
$log | Where-Object { !$_.StartsWith('TEST_ZIP=') }
if ($LASTEXITCODE) {throw 'Agent kit or room exercises failed'}
$zip = ($log | Where-Object { $_.StartsWith('TEST_ZIP=') }).Substring(9)
$check = Join-Path $app ('window-check-' + [guid]::NewGuid().ToString('N') + '.exe')
try {
    & "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /optimize+ /warnaserror+ /platform:x64 /codepage:65001 /reference:System.Drawing.dll,System.Windows.Forms.dll "/out:$check" "$root\custom\WindowCheck.cs"
    if ($LASTEXITCODE) {throw 'Window exercise did not compile'}
    $arguments = @($zip)
    if ($Install) { $arguments += $Install }
    & $check @arguments
    if ($LASTEXITCODE) {throw 'Window exercise failed'}
} finally {
    if (Test-Path -LiteralPath $check) { Remove-Item -LiteralPath $check }
}

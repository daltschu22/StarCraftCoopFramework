param([ValidateSet("lab","release","preview")][string]$Mode = 'lab', [switch]$Report, [switch]$Live,
      [switch]$Briefing, [switch]$Installed,
      [string]$Pack = "$PSScriptRoot\..\local\CoopCampaign_v1.2.3.35.zip",
      [string]$Install = "C:\Program Files (x86)\StarCraft")
$ErrorActionPreference='Stop'
if (($Briefing -and ($Live -or $Report)) -or ($Report -and $Live)) { throw 'Choose one window audit.' }
if ($Live) {
    # A player may already be hosting a room before StarCraft starts.
    # Let them keep the game slot until they close their own launcher.
    $players = @(Get-Process -Name 'Campaign Co-op' -ErrorAction SilentlyContinue)
    if ($players.Count) {
        Write-Output 'Waiting for the open player launcher to close before starting a test game.'
        Wait-Process -InputObject $players -ErrorAction SilentlyContinue
    }
}
$local = (Resolve-Path -LiteralPath "$PSScriptRoot\..\local").Path
$Pack = (Resolve-Path -LiteralPath $Pack).Path
$prefix = "build-$Mode-"
if ($Mode -eq 'preview') {
    $build = Get-Content -Raw -Encoding UTF8 -LiteralPath "$local\custom.json" | ConvertFrom-Json
    if (!$build.app) { throw 'Build a full player preview first.' }
    $prefix = 'custom-'
    $pkg = @{host = $build.app; guest = Join-Path (Split-Path -Parent $build.app) 'verify-Coop-Player-Preview'}
} else {
    $pkg = Get-Content -Raw -Encoding UTF8 -LiteralPath "$local\$Mode-package.json" | ConvertFrom-Json
}
$copies = @($pkg.host, $pkg.guest)
if ($Installed) {
    if ($Mode -ne 'release' -or !$pkg.installed -or (Get-FileHash -LiteralPath $pkg.portable).Hash -ne $pkg.portableSha256) {
        throw 'Verify the single-file player build first.'
    }
    $copies[1] = $pkg.installed
}
if ($Live -and ($Report -or (Get-Process -Name StarCraft -ErrorAction SilentlyContinue))) {
    throw 'Close StarCraft and run the live window audit separately.'
}
$harnesses = @()
try {
  foreach ($entry in $copies) {
    $dir = (Resolve-Path -LiteralPath $entry).Path
    $parent = Split-Path -Parent $dir
    if ($Installed -and $entry -eq $pkg.installed) {
        $parent = Split-Path -Parent $pkg.host
        $expected = Join-Path $parent ("First launch " + [char]0xE9 + "\Builds\" + $pkg.version.Substring(0,16) + '-2')
        if ($dir -ne $expected) { throw 'Unexpected single-file extraction' }
    }
    if (!$dir.StartsWith("$local\$prefix") -or (Split-Path -Parent $parent) -ne $local) {
        throw 'Expected an isolated test extraction'
    }
    $test = Join-Path $dir ("ui-audit-" + [guid]::NewGuid().ToString("N") + ".exe")
    & "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /codepage:65001 /platform:x64 /optimize+ /warnaserror+ /reference:System.Windows.Forms.dll,System.Drawing.dll "/out:$test" "$PSScriptRoot\WindowAudit.cs" "$PSScriptRoot\LiveWindow.cs"
    if ($LASTEXITCODE) {throw 'The window audit did not build'}
    $harnesses += $test
    if ($Live -or $Report -or $Briefing) {continue}
    & $test $Pack $Install
    if ($LASTEXITCODE) {throw 'Window integration check failed'}
  }
  if ($Live -or $Report -or $Briefing) {
    $audit = if ($Report) { 'audit-report.mjs' } else { 'audit-windows.mjs' }
    $options = @()
    if ($Briefing) { $options += '--briefing' }
    & "$($pkg.host)\bin\node.exe" --no-warnings "$PSScriptRoot\$audit" @harnesses $Pack $Install @options
    if ($LASTEXITCODE) {throw 'Paired window integration check failed'}
  }
} finally {
    foreach ($test in $harnesses) {Remove-Item -LiteralPath $test}
}

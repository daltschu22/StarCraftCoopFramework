param([ValidateSet("lab","release")][string]$Mode = 'lab', [switch]$Report,
      [string]$Pack = "$HOME\Downloads\CoopCampaign_v1.2.3.35.zip",
      [string]$Install = "C:\Program Files (x86)\StarCraft")
$ErrorActionPreference='Stop'
$local = (Resolve-Path -LiteralPath "$PSScriptRoot\..\local").Path
$pkg = Get-Content -Raw -LiteralPath "$local\$Mode-package.json" | ConvertFrom-Json
foreach ($entry in $pkg.host, $pkg.guest) {
    $dir = (Resolve-Path -LiteralPath $entry).Path
    if (!$dir.StartsWith("$local\build-$Mode-") -or (Split-Path -Parent (Split-Path -Parent $dir)) -ne $local) {
        throw 'Expected an isolated test extraction'
    }
    $test = Join-Path $dir ("ui-audit-" + [guid]::NewGuid().ToString("N") + ".exe")
    & "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /codepage:65001 /platform:x64 /optimize+ /warnaserror+ /reference:System.Windows.Forms.dll,System.Drawing.dll "/out:$test" "$PSScriptRoot\WindowAudit.cs"
    if ($LASTEXITCODE) {throw 'The window audit did not build'}
    try {
        if ($Report) {
            $role = [int]($entry -eq $pkg.guest)
            & "$dir\bin\node.exe" --no-warnings "$PSScriptRoot\audit-report.mjs" $dir $test $Pack $Install $role
        } else {
            & $test $Pack $Install
        }
        if ($LASTEXITCODE) {throw 'Window integration check failed'}
    } finally {
        Remove-Item -LiteralPath $test
    }
}

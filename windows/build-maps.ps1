param([switch]$Audit, [string]$Pack = "$HOME\Downloads\CoopCampaign_v1.2.3.35.zip")
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = (New-Item -ItemType Directory -Path "$root\local\runtime\bin" -Force).FullName
$storm = "$root\local\stormlib940\x64\StormLib.dll"
if (!(Test-Path -LiteralPath $storm)) { & "$PSScriptRoot\get-stormlib.ps1" }
if ((Get-FileHash -LiteralPath $storm).Hash -ne '93321f6f030be5d7d79eb4cbf433d6ef7e83ce20d47d8963717f207d54afbe16') {
    throw 'StormLib digest differs.'
}
Copy-Item -LiteralPath $storm -Destination $bin
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$bin\coop-map.exe" "$root\runtime\MapTool.cs"
if ($LASTEXITCODE) { throw 'Map helper failed to build.' }
if ($Audit) {
    $target = Join-Path "$root\local" ('brief-audit-' + [guid]::NewGuid().ToString('N'))
    $rows = & "$bin\coop-map.exe" "$root\route\maps.tsv" $Pack --audit $target
    if ($LASTEXITCODE) { throw 'Map helper audit failed.' }
    $table = $rows | ConvertFrom-Csv -Delimiter ([char]9)
    if ($table.Count -ne 78 -or ($table | Where-Object { [int]$_.objectives -ne 1 -or [int]$_.text_cues -lt 1 -or [int]$_.local_voices -lt 1 })) {
        throw 'Missing mission objectives, text or voice.'
    }
    [IO.File]::WriteAllText("$root\evidence\briefings.tsv", ($rows -join [char]10) + [char]10, [Text.Encoding]::ASCII)
    $table | Measure-Object -Property text_cues,local_voices -Sum | Select-Object Property,Count,Sum
}

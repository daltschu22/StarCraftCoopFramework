param([switch]$Audit, [string]$Pack = "$PSScriptRoot\..\local\CoopCampaign_v1.2.3.35.zip")
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$bin = (New-Item -ItemType Directory -Path "$root\local\runtime\bin" -Force).FullName
$storm = "$root\local\stormlib940\x64\StormLib.dll"
if (!(Test-Path -LiteralPath $storm)) { & "$PSScriptRoot\get-stormlib.ps1" }
if ((Get-FileHash -LiteralPath $storm).Hash -ne '93321f6f030be5d7d79eb4cbf433d6ef7e83ce20d47d8963717f207d54afbe16') {
    throw 'StormLib digest differs.'
}
Copy-Item -LiteralPath $storm -Destination $bin
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$bin\coop-map.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs"
if ($LASTEXITCODE) { throw 'Map helper failed to build.' }
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /platform:x64 /main:ReadScenario /reference:System.IO.Compression.dll,System.Web.Extensions.dll "/out:$bin\coop-inspect.exe" "$root\runtime\MapTool.cs" "$root\runtime\Difficulty.cs" "$root\custom\ReadScenario.cs"
if ($LASTEXITCODE) { throw 'Custom map inspector failed to build.' }
if ($Audit) {
    $target = Join-Path "$root\local" ('brief-audit-' + [guid]::NewGuid().ToString('N'))
    $rows = & "$bin\coop-map.exe" "$root\route\maps.tsv" $Pack --audit $target
    if ($LASTEXITCODE) { throw 'Map helper audit failed.' }
    $table = $rows | ConvertFrom-Csv -Delimiter ([char]9)
    if ($table.Count -ne 78 -or ($table | Where-Object { [int]$_.objectives -ne 1 -or
        [int]$_.cues -ne [int]$_.text_cues -or [int]$_.cues -ne 1 + [int]$_.local_voices -or [int]$_.voice_ms -lt 1 }) -or
        ($table | Measure-Object -Property local_voices -Sum).Sum -ne 481 -or
        ($table | Measure-Object -Property voice_ms -Sum).Sum -ne 6139658) {
        throw 'Missing mission objectives, text or voice.'
    }
    [IO.File]::WriteAllText("$root\evidence\briefings.tsv", ($rows -join [char]10) + [char]10, [Text.Encoding]::ASCII)
    $table | Measure-Object -Property text_cues,local_voices,voice_ms -Sum | Select-Object Property,Count,Sum
}

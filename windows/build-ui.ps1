$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$target = (New-Item -ItemType Directory -Force -Path "$root\local\runtime").FullName
$files = @("$root\runtime\Window.cs", "$root\runtime\Home.cs", "$root\runtime\Start.cs", "$root\runtime\LocalFiles.cs",
    "$root\runtime\Match.cs", "$root\runtime\Report.cs", "$root\runtime\Updates.cs", "$root\runtime\Library.cs", "$root\runtime\Lobby.cs")
$versionFile = Join-Path $target 'ReleaseVersion.cs'
if (Test-Path -LiteralPath $versionFile) { Remove-Item -LiteralPath $versionFile -Force }
$tag = if ($env:COOP_RELEASE_TAG) { $env:COOP_RELEASE_TAG.Trim() } else { '' }
if ($tag) {
    if ($tag -cnotmatch '^v([0-9]+\.[0-9]+\.[0-9]+)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$') {
        throw "Invalid COOP_RELEASE_TAG $tag"
    }
    $numeric = "$($Matches[1]).0"
    $meta = "using System.Reflection;`n[assembly: AssemblyVersion(`"$numeric`")]`n[assembly: AssemblyFileVersion(`"$numeric`")]`n[assembly: AssemblyInformationalVersion(`"$tag`")]`n"
    [IO.File]::WriteAllText($versionFile, $meta, [Text.UTF8Encoding]::new($false))
    $files += $versionFile
}
& "$PSScriptRoot\icon.ps1" -Output "$target\campaign.ico"
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /platform:x64 /optimize+ /warnaserror+ /reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll "/win32icon:$target\campaign.ico" "/out:$target\Campaign Co-op.exe" @files
if ($LASTEXITCODE) { throw 'Could not build the Windows launcher.' }

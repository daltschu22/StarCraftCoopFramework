$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$target = (New-Item -ItemType Directory -Force -Path "$root\local\runtime").FullName
$files = @("$root\runtime\Window.cs", "$root\runtime\Home.cs", "$root\runtime\Start.cs", "$root\runtime\LocalFiles.cs",
    "$root\runtime\Match.cs", "$root\runtime\Report.cs")
& "$PSScriptRoot\icon.ps1" -Output "$target\campaign.ico"
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /platform:x64 /optimize+ /warnaserror+ /reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll "/win32icon:$target\campaign.ico" "/out:$target\Campaign Co-op.exe" @files
if ($LASTEXITCODE) { throw 'Could not build the Windows launcher.' }

$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
. "$PSScriptRoot\download.ps1"
$local = (New-Item -ItemType Directory -Path "$root\local" -Force).FullName
$zip = Get-CoopDownload $local 'https://github.com/ladislav-zezula/StormLib/releases/download/v9.40/stormlib_dll.zip' 'stormlib940.zip' 'b2c9635e7b63edee1bd7c82e7dc180d739f3accb2b8994804c7774e464ce89ae'
Expand-Archive -LiteralPath $zip -DestinationPath "$root\local\stormlib940" -Force

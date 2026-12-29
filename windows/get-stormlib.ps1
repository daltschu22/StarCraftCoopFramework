$ErrorActionPreference='Stop'
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Path "$root\local" -Force | Out-Null
$zip=Join-Path $root 'local\stormlib940.zip'
if (-not (Test-Path $zip)) { Invoke-WebRequest -UseBasicParsing -Uri https://github.com/ladislav-zezula/StormLib/releases/download/v9.40/stormlib_dll.zip -OutFile $zip }
if((Get-FileHash $zip -Algorithm SHA256).Hash -ne 'b2c9635e7b63edee1bd7c82e7dc180d739f3accb2b8994804c7774e464ce89ae'){ throw 'StormLib archive digest differs.' }
Expand-Archive -LiteralPath $zip -DestinationPath "$root\local\stormlib940" -Force

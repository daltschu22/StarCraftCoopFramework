# Fetch only the pinned build tools, portable Node and attribution sources.
param([switch]$MapKitOnly, [switch]$WithCargoAbout)
$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
$local = (New-Item -ItemType Directory -Path "$workspace\local" -Force).FullName
function Get-CoopDownload([string]$Url, [string]$Name, [string]$Digest) {
    $path = Join-Path $local $Name
    if (!(Test-Path -LiteralPath $path)) { Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $path }
    if ((Get-FileHash -LiteralPath $path).Hash -ne $Digest) { throw "Unexpected download for $Name" }
    return $path
}

$nodeZip = Get-CoopDownload 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip' 'node-v24.24.0-win-x64.zip' '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
tar.exe -xf $nodeZip -C $local node-v24.24.0-win-x64/node.exe node-v24.24.0-win-x64/LICENSE
if ($LASTEXITCODE -or (Get-AuthenticodeSignature -LiteralPath "$local\node-v24.24.0-win-x64\node.exe").Status -ne 'Valid') {
    throw 'Portable Node verification failed'
}
if (!$MapKitOnly -or $WithCargoAbout) {
    $about = (New-Item -ItemType Directory -Path "$local\about" -Force).FullName
    $tool = 'cargo-about-0.9.3-x86_64-pc-windows-msvc'
    $source = Get-CoopDownload "https://github.com/EmbarkStudios/cargo-about/releases/download/0.9.3/$tool.tar.gz" "about\$tool.tar.gz" '9e2942533ef1c592c4a70bdb384cae1550a3f5fc9ae40379b6662e3d2f16fe02'
    tar.exe -xzf $source -C $about
    if ($LASTEXITCODE) { throw 'Could not extract cargo-about' }
}

$storm = Get-CoopDownload 'https://codeload.github.com/ladislav-zezula/StormLib/zip/refs/tags/v9.40' 'StormLib-v9.40.zip' 'd8422b3dcb4a73b90764d3f3e810e99407d21b9445935b11635c52a87bdc8608'
$bzip = Get-CoopDownload 'https://sourceware.org/pub/bzip2/bzip2-1.0.5.tar.gz' 'bzip2-1.0.5.tar.gz' 'f7bf5368309d76e5daf3a89d4d1bea688dac7780742e7a0ae1af19be9316fe22'
$stormTerms = tar.exe -xOf $storm StormLib-9.40/LICENSE
if ($LASTEXITCODE) { throw 'Missing StormLib license' }
$bzipTerms = tar.exe -xOf $bzip bzip2-1.0.5/LICENSE
if ($LASTEXITCODE) { throw 'Missing bzip2 license' }
$zlibSource = tar.exe -xOf $storm StormLib-9.40/src/zlib/zlib.h
if ($LASTEXITCODE) { throw 'Missing zlib license' }
$zlibTerms = (($zlibSource -join [char]10) -split '\*/',2)[0] + '*/'
$lines = @('StormLib 9.40', 'https://github.com/ladislav-zezula/StormLib/tree/v9.40', '') +
         $stormTerms + @('', 'bzip2 1.0.5', '') + $bzipTerms +
         @('', $zlibTerms, '', 'LZMA SDK by Igor Pavlov', 'lookup3 by Bob Jenkins',
           'LibTomCrypt and LibTomMath by Tom St Denis and contributors')
[IO.File]::WriteAllText("$local\STORMLIB-NOTICES.txt", ($lines -join [char]10), [Text.Encoding]::UTF8)
if ($MapKitOnly) {
    # The same package as ShieldBattery a8fc361's pnpm lockfile. No game checkout required.
    $reader = Get-CoopDownload 'https://registry.npmjs.org/@shieldbattery/broodmap/-/broodmap-0.3.0.tgz' 'broodmap-0.3.0.tgz' 'a76ac6128b8a08308c97a33e524d07228c1c9b57ace0f4228acb74796b3d867e'
    $target = (New-Item -ItemType Directory -Path "$local\broodmap-0.3.0" -Force).FullName
    tar.exe -xzf $reader -C $target
    if ($LASTEXITCODE) { throw 'Could not extract the map reader' }
    & "$PSScriptRoot\get-stormlib.ps1"
    return
}
& "$local\node-v24.24.0-win-x64\node.exe" "$PSScriptRoot\dependencies.mjs"
if ($LASTEXITCODE) { throw 'Could not verify the pinned Node dependencies' }

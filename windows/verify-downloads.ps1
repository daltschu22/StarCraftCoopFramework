# A clean release runner must produce one matched set. Don't upload working
# directories, source maps, old releases or partial output after a failed build.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
function Test-CoopPlayerBinaries([string]$Archive) {
    # Inspect the actual ZIP against the checkout, independent of the
    # download's own checksums. Never load a module from the archive.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $policy = (Get-Content -LiteralPath "$PSScriptRoot\player-binaries.json" -Raw | ConvertFrom-Json).PSObject.Properties
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        $files = @($zip.Entries | Where-Object { $_.FullName -match '\.(exe|dll|node|wasm)$' })
        if ($files.Count -ne @($policy).Count -or (Compare-Object $policy.Name $files.FullName -CaseSensitive)) {
            throw 'The player ZIP contains a missing, duplicate or unexpected binary.'
        }
        foreach ($entry in $files) {
            $pin = $policy[$entry.FullName].Value
            if ($pin -ceq 'build') { continue }
            $stream = $entry.Open()
            try { $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash.ToLowerInvariant() }
            finally { $stream.Dispose() }
            if ($pin -cne $hash) { throw "Different pinned dependency $($entry.FullName)." }
        }
    } finally { $zip.Dispose() }
}

$all = @(Get-ChildItem -LiteralPath $Directory -Force)
$publicChecksums = @($all | Where-Object Name -CMatch '^Checksums(?:-v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?)?\.txt$')
if ($publicChecksums.Count -eq 1) {
    $checksumName = $publicChecksums[0].Name
    $suffix = $checksumName.Substring('Checksums'.Length, $checksumName.Length - 'Checksums.txt'.Length)
    $names = @("StarCraftCoopLauncher$suffix.exe", "StarCraftCoopLauncher$suffix.zip", "StarCraftCoopMapKit$suffix.zip")
    if ($all.Count -ne 4 -or (Compare-Object ($names + $checksumName) $all.Name -CaseSensitive) -or
        ($all | Where-Object { $_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) })) {
        throw "Expected the three public downloads and $checksumName."
    }
    $lines = @(Get-Content -LiteralPath (Join-Path $Directory $checksumName) -Encoding ASCII)
    if ($lines.Count -eq 4 -and $lines[3] -cmatch '^# sigstore [A-Za-z0-9+/]+={0,2}$') { $lines = $lines[0..2] }
    if ($lines.Count -ne 3) { throw 'Expected three SHA-256 checksums.' }
    for ($i = 0; $i -lt $names.Count; $i++) {
        $name = $names[$i]
        $hash = (Get-FileHash -LiteralPath (Join-Path $Directory $name) -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($lines[$i] -cne "$hash  $name") { throw "Different checksum for $name." }
    }
    Test-CoopPlayerBinaries (Join-Path $Directory "StarCraftCoopLauncher$suffix.zip")
    $lines
    return
}
$lists = @($all | Where-Object Name -CMatch '^Campaign-Coop-[0-9]+-[a-f0-9]{10}-SHA256\.txt$')
if ($lists.Count -ne 1 -or $all.Count -ne 3 -or
    ($all | Where-Object { $_.PSIsContainer -or ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) })) {
    throw 'Expected just one EXE, ZIP and checksum list in the release folder.'
}
$base = $lists[0].Name -creplace '-SHA256\.txt$', ''
$exe = @($all | Where-Object Name -CMatch "^$base-[a-f0-9]{8}\.exe$")
$zip = @($all | Where-Object Name -CEQ "$base.zip")
if ($exe.Count -ne 1 -or $zip.Count -ne 1) { throw 'Mismatched release filenames.' }
$expected = foreach ($item in $exe[0], $zip[0]) {
    $digest = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$digest  $($item.Name)"
}
$actual = @(Get-Content -LiteralPath $lists[0].FullName -Encoding ASCII)
if ($actual.Count -ne 2 -or $actual[0] -cne $expected[0] -or $actual[1] -cne $expected[1]) {
    throw 'The launcher and ZIP must match their published checksums.'
}
Test-CoopPlayerBinaries $zip.FullName
$expected

# Build the Lua client or author tool in the current trusted source tree.
# Use stable diagnostic roots instead of embedding the builder's home path.
[CmdletBinding(DefaultParameterSetName='Author')]
param([switch]$Engine,
      [Parameter(ParameterSetName='Client',Mandatory)][string]$ClientTarget,
      [Parameter(ParameterSetName='Author')][string]$Tools)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..").Path
$registry = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $HOME '.cargo' }
$registry = [IO.Path]::GetFullPath($registry)
$previous = $env:CARGO_ENCODED_RUSTFLAGS
$separator = [char]31
$flags = @()
if ($previous) {
    $flags += $previous.Split($separator)
} elseif ($env:RUSTFLAGS) {
    $flags += $env:RUSTFLAGS.Split(' ', [StringSplitOptions]::RemoveEmptyEntries)
} elseif ($env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS) {
    $flags += $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS.Split(' ', [StringSplitOptions]::RemoveEmptyEntries)
}
# The last matching prefix wins. Cargo's home can be inside the repository.
$flags += "--remap-path-prefix=$root=/framework", "--remap-path-prefix=$registry=/cargo"
$build = if ($ClientTarget) { @('--lib', '--target-dir', $ClientTarget) }
         else { @('--bin', 'scmod-script', '--example', 'portrait') }
if ($Engine) {
    $feature = if ($ClientTarget) { 'scmod-script/engine' } else { 'engine' }
    $build += '--features', $feature
}
try {
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join $separator
    # On a fresh runner, fetch the locked dependency graph for the offline
    # notice generator, including crates that are conditional on the target.
    if ($env:GITHUB_ACTIONS -eq 'true') {
        & cargo.exe fetch --locked
        if ($LASTEXITCODE) { throw 'Could not prepare the locked dependency notices.' }
    }
    & cargo.exe build --locked --release --target x86_64-pc-windows-msvc @build
    if ($LASTEXITCODE) { throw 'Failed to build scripting binaries.' }
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $previous
}

if ($Tools) {
    $about = "$root\local\about\cargo-about-0.9.3-x86_64-pc-windows-msvc\cargo-about.exe"
    if (!(Test-Path -LiteralPath $about)) { throw 'Run windows\get-runtime.ps1 for the pinned cargo-about build.' }
    $null = New-Item -ItemType Directory -Path $Tools
    & $about generate --locked --offline --fail -o "$Tools\SCRIPT-NOTICES.txt" about.hbs
    if ($LASTEXITCODE) { throw 'Missing script tool notices.' }
    $bin = "$root\custom\scripting\target\x86_64-pc-windows-msvc\release"
    Copy-Item -LiteralPath "$bin\scmod-script.exe" -Destination $Tools
    & "$bin\examples\portrait.exe" "$Tools\operator.png"
    if ($LASTEXITCODE) { throw 'Cannot prepare the HUD example.' }
}

# Build the Lua client or author tool in the current trusted source tree.
# Use stable diagnostic roots instead of embedding the builder's home path.
param([string]$ClientTarget)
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
try {
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join $separator
    & cargo.exe build --locked --release --target x86_64-pc-windows-msvc @build
    if ($LASTEXITCODE) { throw 'Failed to build scripting binaries.' }
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $previous
}

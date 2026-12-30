param([switch]$Offline, [ValidateSet('all','route','relay','native')][string]$Component = 'all')
$ErrorActionPreference='Stop'
. "$PSScriptRoot\env.ps1"
$env:CARGO_NET_OFFLINE = if ($Offline) { 'true' } else { 'false' }
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
if (!$env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '2' }
# Include the C runtime so the other player needs no Visual Studio installation.
$original = $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS
try {
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = '-C target-feature=+crt-static'
    foreach ($crate in 'route','relay','native') {
        if ($Component -ne 'all' -and $Component -ne $crate) { continue }
        cargo build --locked --release --target x86_64-pc-windows-msvc --manifest-path "$coopRoot\$crate\Cargo.toml"
        if ($LASTEXITCODE) { throw "Could not build $crate" }
    }
} finally {
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = $original
}

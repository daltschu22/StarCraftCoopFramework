# Dot-source to use the optional private toolchain in this PowerShell process.
$coopRoot = Split-Path -Parent $PSScriptRoot
$coopTools = Join-Path $coopRoot 'local'
# Apply these in order for every client. Only -ViewAudit adds camera logging.
$coopPatches = @("$PSScriptRoot\patches\coop-locators.patch", "$PSScriptRoot\patches\coop-session.patch",
    "$PSScriptRoot\patches\coop-large-maps.patch")
$vc = Join-Path $coopTools 'vs\VC\Tools\MSVC\14.44.35207'
$sdk = Join-Path $coopTools 'vs\sdk'
$kits = '10.0.26100.0'
$rust = Join-Path $coopTools 'rustup\toolchains\stable-x86_64-pc-windows-msvc\bin'
if (Test-Path -LiteralPath "$rust\cargo.exe") {
    $env:CARGO_HOME = Join-Path $coopTools 'cargo'
    $env:RUSTUP_HOME = Join-Path $coopTools 'rustup'
    $env:Path = "$rust;$env:CARGO_HOME\bin;$env:Path"
}
if (Test-Path -LiteralPath "$vc\bin\Hostx64\x64\cl.exe") {
    $env:Path = "$vc\bin\Hostx64\x64;$sdk\bin\$kits\x64;$env:Path"
    $env:INCLUDE = "$vc\include;$sdk\Include\$kits\ucrt;$sdk\Include\$kits\shared;$sdk\Include\$kits\um;$sdk\Include\$kits\winrt"
    $env:LIB = "$vc\lib\x64;$sdk\lib\um\x64;$sdk\lib\ucrt\x64"
    $env:CC_i686_pc_windows_msvc = "$vc\bin\Hostx64\x86\cl.exe"
    $env:CXX_i686_pc_windows_msvc = $env:CC_i686_pc_windows_msvc
    $env:AR_i686_pc_windows_msvc = "$vc\bin\Hostx64\x86\lib.exe"
    $env:CARGO_TARGET_I686_PC_WINDOWS_MSVC_LINKER = "$vc\bin\Hostx64\x86\link.exe"
    $env:CARGO_TARGET_I686_PC_WINDOWS_MSVC_RUSTFLAGS = "-Lnative=$vc\lib\x86 -Lnative=$sdk\lib\um\x86 -Lnative=$sdk\lib\ucrt\x86"
}

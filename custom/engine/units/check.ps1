# Standalone Rust checks. Optionally inspect the on-disk PE without running it.
param([string]$Install)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$work = Join-Path $root ('local\unit-tables-' + [guid]::NewGuid().ToString('N'))
if ($Install) {
    $app = Join-Path $Install 'x86_64\StarCraft.exe'
    $identity = Get-Content -Raw -LiteralPath "$root\evidence\identity.json" | ConvertFrom-Json
    if ((Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash -ne $identity.x86_64.pe_sha) {
        throw 'Expected the exact x64 build from evidence/identity.json.'
    }
}
New-Item -ItemType Directory -Path "$work\src" | Out-Null
& rustc --edition 2024 -Dwarnings --test "$PSScriptRoot\native\check.rs" -o "$work\tables.exe"
if ($LASTEXITCODE) { throw 'Could not compile the standalone table tests.' }
& "$work\tables.exe"
if ($LASTEXITCODE) { throw 'Unit table tests failed.' }
if (!$Install) { return }

# Reuse the offline probe lockfile, including its exact samase_scarf revision.
Copy-Item -LiteralPath "$root\investigation\probe\Cargo.toml","$root\investigation\probe\Cargo.lock" -Destination $work
Copy-Item -LiteralPath "$PSScriptRoot\probe.rs" -Destination "$work\src\main.rs"
Copy-Item -LiteralPath "$PSScriptRoot\coverage.rs" -Destination "$work\src"
$previous = $env:CARGO_PROFILE_DEV_DEBUG_ASSERTIONS
try {
    # Enable the upstream diagnostic count, which is compiled out in release.
    $env:CARGO_PROFILE_DEV_DEBUG_ASSERTIONS = 'true'
    & cargo run --locked --offline -j 2 --manifest-path "$work\Cargo.toml" --target-dir "$work\target" -- $app
    if ($LASTEXITCODE) { throw 'Could not run the read-only unit coverage probe.' }
} finally {
    $env:CARGO_PROFILE_DEV_DEBUG_ASSERTIONS = $previous
}

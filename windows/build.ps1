param([switch]$Offline, [switch]$FullChecks)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$sb = (Resolve-Path "$coopRoot\..\ShieldBattery-coop-dev").Path
if ((git -C $sb rev-parse HEAD) -ne 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6') {
    throw 'Unexpected ShieldBattery revision. See HANDOFF.md.'
}
foreach ($patch in 'coop-locators.patch', 'coop-session.patch') {
    git -C $sb apply -R --check (Join-Path $coopRoot $patch)
    if ($LASTEXITCODE) { throw "Apply the current $patch in the pinned checkout first." }
}

$env:CARGO_NET_OFFLINE = if ($Offline) { 'true' } else { 'false' }
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
if (-not $env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '3' }
$env:CARGO_PROFILE_DEV_DEBUG = '0'
cargo fetch --locked --manifest-path "$sb\game\Cargo.toml" --target x86_64-pc-windows-msvc --target i686-pc-windows-msvc
if ($LASTEXITCODE) { throw 'Failed to fetch the pinned game dependencies.' }
$dist = New-Item -ItemType Directory -Path "$sb\game\dist" -Force
Copy-Item -LiteralPath "$sb\LICENSE" -Destination "$dist\ShieldBattery-LICENSE.txt"
if (Test-Path -LiteralPath "$sdk\Redist\D3D\x86\d3dcompiler_47.dll") {
    Copy-Item -LiteralPath "$sdk\Redist\D3D\x86\d3dcompiler_47.dll" -Destination $dist.FullName
}
if ($FullChecks) {
    node "$sb\game\gates.mjs" --build
} else {
    node "$sb\game\gates.mjs" --only fmt,build,build-x86
}
if ($LASTEXITCODE) { throw 'ShieldBattery build checks failed. See the reported gate logs.' }
cargo build --offline --locked --manifest-path "$coopRoot\route\Cargo.toml"
if ($LASTEXITCODE) { throw 'Failed to build the co-op planner.' }

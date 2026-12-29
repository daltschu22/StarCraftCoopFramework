param([string]$ShieldBattery = "$PSScriptRoot\..\..\ShieldBattery-coop-dev",
      [switch]$Offline, [switch]$SkipGates,
      [ValidateSet('all','fmt','clippy','clippy-release','test','build','build-x86',
                   'clippy-release-x86','helpers','release-x86','release-x64')]
      [string]$Step = 'all')
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$sb = (Resolve-Path -LiteralPath $ShieldBattery).Path
if ((git -C $sb rev-parse HEAD) -ne 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6') {
    throw 'Unexpected ShieldBattery revision.'
}
foreach ($patch in 'coop-locators.patch', 'coop-session.patch') {
    git -C $sb apply -R --check (Join-Path $coopRoot $patch)
    if ($LASTEXITCODE) { throw "Apply the current $patch in the pinned checkout first." }
}
$env:CARGO_NET_OFFLINE = if ($Offline) { 'true' } else { 'false' }
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
if (!$env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '2' }
$env:CARGO_PROFILE_DEV_DEBUG = '0'
$env:CARGO_PROFILE_TEST_DEBUG = '0'
$env:Path = "$coopTools\about\cargo-about-0.9.3-x86_64-pc-windows-msvc;$env:Path"
cargo about --version
if ($LASTEXITCODE) { throw 'Run windows/get-runtime.ps1 before building for distribution.' }

$dist = New-Item -ItemType Directory -Path "$sb\game\dist" -Force
Copy-Item -LiteralPath "$sb\LICENSE" -Destination "$dist\ShieldBattery-LICENSE.txt"
if (Test-Path -LiteralPath "$sdk\Redist\D3D\x86\d3dcompiler_47.dll") {
    Copy-Item -LiteralPath "$sdk\Redist\D3D\x86\d3dcompiler_47.dll" -Destination $dist.FullName
}
if ($SkipGates -and $Step -ne 'all') { throw 'Select a release step or -SkipGates, not both.' }
if ($Step -notin 'all','helpers','release-x86','release-x64') {
    node "$sb\game\gates.mjs" --only $Step
    if ($LASTEXITCODE) { throw "ShieldBattery gate failed ($Step)." }
    return
}
if ($Step -eq 'all' -and !$SkipGates) {
    node "$sb\game\gates.mjs" --build
    if ($LASTEXITCODE) { throw 'ShieldBattery quality gates failed.' }
}

if ($Step -in 'all','helpers') {
    & "$PSScriptRoot\build-helpers.ps1" -Offline:$Offline
    Push-Location -LiteralPath "$coopRoot\relay"
    try {
        cargo about generate --locked --fail -o "$coopTools\RELAY-NOTICES.txt" about.hbs
        if ($LASTEXITCODE) { throw 'Missing relay license notices' }
    } finally { Pop-Location }
}
foreach ($arch in 'x86_64','x86') {
    $requested = if ($arch -eq 'x86') { 'release-x86' } else { 'release-x64' }
    if ($Step -ne 'all' -and $Step -ne $requested) { continue }
    & "$sb\game\build.bat" $arch release
    if ($LASTEXITCODE) { throw "ShieldBattery $arch release build failed." }
    $target = if ($arch -eq 'x86') { 'i686' } else { 'x86_64' }
    $name = if ($arch -eq 'x86') { 'shieldbattery.dll' } else { 'shieldbattery_64.dll' }
    if ((Get-FileHash -LiteralPath "$sb\game\target\$target-pc-windows-msvc\release\shieldbattery.dll").Hash -ne
        (Get-FileHash -LiteralPath "$dist\$name").Hash) { throw "Stale $name" }
    if ((Get-Item -LiteralPath "$dist\THIRD_PARTY_NOTICES.txt").Length -lt 1024) { throw 'Incomplete notices' }
}

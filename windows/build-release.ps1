param([string]$ShieldBattery = "$PSScriptRoot\..\..\ShieldBattery-coop-dev",
      [switch]$Offline,
      [ValidateSet('all','helpers','release-x64','lua','lua-client','lua-tools')]
      [string]$Step = 'all',
      [ValidateSet('all','route','relay','native')][string]$Component = 'all')
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$sb = (Resolve-Path -LiteralPath $ShieldBattery).Path
if ((git -C $sb rev-parse HEAD) -ne 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6') {
    throw 'Unexpected ShieldBattery revision.'
}
foreach ($patch in $coopPatches) {
    git -C $sb apply -R --check $patch
    if ($LASTEXITCODE) { throw "Apply the current $patch in the pinned checkout first." }
}
$env:CARGO_NET_OFFLINE = if ($Offline) { 'true' } else { 'false' }
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
if (!$env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '2' }
$env:Path = "$coopTools\about\cargo-about-0.9.3-x86_64-pc-windows-msvc;$env:Path"
if ($Step -ne 'helpers' -or $Component -ne 'route') {
    cargo about --version
    if ($LASTEXITCODE) { throw 'Run windows/get-runtime.ps1 before building for distribution.' }
}

if ($Step -in 'all','helpers') {
    & "$PSScriptRoot\build-helpers.ps1" -Offline:$Offline -Component $Component
    foreach ($crate in 'relay','native') {
        if ($Component -ne 'all' -and $Component -ne $crate) { continue }
        $notice = if ($crate -eq 'relay') { 'RELAY-NOTICES.txt' } else { 'DESKTOP-NOTICES.txt' }
        Push-Location -LiteralPath "$coopRoot\$crate"
        try {
            cargo about generate --locked --fail -o "$coopTools\$notice" about.hbs
            if ($LASTEXITCODE) { throw "Missing $crate license notices" }
        } finally { Pop-Location }
    }
}
if ($Step -in 'all','release-x64') {
    $dist = New-Item -ItemType Directory -Path "$sb\game\dist" -Force
    Copy-Item -LiteralPath "$sb\LICENSE" -Destination "$dist\ShieldBattery-LICENSE.txt"
    # build.bat always copies from game\target. An inherited Cargo target
    # directory could otherwise leave both sides of the hash check stale.
    $priorTarget = $env:CARGO_TARGET_DIR
    try {
        $env:CARGO_TARGET_DIR = "$sb\game\target"
        & "$sb\game\build.bat" x86_64 release
        if ($LASTEXITCODE) { throw 'ShieldBattery x64 release build failed.' }
    } finally {
        $env:CARGO_TARGET_DIR = $priorTarget
    }
    if ((Get-FileHash -LiteralPath "$sb\game\target\x86_64-pc-windows-msvc\release\shieldbattery.dll").Hash -ne
        (Get-FileHash -LiteralPath "$dist\shieldbattery_64.dll").Hash) { throw 'Stale x64 game library' }
    if ((Get-Item -LiteralPath "$dist\THIRD_PARTY_NOTICES.txt").Length -lt 1024) { throw 'Incomplete notices' }
}

if ($Step -in 'all','lua','lua-client','lua-tools') {
    # The two CI jobs stage disjoint files. Local -Step lua still builds both.
    $out = Join-Path $coopTools "lua-build-$([guid]::NewGuid().ToString('N'))"
    $parts = @()
    if ($Step -ne 'lua-tools') {
        & "$PSScriptRoot\build-client.ps1" -Lua -Output $out
        $parts += 'shieldbattery_64.dll','DEPENDENCIES.txt'
    }
    if ($Step -ne 'lua-client') {
        Push-Location -LiteralPath "$coopRoot\custom\scripting"
        try {
            & "$PSScriptRoot\build-script-code.ps1" -Tools "$out\tools"
        } finally { Pop-Location }
        $parts += 'tools\scmod-script.exe','tools\SCRIPT-NOTICES.txt','tools\operator.png'
    }
    $stage = New-Item -ItemType Directory -Path "$coopTools\lua-release" -Force
    foreach ($part in $parts) {
        Copy-Item -LiteralPath "$out\$part" -Destination $stage.FullName -Force
    }
}

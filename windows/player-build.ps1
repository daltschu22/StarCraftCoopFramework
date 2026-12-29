# Build both player downloads from source. No StarCraft files, campaign ZIP,
# saved profiles or game launches are required by this command.
[CmdletBinding()]
param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
$initialPath = $env:Path
. "$PSScriptRoot\env.ps1"
$pin = 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6'
$base = [IO.Path]::GetFullPath((Join-Path $coopRoot '..\ShieldBattery-coop-dev'))
$player = Join-Path $coopTools 'sb-play'
$patches = (Resolve-Path -LiteralPath (Join-Path $coopRoot 'coop-locators.patch'),
    (Join-Path $coopRoot 'coop-session.patch')).Path

function Invoke-CoopGit {
    param([string[]]$Arguments)
    & git.exe @Arguments
    if ($LASTEXITCODE) { throw "Git failed while preparing the player build ($($Arguments[0])). See windows/README.md." }
}

function Confirm-CoopCheckout {
    param([string]$Folder)
    if ((Invoke-CoopGit @('-C', $Folder, 'rev-parse', 'HEAD')) -ne $pin) {
        throw "The existing checkout at $Folder is not the pinned revision. It was left unchanged."
    }
    Invoke-CoopGit (@('-C', $Folder, 'apply', '--reverse', '--check') + $patches)
}

try {
    if (![Environment]::Is64BitProcess -or ![Environment]::Is64BitOperatingSystem) {
        throw 'Use a 64-bit Windows developer shell.'
    }
    $missing = @('git.exe','tar.exe','cargo.exe','rustc.exe','rustfmt.exe','clippy-driver.exe','cl.exe','link.exe' |
        Where-Object { !(Get-Command -Name $_ -CommandType Application -ErrorAction SilentlyContinue) })
    if (!(Test-Path -LiteralPath "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe")) {
        $missing += 'x64 .NET Framework compiler'
    }
    if ($missing) { throw "Missing tools ($($missing -join ', ')). See windows/README.md and use an x64 developer shell." }
    foreach ($arch in 'i686-pc-windows-msvc','x86_64-pc-windows-msvc') {
        $lib = & rustc.exe --print target-libdir --target $arch
        if ($LASTEXITCODE -or !(Test-Path -LiteralPath $lib) -or
            !(Get-ChildItem -LiteralPath $lib -Filter 'libstd-*.rlib')) {
            throw "Install the Rust target with rustup target add $arch."
        }
    }
    if (Test-Path -LiteralPath $base) {
        Confirm-CoopCheckout $base
    } elseif (!$CheckOnly) {
        Invoke-CoopGit @('clone','--filter=blob:none','--no-checkout','https://github.com/ShieldBattery/ShieldBattery.git',$base)
        Invoke-CoopGit @('-C',$base,'checkout','--detach',$pin)
        Invoke-CoopGit (@('-C',$base,'apply','--check') + $patches)
        Invoke-CoopGit (@('-C',$base,'apply') + $patches)
        Confirm-CoopCheckout $base
    }
    if (Test-Path -LiteralPath $player) {
        Confirm-CoopCheckout $player
    } elseif (!$CheckOnly) {
        New-Item -ItemType Directory -Path $coopTools -Force | Out-Null
        Invoke-CoopGit @('-C',$base,'worktree','add','--detach',$player,$pin)
        Invoke-CoopGit (@('-C',$player,'apply') + $patches)
        Confirm-CoopCheckout $player
    }
    if ($CheckOnly) {
        Write-Output 'Found x64 build tools, both Rust targets and compatible existing checkouts. No downloads or compilation.'
        return
    }
    & "$PSScriptRoot\get-runtime.ps1"
    $runtime = Join-Path $coopTools 'node-v24.24.0-win-x64'
    $env:Path = "$runtime;$env:Path"
    & "$PSScriptRoot\build-maps.ps1"
    & "$PSScriptRoot\build-ui.ps1"
    & "$PSScriptRoot\build-release.ps1" -ShieldBattery $player
    & "$runtime\node.exe" --no-warnings "$PSScriptRoot\package.mjs" release $player
    if ($LASTEXITCODE) { throw 'Player package or extraction audit failed.' }
    Write-Output "Both player downloads and their SHA-256 checksums are under $coopTools\releases."
} finally {
    $env:Path = $initialPath
}

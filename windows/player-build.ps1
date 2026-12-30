# Build both player downloads from source. No StarCraft files, campaign ZIP,
# saved profiles or game launches are required by this command.
[CmdletBinding()]
param([switch]$CheckOnly,
      [ValidateSet('all','source','launcher','helpers','release-x64','lua','package')]
      [string]$Step = 'all',
      [ValidateSet('all','route','relay','native')][string]$Component = 'all')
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
    # Each step on the hosted runner starts in a new PowerShell process.
    $native = $CheckOnly -or $Step -in 'all','helpers','release-x64','lua'
    if ($env:GITHUB_ACTIONS -eq 'true' -and $native) {
        $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
        $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if (!$vs) { throw 'Visual Studio with MSVC is required.' }
        Import-Module "$vs\Common7\Tools\Microsoft.VisualStudio.DevShell.dll"
        Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64'
        $env:Path = "$env:SystemRoot\System32;$env:Path"
    }
    if (![Environment]::Is64BitProcess -or ![Environment]::Is64BitOperatingSystem) {
        throw 'Use a 64-bit Windows developer shell.'
    }
    $tools = @('git.exe','tar.exe')
    if ($native) { $tools += 'cargo.exe','rustc.exe','cl.exe','link.exe' }
    $missing = @($tools |
        Where-Object { !(Get-Command -Name $_ -CommandType Application -ErrorAction SilentlyContinue) })
    if (!(Test-Path -LiteralPath "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe")) {
        $missing += 'x64 .NET Framework compiler'
    }
    if ($missing) { throw "Missing tools ($($missing -join ', ')). See windows/README.md and use an x64 developer shell." }
    if ($native) {
        $arch = 'x86_64-pc-windows-msvc'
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
        Write-Output 'Found x64 build tools and compatible existing checkouts. No downloads or compilation.'
        return
    }
    if ($Step -eq 'source') { return }
    $runtime = Join-Path $coopTools 'node-v24.24.0-win-x64'
    if ($Step -in 'all','launcher') {
        & "$PSScriptRoot\get-runtime.ps1"
    }
    if ($Step -in 'all','launcher','package') {
        if (!(Test-Path -LiteralPath "$runtime\node.exe")) { throw 'Run the launcher step first.' }
        $env:Path = "$runtime;$env:Path"
    } elseif ($Step -ne 'helpers' -or $Component -ne 'route') {
        & "$PSScriptRoot\get-runtime.ps1" -NoticeToolOnly
    }
    if ($Step -in 'all','launcher') {
        & "$PSScriptRoot\build-maps.ps1"
        & "$PSScriptRoot\build-ui.ps1"
        if ($Step -eq 'launcher') { return }
    }
    if ($Step -ne 'package') {
        & "$PSScriptRoot\build-release.ps1" -ShieldBattery $player -Step $Step -Component $Component
        if ($Step -ne 'all') { return }
    }
    & "$runtime\node.exe" --no-warnings "$PSScriptRoot\package.mjs" release $player
    if ($LASTEXITCODE) { throw 'Player package or extraction audit failed.' }
    $player = Get-Content -Raw -LiteralPath "$coopTools\release-package.json" | ConvertFrom-Json
    & "$PSScriptRoot\build-custom.ps1" -KitOnly -Base $player.host -ReleaseKit
    $kit = Get-Content -Raw -LiteralPath "$coopTools\release-kit.json" | ConvertFrom-Json
    $out = New-Item -ItemType Directory -Path "$coopTools\author-download" -Force
    $zip = Copy-Item -LiteralPath $kit.'Coop-Map-Kit' -Destination $out.FullName -Force -PassThru
    $hash = (Get-FileHash -LiteralPath $zip.FullName).Hash.ToLowerInvariant()
    if ($zip.Name -cne 'Coop-Map-Kit.zip' -or $hash -cne $kit.'Coop-Map-Kit-SHA256') { throw 'Map Kit verification failed' }
    [IO.File]::WriteAllText((Join-Path $out.FullName 'Coop-Map-Kit-SHA256.txt'), "$hash  Coop-Map-Kit.zip`n", [Text.Encoding]::ASCII)
    Write-Output "Player downloads are in $coopTools\releases. The Map Kit is in $coopTools\author-download."
} finally {
    $env:Path = $initialPath
}

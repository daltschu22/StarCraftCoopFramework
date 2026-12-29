# Optional comparison tool, kept out of the portable game.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
$src = Join-Path $coopTools 'CascLib-3.0'
$rev = '4971d363e665551ac4142f541e5f2d71f1cda653'
if (!(Test-Path -LiteralPath $src)) {
    git clone --quiet --branch 3.0 --depth 1 https://github.com/ladislav-zezula/CascLib.git $src
    if ($LASTEXITCODE) { throw 'Could not check out CascLib.' }
}
if ((git -C $src rev-parse HEAD) -ne $rev -or (git -C $src status --porcelain --untracked-files=all)) {
    throw 'Use an unmodified CascLib 3.0 checkout.'
}
$bin = (New-Item -ItemType Directory -Path (Join-Path $coopTools 'compare') -Force).FullName
Push-Location -LiteralPath $bin
try {
    & cl.exe /nologo /O2 /MT /DNDEBUG /DCASCLIB_NO_AUTO_LINK_LIBRARY /DCASCLIB_NODEBUG /DUNICODE /D_UNICODE /EHsc /LD `
        /I"$src\src" "$src\sources-c.c" "$src\sources-cpp.cpp" "$src\src\DllMain.c" /link `
        "/DEF:$src\src\DllMain.def" /OUT:CascLib.dll wininet.lib ws2_32.lib user32.lib advapi32.lib
    if ($LASTEXITCODE) { throw 'CascLib build failed.' }
    [IO.File]::WriteAllText("$bin\CascLib.sha256", (Get-FileHash -LiteralPath "$bin\CascLib.dll").Hash)
} finally { Pop-Location }

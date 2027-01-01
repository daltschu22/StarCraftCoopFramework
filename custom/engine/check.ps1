# Run the deterministic checks without opening StarCraft or changing any profiles.
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$work = Join-Path $root ('local\engine-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
foreach ($source in 'paths\mod.rs', 'pools\pool_profile.rs') {
    $target = Join-Path $work ([IO.Path]::GetFileNameWithoutExtension($source) + '.exe')
    & rustc --edition=2024 --test -Dwarnings "$PSScriptRoot\$source" -o $target
    if ($LASTEXITCODE) { throw "Failed to compile tests for $source" }
    & $target
    if ($LASTEXITCODE) { throw "Tests failed for $source" }
}
& "$PSScriptRoot\units\check.ps1"
& node --test "$PSScriptRoot\units\author\units.test.mjs" "$PSScriptRoot\units\author\stage.test.mjs"
if ($LASTEXITCODE) { throw 'Extended unit writer checks failed.' }
& cargo test --locked --manifest-path "$PSScriptRoot\units\host\Cargo.toml" --target-dir "$root\local\unit-host-target"
if ($LASTEXITCODE) { throw 'Solo host adapter checks failed.' }
foreach ($engine in $false, $true) {
    $options = @('test', '--locked', '--manifest-path', "$root\custom\scripting\Cargo.toml")
    if ($engine) { $options += '--features','engine' }
    & cargo @options
    if ($LASTEXITCODE) { throw "Script tests failed with engine feature set to $engine" }
}

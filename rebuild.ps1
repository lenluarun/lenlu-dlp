#requires -Version 5.1
param([ValidateSet('All','Windows','Android')][string]$Platform = 'All', [switch]$Production, [switch]$BuildOnly)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($Production -and $Platform -ne 'Windows') { throw 'Use -Platform Windows for publisher signing.' }
if ($Platform -ne 'Android') {
    npm ci
    if ($LASTEXITCODE) { throw 'UI dependencies unavailable' }
    cargo build --features classic-windows --locked --release --manifest-path desktop/Cargo.toml
    if ($LASTEXITCODE) { throw 'Rust build failed' }
    node scripts/desktop.mjs
    if ($LASTEXITCODE) { throw 'Bundling failed' }
    node scripts/windows-classic.mjs
    if ($LASTEXITCODE) { throw 'Classic interface build failed' }
    if (!$BuildOnly) { & .\scripts\package-windows.ps1 -Production:$Production }
}
if ($Platform -ne 'Windows') { & .\android\rebuild.ps1 }

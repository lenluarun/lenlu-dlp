#requires -Version 5.1
param([ValidateSet('All','Windows','Android')][string]$Platform = 'All')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($Platform -ne 'Android') {
    npm ci
    if ($LASTEXITCODE) { throw 'UI dependencies unavailable' }
    cargo build --locked --release --manifest-path desktop/Cargo.toml
    if ($LASTEXITCODE) { throw 'Rust build failed' }
    node scripts/desktop.mjs
    if ($LASTEXITCODE) { throw 'Bundling failed' }
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
    & "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" "/DAppVersion=$version" installer\setup.iss
    if ($LASTEXITCODE) { throw 'Windows installer failed' }
}
if ($Platform -ne 'Windows') { & .\android\rebuild.ps1 }

#requires -Version 5.1
param([ValidateSet('All','Windows','Android')][string]$Platform = 'All', [switch]$Production)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($Production -and $Platform -ne 'Windows') { throw 'Use -Platform Windows for publisher signing.' }
if ($Platform -ne 'Android') {
    npm ci
    if ($LASTEXITCODE) { throw 'UI dependencies unavailable' }
    cargo build --locked --release --manifest-path desktop/Cargo.toml
    if ($LASTEXITCODE) { throw 'Rust build failed' }
    node scripts/desktop.mjs
    if ($LASTEXITCODE) { throw 'Bundling failed' }
    if ($Production) { & .\scripts\sign-windows.ps1 -File dist\Lenlu-DLP.exe }
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
    & "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" "/DAppVersion=$version" installer\setup.iss
    if ($LASTEXITCODE) { throw 'Windows installer failed' }
    if ($Production) { & .\scripts\sign-windows.ps1 -File "installer\Lenlu-DLP-$version-Windows-x64.exe" }
}
if ($Platform -ne 'Windows') { & .\android\rebuild.ps1 }

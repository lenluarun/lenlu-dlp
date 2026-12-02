#requires -Version 5.1

$ErrorActionPreference = 'Stop'
$PSScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location -LiteralPath $PSScriptRoot

# ---- Configuration ----
$AppVersion = "4.0.0"
$env:PYTHONIOENCODING = "utf-8"
$IsccPath = "C:\Program Files (x86)\Inno Setup 6\iscc.exe"
$IssFile = Join-Path $PSScriptRoot "installer\setup.iss"
$DistDir = Join-Path $PSScriptRoot "dist"
$IconPath = Join-Path $PSScriptRoot "landing\assets\icons\app_icon.ico"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  LENLU DLP Rebuild Script v$AppVersion" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# ---- Step 0: Verify Prerequisites ----
Write-Host "`n[0/4] Checking prerequisites..." -ForegroundColor Yellow

if (-not (Test-Path -LiteralPath $IsccPath)) {
    throw "Inno Setup compiler not found at: $IsccPath"
}
Write-Host "  Inno Setup found: $IsccPath" -ForegroundColor Green

if (-not (Test-Path -LiteralPath $IconPath)) {
    throw "App icon not found at: $IconPath"
}
Write-Host "  App icon found: $IconPath" -ForegroundColor Green

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    throw "Python not found on PATH. Install Python and PyInstaller."
}
Write-Host "  Python found" -ForegroundColor Green

$pyInstaller = & python -m PyInstaller --version 2>$null
if (-not $pyInstaller) {
    throw "PyInstaller not installed. Run: pip install pyinstaller"
}
Write-Host "  PyInstaller found: $pyInstaller" -ForegroundColor Green

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    throw "Node.js not found on PATH."
}
Write-Host "  Node.js found: $($nodeCmd.Source)" -ForegroundColor Green

$ffmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffmpegCmd) {
    throw "FFmpeg not found on PATH."
}
Write-Host "  FFmpeg found: $($ffmpegCmd.Source)" -ForegroundColor Green

$standaloneYtdlp = Join-Path $PSScriptRoot "build\tools\yt-dlp.exe"
if (-not (Test-Path -LiteralPath $standaloneYtdlp)) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $standaloneYtdlp) -Force | Out-Null
    Write-Host "  Downloading standalone yt-dlp.exe..." -ForegroundColor Yellow
    Invoke-WebRequest -Uri "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" -OutFile $standaloneYtdlp
}
$ytdlpVersion = & $standaloneYtdlp --version 2>$null
if (-not $ytdlpVersion) {
    throw "Standalone yt-dlp.exe failed at: $standaloneYtdlp"
}
Write-Host "  yt-dlp standalone found: $standaloneYtdlp (v$ytdlpVersion)" -ForegroundColor Green

# ---- Step 1: Build PyInstaller executable ----
Write-Host "`n[1/4] Building PyInstaller executable (main_app.exe)..." -ForegroundColor Yellow
New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
& python build/build_app.py
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath "$DistDir\main_app.exe")) {
    throw "PyInstaller build failed or dist/main_app.exe not found."
}
Write-Host "  Built: $DistDir\main_app.exe" -ForegroundColor Green

# ---- Step 2: Sync supporting files & pre-installed requirements to dist/ ----
Write-Host "`n[2/4] Syncing supporting files and pre-installed requirements to dist/..." -ForegroundColor Yellow

# Copy server.mjs
Copy-Item -LiteralPath "$PSScriptRoot\server.mjs" -Destination "$DistDir\server.mjs" -Force
Write-Host "  Copied server.mjs" -ForegroundColor Green

# Copy package.json (update version)
$pkg = Get-Content -LiteralPath "$PSScriptRoot\package.json" -Raw | ConvertFrom-Json
$pkg.version = $AppVersion
$pkg | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$DistDir\package.json" -Encoding UTF8
Write-Host "  Updated dist/package.json to v$AppVersion" -ForegroundColor Green

# Copy app/gui
$guiDest = Join-Path $DistDir "app\gui"
New-Item -ItemType Directory -Path $guiDest -Force | Out-Null
Copy-Item -Path "$PSScriptRoot\app\gui\*" -Destination $guiDest -Recurse -Force
$settingsPath = Join-Path $guiDest "settings.json"
if (Test-Path -LiteralPath $settingsPath) {
    $settings = Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
    $settings.installed_version = $AppVersion
    $settings | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $settingsPath -Encoding UTF8
}
Write-Host "  Copied app/gui (v$AppVersion)" -ForegroundColor Green

# Copy landing and public assets
$landingDest = Join-Path $DistDir "landing"
New-Item -ItemType Directory -Path $landingDest -Force | Out-Null
Copy-Item -Path "$PSScriptRoot\landing\*" -Destination $landingDest -Recurse -Force
Write-Host "  Copied landing/" -ForegroundColor Green

$publicDest = Join-Path $DistDir "public"
New-Item -ItemType Directory -Path $publicDest -Force | Out-Null
Copy-Item -Path "$PSScriptRoot\public\*" -Destination $publicDest -Recurse -Force
Write-Host "  Copied public/" -ForegroundColor Green

# Bundle pre-installed runtime requirements into dist/bin/
$binDest = Join-Path $DistDir "bin"
New-Item -ItemType Directory -Path $binDest -Force | Out-Null
Copy-Item -LiteralPath $nodeCmd.Source -Destination (Join-Path $binDest "node.exe") -Force
Copy-Item -LiteralPath $ffmpegCmd.Source -Destination (Join-Path $binDest "ffmpeg.exe") -Force
$ffprobePath = Join-Path (Split-Path -Parent $ffmpegCmd.Source) "ffprobe.exe"
if (Test-Path -LiteralPath $ffprobePath) {
    Copy-Item -LiteralPath $ffprobePath -Destination (Join-Path $binDest "ffprobe.exe") -Force
}
Copy-Item -LiteralPath $standaloneYtdlp -Destination (Join-Path $binDest "yt-dlp.exe") -Force
Write-Host "  Bundled pre-installed requirements into dist/bin/ (node, ffmpeg, yt-dlp)" -ForegroundColor Green

# Ensure downloads dir exists in dist
$dlDir = Join-Path $DistDir "downloads"
New-Item -ItemType Directory -Path $dlDir -Force | Out-Null
Write-Host "  Ensured dist/downloads exists" -ForegroundColor Green

# ---- Step 3: Compile Inno Setup installer ----
Write-Host "`n[3/4] Compiling Inno Setup installer..." -ForegroundColor Yellow
& $IsccPath "/DAppVersion=$AppVersion" $IssFile
if ($LASTEXITCODE -ne 0) {
    throw "Inno Setup compilation failed."
}
Write-Host "  Installer compiled successfully." -ForegroundColor Green

# ---- Step 4: Summary ----
Write-Host "`n[4/4] Build complete!" -ForegroundColor Green
$installer = Join-Path $PSScriptRoot "installer\LENLU_DLP_Setup_$AppVersion.exe"
if (Test-Path -LiteralPath $installer) {
    $size = [math]::Round((Get-Item -LiteralPath $installer).Length / 1MB, 2)
    Write-Host "  Executable: $DistDir\main_app.exe" -ForegroundColor Green
    Write-Host "  Installer : $installer ($size MB)" -ForegroundColor Green
} else {
    Write-Host "  WARNING: Installer not found at expected path." -ForegroundColor Yellow
}
Write-Host "========================================" -ForegroundColor Cyan

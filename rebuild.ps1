#requires -Version 5.1

[CmdletBinding()]
param(
    [Parameter(Mandatory=$false)]
    [ValidateSet("All", "Windows", "Android")]
    [string]$Platform = "All"
)

$ErrorActionPreference = 'Stop'
$PSScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location -LiteralPath $PSScriptRoot

# ---- Configuration ----
$AppVersion = "4.0.0"
$env:PYTHONIOENCODING = "utf-8"
$IsccPath = "C:\Program Files (x86)\Inno Setup 6\iscc.exe"
$IssFile = Join-Path $PSScriptRoot "installer\setup.iss"
$DistDir = Join-Path $PSScriptRoot "dist"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  LENLU DLP Rebuild Script v$AppVersion" -ForegroundColor Cyan
Write-Host "  Target Platform: $Platform" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# ---- Windows Build ----
if ($Platform -eq "All" -or $Platform -eq "Windows") {
    Write-Host "`n[Windows] Building Windows Application..." -ForegroundColor Yellow
    $IsccPath = "C:\Program Files (x86)\Inno Setup 6\iscc.exe"
    $IssFile = Join-Path $PSScriptRoot "installer\setup.iss"
    $IconPath = Join-Path $PSScriptRoot "landing\assets\icons\app_icon.ico"

    if (Test-Path -LiteralPath $IsccPath) {
        Write-Host "  Inno Setup found: $IsccPath" -ForegroundColor Green
    }
    if (Get-Command python -ErrorAction SilentlyContinue) {
        Write-Host "  Building Windows PyInstaller executable..." -ForegroundColor Green
        New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
        & python build/build_app.py

        # Sync assets to dist
        Copy-Item -LiteralPath "$PSScriptRoot\server.mjs" -Destination "$DistDir\server.mjs" -Force
        $guiDest = Join-Path $DistDir "app\gui"
        New-Item -ItemType Directory -Path $guiDest -Force | Out-Null
        Copy-Item -Path "$PSScriptRoot\app\gui\*" -Destination $guiDest -Recurse -Force

        # Compile Inno Setup if present
        if (Test-Path -LiteralPath $IsccPath) {
            & $IsccPath "/DAppVersion=$AppVersion" $IssFile
        }
    }
}

# ---- Android Build ----
if ($Platform -eq "All" -or $Platform -eq "Android") {
    Write-Host "`n[Android] Building Android APK..." -ForegroundColor Yellow
    $AndroidRebuildScript = Join-Path $PSScriptRoot "android\rebuild.ps1"
    if (Test-Path -LiteralPath $AndroidRebuildScript) {
        & powershell -ExecutionPolicy Bypass -File $AndroidRebuildScript
    } else {
        Write-Host "  Warning: android/rebuild.ps1 not found." -ForegroundColor Red
    }
}

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "  Rebuild process completed successfully!" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Cyan

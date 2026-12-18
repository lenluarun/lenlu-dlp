#requires -Version 5.1

$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$RootDir = Split-Path -Parent $ScriptDir
Set-Location -LiteralPath $ScriptDir

$AppVersion = "4.0.0"
$AssetsDir = Join-Path $ScriptDir "app\src\main\assets"
$AssetsBinDir = Join-Path $AssetsDir "bin"
$DistDir = Join-Path $RootDir "dist"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  LENLU DLP Android APK Rebuild Script v$AppVersion" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# Step 1: Check Java & Android SDK
Write-Host "`n[1/4] Checking prerequisites..." -ForegroundColor Yellow
if (Test-Path "C:\Users\arune\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2") {
    $env:JAVA_HOME = "C:\Users\arune\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2"
    Write-Host "  Using JDK 21 at: $env:JAVA_HOME" -ForegroundColor Green
} elseif (Test-Path "C:\Program Files\Android\Android Studio\jbr") {
    $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
    Write-Host "  Using Android Studio JDK at: $env:JAVA_HOME" -ForegroundColor Green
}

if (-not $env:ANDROID_HOME) {
    if (Test-Path "C:\Users\arune\AppData\Local\Android\Sdk") {
        $env:ANDROID_HOME = "C:\Users\arune\AppData\Local\Android\Sdk"
    } else {
        throw "ANDROID_HOME environment variable is not set."
    }
}
Write-Host "  Android SDK: $env:ANDROID_HOME" -ForegroundColor Green

# Step 2: Sync server, logo assets & web interface to Android assets folder
Write-Host "`n[2/4] Syncing server, logo assets & web interface to assets..." -ForegroundColor Yellow
New-Item -ItemType Directory -Path $AssetsDir -Force | Out-Null
New-Item -ItemType Directory -Path $AssetsBinDir -Force | Out-Null

Copy-Item -LiteralPath "$RootDir\server.mjs" -Destination "$AssetsDir\server.mjs" -Force
Copy-Item -LiteralPath "$RootDir\package.json" -Destination "$AssetsDir\package.json" -Force

$guiDest = Join-Path $AssetsDir "app\gui"
New-Item -ItemType Directory -Path $guiDest -Force | Out-Null
Copy-Item -Path "$RootDir\app\gui\*" -Destination $guiDest -Recurse -Force

# Copy public logo assets (public/assets/aistudio)
$publicAssetsDest = Join-Path $AssetsDir "public\assets\aistudio"
New-Item -ItemType Directory -Path $publicAssetsDest -Force | Out-Null
if (Test-Path -LiteralPath "$RootDir\public\assets\aistudio") {
    Copy-Item -Path "$RootDir\public\assets\aistudio\*" -Destination $publicAssetsDest -Recurse -Force
}
Write-Host "  Copied server.mjs, package.json, app/gui (including local_host.html) and public logo assets" -ForegroundColor Green

# Step 3: Bundle latest binaries (node, python, ffmpeg, ffprobe, yt-dlp)
Write-Host "`n[3/4] Bundling requirement binaries into assets/bin (node, python, ffmpeg, ffprobe, yt-dlp)..." -ForegroundColor Yellow
if (Get-Command python -ErrorAction SilentlyContinue) {
    & python "$RootDir\build\fetch_android_tools.py"
    Write-Host "  Bundled all requirement binaries into assets/bin/" -ForegroundColor Green
} else {
    Write-Host "  Warning: Python not found on host, using existing assets/bin binaries." -ForegroundColor Yellow
}

# Step 4: Build APK using Gradle Wrapper
Write-Host "`n[4/4] Compiling Android APK with Gradle..." -ForegroundColor Yellow
$Gradlew = Join-Path $ScriptDir "gradlew.bat"
& $Gradlew assembleRelease
if ($LASTEXITCODE -ne 0) {
    & $Gradlew assembleDebug
}
if ($LASTEXITCODE -ne 0) {
    throw "Gradle APK build failed."
}

# Copy output APK to dist/
New-Item -ItemType Directory -Path $DistDir -Force | Out-Null
$BuiltApkRelease = Join-Path $ScriptDir "app\build\outputs\apk\release\app-release.apk"
$BuiltApkDebug = Join-Path $ScriptDir "app\build\outputs\apk\debug\app-debug.apk"
$FinalApk = Join-Path $DistDir "LENLU_DLP_v$AppVersion.apk"

if (Test-Path -LiteralPath $BuiltApkRelease) {
    Copy-Item -LiteralPath $BuiltApkRelease -Destination $FinalApk -Force
} elseif (Test-Path -LiteralPath $BuiltApkDebug) {
    Copy-Item -LiteralPath $BuiltApkDebug -Destination $FinalApk -Force
}

if (Test-Path -LiteralPath $FinalApk) {
    $size = [math]::Round((Get-Item -LiteralPath $FinalApk).Length / 1MB, 2)
    Write-Host "`n========================================" -ForegroundColor Cyan
    Write-Host "  Android APK Build Complete!" -ForegroundColor Green
    Write-Host "  Signed Installable APK : $FinalApk ($size MB)" -ForegroundColor Green
    Write-Host "  Contains: Node.js, Python, FFmpeg, FFprobe, yt-dlp, server.mjs, local_host.html" -ForegroundColor Green
    Write-Host "========================================" -ForegroundColor Cyan
} else {
    throw "Built APK not found."
}

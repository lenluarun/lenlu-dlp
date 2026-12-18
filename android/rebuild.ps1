$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    npm ci
    if ($LASTEXITCODE) { throw 'npm ci failed' }
    npm run mobile
    if ($LASTEXITCODE) { throw 'Mobile asset preparation failed' }
    Set-Location android
    $type = if ($env:ANDROID_KEYSTORE) { 'Release' } else { 'Debug' }
    & .\gradlew.bat "assemble$type"
    if ($LASTEXITCODE) { throw 'Android build failed' }
    $name = $type.ToLowerInvariant()
    New-Item -ItemType Directory -Force ..\dist | Out-Null
    Copy-Item "app\build\outputs\apk\$name\app-$name.apk" "..\dist\Lenlu-DLP-Android-$name.apk"
} finally { Pop-Location }

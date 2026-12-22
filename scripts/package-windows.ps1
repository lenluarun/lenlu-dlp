#requires -Version 5.1
param([switch]$Production)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if (!(Test-Path 'dist\resources\app\web\terminal.html')) { throw 'Missing Windows Classic interface.' }
$compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
$setup = "installer\Lenlu-DLP-$version-Windows-x64.exe"
$pfx = $env:LENLU_WINDOWS_PFX_BASE64
$password = $env:LENLU_WINDOWS_PFX_PASSWORD
Remove-Item Env:LENLU_WINDOWS_PFX_BASE64,Env:LENLU_WINDOWS_PFX_PASSWORD -ErrorAction SilentlyContinue
$imported = $null
try {
    if ($Production) {
        $pin = $env:LENLU_SIGNING_THUMBPRINT
        if ($pin -notmatch '^[a-f0-9]{40}$') { throw 'Missing publisher thumbprint.' }
        if ($pfx -or $password) {
            if (!$pfx -or !$password -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
                $env:GITHUB_REPOSITORY -cne 'lenluarun/lenlu-dlp' -or $env:GITHUB_EVENT_NAME -ne 'push' -or
                $env:GITHUB_REF -cne "refs/tags/v$version") { throw 'PFX import requires a version tag on a disposable runner.' }
            if (Test-Path "Cert:\CurrentUser\My\$pin") { throw 'Use either a provisioned key or a PFX.' }
            # Import only the leaf with its private key. Do not trust roots from the file.
            $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
                [Convert]::FromBase64String($pfx), $password,
                [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::UserKeySet -bor
                [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::PersistKeySet)
            if (!$cert.HasPrivateKey -or $cert.Thumbprint -ne $pin) { throw 'Wrong publisher certificate.' }
            $store = [Security.Cryptography.X509Certificates.X509Store]::new('My','CurrentUser')
            try {
                $store.Open('ReadWrite')
                $store.Add($cert)
                $imported = "Cert:\CurrentUser\My\$pin"
            } finally { $store.Close() }
        }
        if (!(Get-Command signtool.exe -ErrorAction SilentlyContinue)) {
            $sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" |
                Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
            if (!$sdk) { throw 'Windows SDK SignTool unavailable.' }
            $env:PATH = $sdk.DirectoryName + ';' + $env:PATH
        }
        & .\scripts\sign-windows.ps1 -File dist\Lenlu-DLP.exe
    }
    & $compiler /Qp /DClassic "/DAppVersion=$version" installer\setup.iss
    if ($LASTEXITCODE) { throw 'Windows installer failed' }
    if ($Production) { & .\scripts\sign-windows.ps1 -File $setup }
    $info = (Get-Item -LiteralPath $setup).VersionInfo
    # Inno Setup space-pads fixed-width VERSIONINFO strings. Keep ordinal comparisons.
    if ($info.ProductName.TrimEnd([char]32) -cne 'LENLU DLP Classic' -or $info.ProductVersion.TrimEnd([char]32) -cne $version) {
        throw "Unexpected installer metadata [$($info.ProductName)] [$($info.ProductVersion)]"
    }
} finally {
    if ($imported) { Remove-Item -LiteralPath $imported -DeleteKey }
    if ($cert) { $cert.Dispose() }
    $password = $pfx = $null
}

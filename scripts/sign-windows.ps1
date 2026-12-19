#requires -Version 5.1
# Provision a trusted code signing certificate in CurrentUser\My (including
# hardware-backed keys). No certificate export or password is needed here.
param([Parameter(Mandatory=$true)][string]$File)
$ErrorActionPreference = 'Stop'
$thumbprint = $env:LENLU_SIGNING_THUMBPRINT
if ($thumbprint -notmatch '^[0-9a-fA-F]{40}$') { throw 'Select a publisher certificate by thumbprint.' }
$cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint"
if (!$cert.HasPrivateKey -or $cert.NotAfter -le (Get-Date)) { throw 'Publisher key unavailable or expired.' }
$target = (Resolve-Path -LiteralPath $File).Path
& signtool.exe sign /sha1 $thumbprint /fd SHA256 /tr https://timestamp.digicert.com /td SHA256 $target
if ($LASTEXITCODE) { throw 'Signing failed.' }
& signtool.exe verify /pa /all /tw $target
if ($LASTEXITCODE) { throw 'Signature verification failed.' }
$signature = Get-AuthenticodeSignature -LiteralPath $target
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $thumbprint -or !$signature.TimeStamperCertificate) {
    throw 'Unexpected publisher or timestamp.'
}

# Embedded in the Rust updater. All paths and metadata are passed as data.
$ErrorActionPreference = 'Stop'
$current = Get-AuthenticodeSignature -LiteralPath $env:LENLU_CURRENT_EXE
if ($current.Status -ne 'Valid' -or !$current.TimeStamperCertificate -or !$current.SignerCertificate) { exit 1 }
if ($env:LENLU_EDITION -ceq 'LENLU DLP Classic') {
    # A portable copy cannot safely update a different, installed copy.
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{D8429C2A-236C-46EE-80C1-4134431EC902}_is1'
    $dir = (Get-ItemProperty -LiteralPath $key -Name InstallLocation).InstallLocation
    if (!$dir -or (Join-Path $dir 'Lenlu-DLP.exe') -ne $env:LENLU_CURRENT_EXE) { exit 1 }
}
if ($env:LENLU_VERIFY_MODE -ceq 'installed') { exit 0 }
if ($env:LENLU_VERIFY_MODE -cne 'upgrade') { exit 1 }
$next = Get-AuthenticodeSignature -LiteralPath $env:LENLU_NEXT_EXE
if ($next.Status -ne 'Valid' -or !$next.TimeStamperCertificate -or !$next.SignerCertificate -or
    $current.SignerCertificate.Thumbprint -ne $next.SignerCertificate.Thumbprint) { exit 1 }
$info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($env:LENLU_NEXT_EXE)
# Inno Setup space-pads fixed-width VERSIONINFO strings. Keep ordinal comparisons.
if ($info.ProductName.TrimEnd([char]32) -cne $env:LENLU_EDITION -or $info.ProductVersion.TrimEnd([char]32) -cne $env:LENLU_NEXT_VERSION) { exit 1 }
exit 0

# Run exclusively on a fresh, disposable GitHub-hosted Windows runner.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'The installer smoke test requires a hosted Windows runner.'
}
$appId = '{8F4C2A1E-7B9D-4E3A-9C1F-5D2B8E4A6C01}_is1'
foreach ($prefix in 'HKCU:', 'HKLM:') {
    if (Test-Path "$prefix\Software\Microsoft\Windows\CurrentVersion\Uninstall\$appId") {
        throw 'Refusing to modify an existing installation.'
    }
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$setup = (Resolve-Path "installer\Lenlu-DLP-$version-Windows-x64.exe").Path
$target = Join-Path $env:RUNNER_TEMP ("DLP Test " + [guid]::NewGuid())
$binary = Join-Path $target 'Lenlu-DLP.exe'
$preserve = Join-Path $target 'user-media.txt'
$flags = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/SP-', '/NORESTART')
function Invoke-CheckedProcess([string]$File, [string[]]$Options) {
    $process = Start-Process -FilePath $File -ArgumentList $Options -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Process exited with code $($process.ExitCode)" }
}
foreach ($pass in 1, 2) {
    Invoke-CheckedProcess $setup ($flags + @('/NOICONS', '/TASKS=!desktopicon', "/DIR=`"$target`""))
    if ((Get-FileHash $binary).Hash -ne (Get-FileHash 'dist\Lenlu-DLP.exe').Hash) { throw 'Wrong installed executable' }
    Invoke-CheckedProcess $binary @('--check-tools')
    if ($pass -eq 1) { Set-Content $preserve 'retain' }
    if ((Get-Content $preserve) -ne 'retain') { throw 'Media lost during reinstall' }
}
Invoke-CheckedProcess (Join-Path $target 'unins000.exe') $flags
if ((Test-Path $binary) -or (Get-Content $preserve) -ne 'retain') { throw 'Uninstall check failed' }

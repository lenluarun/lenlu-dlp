# Run exclusively on a fresh, disposable GitHub-hosted Windows runner.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'The installer smoke test requires a hosted Windows runner.'
}
$appId = '{D8429C2A-236C-46EE-80C1-4134431EC902}_is1'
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
    if ($pass -eq 1) {
        Set-Content $preserve 'retain'
        $env:LENLU_CURRENT_EXE = $binary
        $env:LENLU_NEXT_EXE = $setup
        $env:LENLU_NEXT_VERSION = $version
        $env:LENLU_EDITION = 'LENLU DLP Classic'
        $env:LENLU_VERIFY_MODE = 'upgrade'
        $signed = $env:GITHUB_REF_TYPE -eq 'tag' -and $env:GITHUB_EVENT_NAME -eq 'push' -and $env:GITHUB_REF_NAME -like 'v*' -and $env:GITHUB_REF_NAME -ne 'v4.6.1'
        $shell = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $check = Get-Content desktop\src\verify-update.ps1 -Raw
        & $shell -NoProfile -NonInteractive -Command $check
        if (($LASTEXITCODE -eq 0) -ne $signed) { throw 'Unexpected updater publisher decision.' }
        $env:LENLU_NEXT_VERSION = '0.0.0'
        & $shell -NoProfile -NonInteractive -Command $check
        if ($LASTEXITCODE -eq 0) { throw 'Wrong version accepted.' }
        $env:LENLU_NEXT_VERSION = $version
        $env:LENLU_EDITION = 'LENLU DLP'
        & $shell -NoProfile -NonInteractive -Command $check
        if ($LASTEXITCODE -eq 0) { throw 'Wrong edition accepted.' }
        $global:LASTEXITCODE = 0
    }
    if ((Get-Content $preserve) -ne 'retain') { throw 'Media lost during reinstall' }
}
Invoke-CheckedProcess (Join-Path $target 'unins000.exe') $flags
if ((Test-Path $binary) -or (Get-Content $preserve) -ne 'retain') { throw 'Uninstall check failed' }

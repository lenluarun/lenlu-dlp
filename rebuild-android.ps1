#requires -Version 5.1

$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location -LiteralPath $ScriptDir

$AndroidRebuildScript = Join-Path $ScriptDir "android\rebuild.ps1"
if (Test-Path -LiteralPath $AndroidRebuildScript) {
    & powershell -ExecutionPolicy Bypass -File $AndroidRebuildScript
} else {
    throw "Android rebuild script not found at: $AndroidRebuildScript"
}

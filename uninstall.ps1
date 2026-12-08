#Requires -Version 5.1
<#
.SYNOPSIS
  Removes claude-multi-instance. Profiles (sign-ins, chats) are kept unless you pass -RemoveData.

.DESCRIPTION
  Before uninstalling, switch VS Code back to the "Default" profile (status bar > Default):
  the extension's settings (CLAUDE_CONFIG_DIR) stay in your VS Code settings otherwise.
#>
param([switch]$RemoveData)

$ErrorActionPreference = 'Stop'
$root = if ($env:CLAUDE_PROFILES_ROOT) { $env:CLAUDE_PROFILES_ROOT } else { Join-Path $env:LOCALAPPDATA 'ClaudeProfiles' }
$bin = Join-Path $root 'bin'
$module = if (Test-Path (Join-Path $bin 'ClaudeProfiles.psm1')) { Join-Path $bin 'ClaudeProfiles.psm1' } else { Join-Path $PSScriptRoot 'src\ClaudeProfiles.psm1' }
Import-Module $module -Force

Write-Host '  > Removing profile shortcuts' -ForegroundColor Cyan
foreach ($p in @(Get-CPProfiles)) { Remove-CPShortcuts -Name $p.Name }

Write-Host '  > Removing the "Claude Profiles" shortcuts' -ForegroundColor Cyan
$loc = Get-CPShortcutLocations
Remove-Item -LiteralPath $loc.StartMenu -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $loc.Desktop 'Claude Profiles.lnk') -Force -ErrorAction SilentlyContinue

$code = Get-Command code, code-insiders -ErrorAction SilentlyContinue | Select-Object -First 1
if ($code) {
    Write-Host '  > Uninstalling the VS Code extension' -ForegroundColor Cyan
    foreach ($id in 'aleou.profiles-for-claude-code', 'aleou.account-switcher-for-claude-code', 'aleou.claude-profile-switcher') {
        cmd /c "`"$($code.Source)`" --uninstall-extension $id >nul 2>&1"
    }
}

Remove-Module ClaudeProfiles -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $bin -Recurse -Force -ErrorAction SilentlyContinue

if ($RemoveData) {
    $answer = Read-Host "Delete ALL profiles in $root (sign-ins, chats, settings)? Type YES"
    if ($answer -ceq 'YES') { Remove-Item -LiteralPath $root -Recurse -Force; Write-Host '    profiles deleted' -ForegroundColor Green }
} else {
    Write-Host "    Profiles kept in $root" -ForegroundColor Green
}
Write-Host '  Done.' -ForegroundColor White

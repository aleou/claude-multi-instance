#Requires -Version 5.1
<#
.SYNOPSIS
  Installs claude-multi-instance: the Claude Profiles manager, the Desktop launcher and the VS Code extension.

.DESCRIPTION
  - Copies the scripts to %LOCALAPPDATA%\ClaudeProfiles\bin (nothing is written to Program Files or the registry).
  - Adds "Claude Profiles" to the Start menu (and to the desktop with -DesktopShortcut).
  - Refreshes the shortcuts of existing profiles, pinned ones included.
  - Installs the "Profiles for Claude Code" VS Code extension (skip with -NoVSCode).
  Safe to run again: it is also the update command.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
param(
    [switch]$NoVSCode,
    [switch]$DesktopShortcut
)

$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot

function Write-Step([string]$text) { Write-Host "  > $text" -ForegroundColor Cyan }
function Write-Ok([string]$text)   { Write-Host "    $text" -ForegroundColor Green }
function Write-Warn([string]$text) { Write-Host "    $text" -ForegroundColor Yellow }

Write-Host ''
Write-Host '  Claude Profiles - install' -ForegroundColor White
Write-Host ''

# ----------------------------------------------------------------------------- files
Import-Module (Join-Path $repo 'src\ClaudeProfiles.psm1') -Force
$root = Get-CPRoot
$bin = Join-Path $root 'bin'
Write-Step "Copying scripts to $bin"
New-Item -ItemType Directory -Force -Path $bin | Out-Null
Copy-Item -Path (Join-Path $repo 'src\*') -Destination $bin -Recurse -Force
Get-ChildItem $bin -Recurse -Include *.ps1, *.psm1 | Unblock-File
Write-Ok 'done'

# From now on, use the installed copy (shortcuts must point to bin, not to the repo).
Import-Module (Join-Path $bin 'ClaudeProfiles.psm1') -Force
Import-CPNative

# ----------------------------------------------------------------------------- Claude Desktop
Write-Step 'Looking for Claude Desktop'
$claude = Find-ClaudeDesktop
if ($claude) { Write-Ok "Claude Desktop $($claude.Version) ($($claude.Source)): $($claude.Exe)" }
else { Write-Warn (Get-CPClaudeMissingMessage) }

# ----------------------------------------------------------------------------- manager shortcut
Write-Step 'Creating the "Claude Profiles" shortcut'
$managerIco = Join-Path $bin 'assets\manager.ico'
[ClaudeMultiInstance.IconFactory]::FromPng((Join-Path $bin 'assets\logo.png'), $managerIco)
$loc = Get-CPShortcutLocations
New-Item -ItemType Directory -Force -Path $loc.StartMenu | Out-Null
$targets = @(Join-Path $loc.StartMenu 'Claude Profiles.lnk')
if ($DesktopShortcut) { $targets += Join-Path $loc.Desktop 'Claude Profiles.lnk' }
$shell = New-Object -ComObject WScript.Shell
foreach ($path in $targets) {
    $lnk = $shell.CreateShortcut($path)
    $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $lnk.Arguments = "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$bin\ClaudeProfilesManager.ps1`""
    $lnk.WorkingDirectory = $bin
    $lnk.IconLocation = "$managerIco,0"
    $lnk.WindowStyle = 7
    $lnk.Description = 'Create and launch Claude Desktop profiles'
    $lnk.Save()
    Write-Ok $path
}

# ----------------------------------------------------------------------------- existing profiles
$profiles = @(Get-CPProfiles)
if ($profiles.Count) {
    Write-Step "Refreshing $($profiles.Count) profile(s)"
    foreach ($p in $profiles) {
        Update-CPIcon -Name $p.Name
        Update-CPShortcuts -Name $p.Name
        Write-Ok $p.Name
    }
    [ClaudeMultiInstance.IconFactory]::NotifyShell()   # make Explorer drop its cached copy of the old icons
}

# ----------------------------------------------------------------------------- VS Code extension
if (-not $NoVSCode) {
    Write-Step 'Installing the VS Code extension'
    $code = Get-Command code, code-insiders -ErrorAction SilentlyContinue | Select-Object -First 1
    $dist = Join-Path $repo 'vscode-extension\dist'
    if (Get-Command npx -ErrorAction SilentlyContinue) {
        # Always rebuild, so a git pull also updates the extension.
        Write-Ok 'building the .vsix (npx @vscode/vsce package)'
        New-Item -ItemType Directory -Force -Path $dist | Out-Null
        Get-ChildItem $dist -Filter *.vsix | Remove-Item -Force
        Push-Location (Join-Path $repo 'vscode-extension')
        try {
            $log = cmd /c "npx --yes @vscode/vsce@3 package --out dist\profiles-for-claude-code.vsix 2>&1"
            $buildFailed = $LASTEXITCODE -ne 0
        } finally { Pop-Location }
        if ($buildFailed) {
            Write-Warn 'Building the .vsix failed:'
            $log | Select-Object -Last 15 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
        }
    }
    $vsix = Get-ChildItem $dist -Filter *.vsix -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $code) { Write-Warn 'VS Code CLI ("code") not found: install the .vsix from VS Code (Extensions > ... > Install from VSIX).' }
    elseif (-not $vsix) { Write-Warn 'No .vsix: install Node.js (scoop install nodejs-lts) and run this script again, or get the extension from the GitHub releases.' }
    else {
        # Remove the extension's earlier IDs, so VS Code does not run two switchers.
        foreach ($old in 'aleou.claude-profile-switcher', 'aleou.account-switcher-for-claude-code') {
            cmd /c "`"$($code.Source)`" --uninstall-extension $old >nul 2>&1"
        }
        & $code.Source --install-extension $vsix.FullName --force | Out-Null
        Write-Ok "$($vsix.Name) installed"
    }
}

Write-Host ''
Write-Host '  Done. Open "Claude Profiles" from the Start menu to create your first profile.' -ForegroundColor White
Write-Host ''

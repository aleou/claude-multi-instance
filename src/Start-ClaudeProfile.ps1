#Requires -Version 5.1
<#
.SYNOPSIS
  Starts Claude Desktop with an isolated profile.

.DESCRIPTION
  - Electron data (account, chats, MCP config) go to <root>\<Profile>\desktop  (--user-data-dir)
  - Claude Code started from Desktop uses     <root>\<Profile>\code     (CLAUDE_CONFIG_DIR)
  - The window gets the profile's AppUserModelID and tinted icon, so the taskbar shows it.
  Shortcuts call this script hidden; you rarely need to run it by hand.

.EXAMPLE
  .\Start-ClaudeProfile.ps1 -Profile Work
#>
param(
    [Parameter(Mandatory, Position = 0)][string]$Profile
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ClaudeProfiles.psm1') -Force

function Show-LaunchError([string]$Message) {
    Add-Type -AssemblyName PresentationFramework
    [void][System.Windows.MessageBox]::Show($Message, 'Claude Profiles', 'OK', 'Error')
}

try {
    $claude = Find-ClaudeDesktop
    if (-not $claude) { throw 'Claude Desktop was not found. Install it (scoop install extras/claude) or set "claudeExe" in profiles.json.' }
    $p = Get-CPProfile -Name $Profile
} catch {
    Show-LaunchError $_.Exception.Message
    exit 1
}

if ($p.IsDefault) {
    Start-Process -FilePath $claude.Exe
    return
}

New-Item -ItemType Directory -Force -Path $p.DesktopDir, $p.CodeDir | Out-Null
if (-not (Test-Path $p.IconPath)) { try { Update-CPIcon -Name $p.Name } catch { } }

$env:CLAUDE_CONFIG_DIR = $p.CodeDir   # inherited by Claude Code sessions started from Desktop
Start-Process -FilePath $claude.Exe -ArgumentList "--user-data-dir=`"$($p.DesktopDir)`""

# Tag the window(s) with the profile identity. The main window shows up a few seconds after
# launch, and if the instance was already running Electron just focuses it: poll for a while.
if (-not (Test-Path $p.IconPath)) { return }
Import-CPNative
$relaunch = (Get-CPLauncherCommand -Name $p.Name)
$relaunchCmd = "`"$($relaunch.Exe)`" $($relaunch.Args)"
$deadline = (Get-Date).AddSeconds(90)
$tagged = $false
while ((Get-Date) -lt $deadline) {
    $running = Get-CPRunning
    if ($running.ContainsKey($p.Name)) {
        $pid_ = $running[$p.Name]
        [void][ClaudeMultiInstance.WindowIdentity]::Apply($pid_, $p.AppId, $p.IconPath, $relaunchCmd, "Claude $($p.Name)")
        $ids = [ClaudeMultiInstance.WindowIdentity]::Read($pid_)
        if ($ids.Count -gt 0 -and -not ($ids | Where-Object { $_ -ne $p.AppId })) {
            # Main window is tagged; keep watching briefly for late windows, then stop.
            if ($tagged) { break }
            $tagged = $true
            Start-Sleep -Seconds 5
            continue
        }
    }
    Start-Sleep -Milliseconds 1500
}

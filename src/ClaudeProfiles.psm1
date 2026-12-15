#Requires -Version 5.1
<#
  ClaudeProfiles - core module of claude-multi-instance.

  One Claude Desktop installation, several isolated profiles. Each profile lives in
      <root>\<Name>\desktop   Electron data (account, chats, MCP config)  -> --user-data-dir
      <root>\<Name>\code      Claude Code config + credentials             -> CLAUDE_CONFIG_DIR
      <root>\<Name>\icon.ico  tinted icon used by shortcuts and the taskbar (icon.key: what it was drawn from)
  and <root>\profiles.json lists the profiles. <root> defaults to %LOCALAPPDATA%\ClaudeProfiles.

  The built-in "Default" profile is Claude as installed: %APPDATA%\Claude and ~\.claude.
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:ModuleDir   = $PSScriptRoot
$script:DefaultName = 'Default'
$script:NamePattern = '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'
$script:IconVersion = 3  # bump when IconFactory draws differently, so existing icons are redrawn
$script:Palette = [ordered]@{
    Blue   = '#3B8DE0'
    Green  = '#2FA36B'
    Purple = '#8B5CF6'
    Pink   = '#E0457B'
    Teal   = '#14A3A3'
    Amber  = '#D99A00'
    Red    = '#DC4C3E'
    Indigo = '#5161D6'
}

# --------------------------------------------------------------------------- paths & config

function Get-CPRoot {
    if ($env:CLAUDE_PROFILES_ROOT) { return $env:CLAUDE_PROFILES_ROOT }
    return Join-Path $env:LOCALAPPDATA 'ClaudeProfiles'
}

function Get-CPPalette { $script:Palette }

function Get-CPConfigPath { Join-Path (Get-CPRoot) 'profiles.json' }

function Get-CPConfig {
    $path = Get-CPConfigPath
    $cfg = [pscustomobject]@{ version = 1; claudeExe = $null; iconStyle = 'claude'; profiles = @() }
    if (Test-Path $path) {
        $raw = Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($p in 'claudeExe', 'iconStyle') {
            if ($raw.PSObject.Properties[$p] -and $raw.$p) { $cfg.$p = $raw.$p }
        }
        if ($raw.PSObject.Properties['profiles']) {
            $cfg.profiles = @($raw.profiles | ForEach-Object { [pscustomobject]@{ name = [string]$_.name; color = [string]$_.color } })
        }
    }
    return $cfg
}

function Save-CPConfig([Parameter(Mandatory)]$Config) {
    $root = Get-CPRoot
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    $json = [pscustomobject]@{
        version   = 1
        claudeExe = $Config.claudeExe
        iconStyle = $Config.iconStyle
        profiles  = @($Config.profiles)
    } | ConvertTo-Json -Depth 5
    # UTF-8 without BOM so the VS Code extension (Node) can read it as plain JSON.
    [IO.File]::WriteAllText((Get-CPConfigPath), $json, (New-Object Text.UTF8Encoding $false))
}

# --------------------------------------------------------------------------- Claude Desktop

function Find-ClaudeDesktop {
    <# Returns @{ Exe; Source; Version; Dir } or $null. #>
    $candidates = New-Object System.Collections.Generic.List[object]
    $cfg = Get-CPConfig
    if ($cfg.claudeExe) { $candidates.Add(@($cfg.claudeExe, 'Custom path')) }
    $scoopRoots = @($env:SCOOP, (Join-Path $env:USERPROFILE 'scoop'), $env:SCOOP_GLOBAL, (Join-Path $env:ProgramData 'scoop')) | Where-Object { $_ }
    foreach ($s in $scoopRoots) { $candidates.Add(@((Join-Path $s 'apps\claude\current\claude.exe'), 'Scoop')) }
    $candidates.Add(@((Join-Path $env:LOCALAPPDATA 'AnthropicClaude\claude.exe'), 'Official installer'))

    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath $c[0] -PathType Leaf) {
            $exe = (Resolve-Path -LiteralPath $c[0]).ProviderPath
            $version = (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
            if ($c[1] -eq 'Official installer') {
                # Squirrel stub: the real app lives in app-<version>\
                $latest = Get-ChildItem (Split-Path $exe) -Directory -Filter 'app-*' -ErrorAction SilentlyContinue |
                          Sort-Object { [version]($_.Name -replace '^app-', '') } -Descending | Select-Object -First 1
                if ($latest) { $version = $latest.Name -replace '^app-', '' }
            }
            return [pscustomobject]@{ Exe = $exe; Source = $c[1]; Version = $version; Dir = Split-Path $exe }
        }
    }
    return $null
}

function Get-CPMsixClaude {
    <# Returns the MSIX (packaged) Claude Desktop if installed, else $null. That build cannot be used for profiles. #>
    try {
        Get-AppxPackage -Name 'Claude' -ErrorAction Stop |
            Where-Object { $_.Publisher -like '*Anthropic*' } | Select-Object -First 1
    } catch { $null }
}

function Get-CPClaudeMissingMessage {
    <# Explains why Claude Desktop was not found, and what to do. #>
    $fix = 'Install it with Scoop: scoop bucket add extras; scoop install extras/claude' +
           ' (or set "claudeExe" in profiles.json).'
    $msix = Get-CPMsixClaude
    if ($msix) {
        return "Claude Desktop is installed as an MSIX package ($($msix.Version)), which does not accept the " +
               "--user-data-dir argument profiles need. Uninstall it (Get-AppxPackage *Claude* | Remove-AppxPackage), then $fix"
    }
    return "Claude Desktop was not found. $fix"
}

function Get-CPBaseIconPng {
    <# Path to Claude's app icon as a 256 px PNG (the one the taskbar shows), or $null. It is read out of
       claude.exe once and kept in <root>\cache\, keyed by the exe's size and date. #>
    $claude = Find-ClaudeDesktop
    if (-not $claude) { return $null }
    $exes = @($claude.Exe)
    $exes += Get-ChildItem $claude.Dir -Directory -Filter 'app-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending |
             ForEach-Object { Join-Path $_.FullName 'claude.exe' }
    foreach ($path in $exes) {
        $exe = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
        if (-not $exe) { continue }
        $cacheDir = Join-Path (Get-CPRoot) 'cache'
        $cache = Join-Path $cacheDir ('claude_app_icon-{0}-{1}.png' -f $exe.Length, $exe.LastWriteTimeUtc.Ticks)
        if (Test-Path -LiteralPath $cache) { return $cache }
        $tmp = "$cache.$PID.tmp"
        try {
            Import-CPNative
            New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
            if ([ClaudeMultiInstance.ExeIcon]::ExtractLargestPng($exe.FullName, $tmp)) {
                Move-Item -LiteralPath $tmp -Destination $cache -Force
                Get-ChildItem $cacheDir -Filter 'claude_app_icon-*.png' | Where-Object FullName -ne $cache | Remove-Item -Force -ErrorAction SilentlyContinue
                return $cache
            }
        } catch {
        } finally {
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        }
    }
    return $null
}

# --------------------------------------------------------------------------- native helpers

function Import-CPNative {
    if ('ClaudeMultiInstance.IconFactory' -as [type]) { return }
    Add-Type -AssemblyName System.Drawing
    Add-Type -Path (Join-Path $script:ModuleDir 'ClaudeProfiles.Native.cs') -ReferencedAssemblies System.Drawing
}

# --------------------------------------------------------------------------- profiles

function Get-CPProfile {
    param([Parameter(Mandatory)][string]$Name)
    $root = Get-CPRoot
    if ($Name -eq $script:DefaultName) {
        return [pscustomobject]@{
            Name = $script:DefaultName; Color = '#D97757'; IsDefault = $true
            Dir = $null
            DesktopDir = Join-Path $env:APPDATA 'Claude'
            CodeDir = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $env:USERPROFILE '.claude' }
            IconPath = $null; AppId = $null
        }
    }
    $entry = (Get-CPConfig).profiles | Where-Object { $_.name -eq $Name } | Select-Object -First 1
    if (-not $entry) { throw "Unknown profile '$Name'. Create it first (New-CPProfile)." }
    $dir = Join-Path $root $entry.name
    return [pscustomobject]@{
        Name = $entry.name; Color = $entry.color; IsDefault = $false
        Dir = $dir
        DesktopDir = Join-Path $dir 'desktop'
        CodeDir = Join-Path $dir 'code'
        IconPath = Join-Path $dir 'icon.ico'
        AppId = "ClaudeProfiles.$($entry.name)"
    }
}

function Get-CPProfiles {
    param([switch]$IncludeDefault)
    $list = @()
    if ($IncludeDefault) { $list += Get-CPProfile -Name $script:DefaultName }
    foreach ($p in (Get-CPConfig).profiles) { $list += Get-CPProfile -Name $p.name }
    return $list
}

function Test-CPProfileName {
    param([string]$Name)
    if ([string]::IsNullOrWhiteSpace($Name)) { return 'Enter a name.' }
    if ($Name -notmatch $script:NamePattern) { return 'Use 1-24 letters, digits, "-" or "_" (no spaces).' }
    if ($Name -eq $script:DefaultName) { return '"Default" is reserved.' }
    if ((Get-CPConfig).profiles | Where-Object { $_.name -eq $Name }) { return "A profile named '$Name' already exists." }
    return $null
}

function New-CPProfile {
    param(
        [Parameter(Mandatory)][string]$Name,
        [string]$Color = '#3B8DE0',
        [switch]$CreateShortcuts
    )
    $problem = Test-CPProfileName $Name
    if ($problem) { throw $problem }
    if ($Color -notmatch '^#[0-9A-Fa-f]{6}$') { throw "Color must look like #3B8DE0." }
    $cfg = Get-CPConfig
    $cfg.profiles = @($cfg.profiles) + [pscustomobject]@{ name = $Name; color = $Color }
    Save-CPConfig $cfg
    $p = Get-CPProfile -Name $Name
    New-Item -ItemType Directory -Force -Path $p.DesktopDir, $p.CodeDir | Out-Null
    Update-CPIcon -Name $Name
    if ($CreateShortcuts) { New-CPShortcut -Name $Name -Desktop -StartMenu }
    return $p
}

function Set-CPProfileColor {
    param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$Color)
    if ($Color -notmatch '^#[0-9A-Fa-f]{6}$') { throw "Color must look like #3B8DE0." }
    $cfg = Get-CPConfig
    $entry = $cfg.profiles | Where-Object { $_.name -eq $Name } | Select-Object -First 1
    if (-not $entry) { throw "Unknown profile '$Name'." }
    $entry.color = $Color
    Save-CPConfig $cfg
    Update-CPIcon -Name $Name
    Update-CPShortcuts -Name $Name
}

function Remove-CPProfile {
    param([Parameter(Mandatory)][string]$Name, [switch]$DeleteData)
    $p = Get-CPProfile -Name $Name
    if ($p.IsDefault) { throw 'The Default profile cannot be removed.' }
    if ((Get-CPRunning).ContainsKey($Name)) { throw "Close Claude ($Name) first." }
    Remove-CPShortcuts -Name $Name
    $cfg = Get-CPConfig
    $cfg.profiles = @($cfg.profiles | Where-Object { $_.name -ne $Name })
    Save-CPConfig $cfg
    if ($DeleteData -and (Test-Path $p.Dir)) { Remove-Item -LiteralPath $p.Dir -Recurse -Force }
}

function Get-CPIconSource {
    <# What a profile's icon is drawn from: the base PNG ($null for a letter tile) and a key that changes
       whenever the icon must be redrawn (new Claude icon, new color, new style, new drawing code). #>
    param([Parameter(Mandatory)]$InputProfile)
    $base = if ((Get-CPConfig).iconStyle -eq 'letter') { $null } else { Get-CPBaseIconPng }
    $baseKey = if ($base) { Split-Path $base -Leaf } else { 'letter' }   # the cache name changes with claude.exe
    [pscustomobject]@{ Base = $base; Key = "$($script:IconVersion)|$($InputProfile.Color)|$baseKey" }
}

function Update-CPIcon {
    param([Parameter(Mandatory)][string]$Name)
    $p = Get-CPProfile -Name $Name
    if ($p.IsDefault) { return }
    Import-CPNative
    New-Item -ItemType Directory -Force -Path $p.Dir | Out-Null
    $source = Get-CPIconSource $p
    $tmp = "$($p.IconPath).tmp"
    [ClaudeMultiInstance.IconFactory]::Create($source.Base, $p.Color, $p.Name, $tmp, (Join-Path $p.Dir 'icon.png'))
    [IO.File]::Copy($tmp, $p.IconPath, $true)   # icon.ico may be held open by Explorer: copy over, then drop tmp
    [IO.File]::Delete($tmp)
    [IO.File]::WriteAllText((Join-Path $p.Dir 'icon.key'), $source.Key)
}

function Test-CPIconCurrent {
    <# $true when the profile's icon exists and was drawn from what Get-CPIconSource gives today. #>
    param([Parameter(Mandatory)][string]$Name)
    $p = Get-CPProfile -Name $Name
    if ($p.IsDefault) { return $true }
    $keyFile = Join-Path $p.Dir 'icon.key'
    if (-not (Test-Path -LiteralPath $p.IconPath) -or -not (Test-Path -LiteralPath $keyFile)) { return $false }
    return [IO.File]::ReadAllText($keyFile) -eq (Get-CPIconSource $p).Key
}

function Sync-CPIcons {
    <# Redraws the icons that are out of date (Claude updated its icon, or a newer version of this tool
       draws them differently) and rewrites those profiles' shortcuts. Returns the profiles refreshed. #>
    param([string[]]$Name)
    $names = if ($Name) { $Name } else { @((Get-CPConfig).profiles | ForEach-Object name) }
    $done = @()
    foreach ($n in $names) {
        if (Test-CPIconCurrent -Name $n) { continue }
        Update-CPIcon -Name $n
        Update-CPShortcuts -Name $n
        $done += $n
    }
    if ($done) { [ClaudeMultiInstance.IconFactory]::NotifyShell() }
    return $done
}

function Get-CPSignInState {
    <# Best-effort, file-based: tells whether each side has been used / signed in. #>
    param([Parameter(Mandatory)]$InputProfile)
    [pscustomobject]@{
        Desktop = Test-Path (Join-Path $InputProfile.DesktopDir 'Local Storage')
        Code    = Test-Path (Join-Path $InputProfile.CodeDir '.credentials.json')
    }
}

# --------------------------------------------------------------------------- running instances

function Get-CPRunning {
    <# Hashtable profile name -> main process id, for Claude Desktop instances started from any profile. #>
    $result = @{}
    $root = (Get-CPRoot).TrimEnd('\')
    $procs = Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue |
             Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and $_.ExecutablePath -and
                            (Test-Path (Join-Path (Split-Path $_.ExecutablePath) 'resources\app.asar')) }
    $names = @((Get-CPConfig).profiles | ForEach-Object name)
    foreach ($proc in $procs) {
        $m = [regex]::Match($proc.CommandLine, '--user-data-dir="?([^"]+?)"?(\s|$)')
        if (-not $m.Success) { $result[$script:DefaultName] = [int]$proc.ProcessId; continue }
        $dataDir = $m.Groups[1].Value.TrimEnd('\')
        foreach ($n in $names) {
            if ($dataDir -ieq (Join-Path (Join-Path $root $n) 'desktop')) { $result[$n] = [int]$proc.ProcessId }
        }
    }
    return $result
}

function Get-CPLauncherCommand {
    param([Parameter(Mandatory)][string]$Name)
    $launcher = Join-Path $script:ModuleDir 'Start-ClaudeProfile.ps1'
    return @{
        Exe  = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        Args = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcher`" -Profile $Name"
    }
}

function Start-CPProfile {
    <# Starts the launcher in a hidden PowerShell so the caller (e.g. the GUI) is not blocked. #>
    param([Parameter(Mandatory)][string]$Name)
    $null = Get-CPProfile -Name $Name
    $cmd = Get-CPLauncherCommand -Name $Name
    Start-Process -FilePath $cmd.Exe -ArgumentList $cmd.Args -WindowStyle Hidden
}

# --------------------------------------------------------------------------- shortcuts

function Get-CPShortcutLocations {
    [pscustomobject]@{
        Desktop   = [Environment]::GetFolderPath('Desktop')
        StartMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Claude Profiles'
        Taskbar   = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
    }
}

function Write-CPShortcut {
    param([string]$Path, [string]$Name)
    $p = Get-CPProfile -Name $Name
    $cmd = Get-CPLauncherCommand -Name $Name
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($Path)
    $lnk.TargetPath = $cmd.Exe
    $lnk.Arguments = $cmd.Args
    $lnk.WorkingDirectory = $p.Dir
    $lnk.IconLocation = "$($p.IconPath),0"
    $lnk.WindowStyle = 7
    $lnk.Description = "Claude Desktop - $Name profile"
    $lnk.Save()
    Import-CPNative
    [ClaudeMultiInstance.ShortcutIdentity]::SetAppId($Path, $p.AppId)
}

function New-CPShortcut {
    param([Parameter(Mandatory)][string]$Name, [switch]$Desktop, [switch]$StartMenu)
    $p = Get-CPProfile -Name $Name
    if ($p.IsDefault) { throw 'Use the regular Claude shortcut for the Default profile.' }
    if (-not (Test-Path $p.IconPath)) { Update-CPIcon -Name $Name }
    $loc = Get-CPShortcutLocations
    $made = @()
    if ($Desktop)   { $made += Join-Path $loc.Desktop "Claude $Name.lnk" }
    if ($StartMenu) { New-Item -ItemType Directory -Force -Path $loc.StartMenu | Out-Null; $made += Join-Path $loc.StartMenu "Claude $Name.lnk" }
    foreach ($path in $made) { Write-CPShortcut -Path $path -Name $Name }
    Update-CPShortcuts -Name $Name
    return $made
}

function Find-CPShortcuts {
    <# All .lnk files (desktop, Start menu, pinned taskbar) tagged with the profile's AppUserModelID. #>
    param([Parameter(Mandatory)][string]$Name)
    $p = Get-CPProfile -Name $Name
    Import-CPNative
    $loc = Get-CPShortcutLocations
    $files = @()
    foreach ($dir in $loc.Desktop, $loc.StartMenu, $loc.Taskbar, [Environment]::GetFolderPath('Programs')) {
        if (Test-Path $dir) { $files += Get-ChildItem $dir -Filter '*.lnk' -File -ErrorAction SilentlyContinue }
    }
    foreach ($f in ($files | Sort-Object FullName -Unique)) {
        try { if ([ClaudeMultiInstance.ShortcutIdentity]::GetAppId($f.FullName) -eq $p.AppId) { $f.FullName } } catch { }
    }
}

function Update-CPShortcuts {
    <# Rewrites every shortcut of the profile (pinned ones included) so they point to the current launcher and icon. #>
    param([Parameter(Mandatory)][string]$Name)
    foreach ($path in (Find-CPShortcuts -Name $Name)) { Write-CPShortcut -Path $path -Name $Name }
}

function Remove-CPShortcuts {
    param([Parameter(Mandatory)][string]$Name)
    foreach ($path in (Find-CPShortcuts -Name $Name)) { Remove-Item -LiteralPath $path -Force }
}

Export-ModuleMember -Function *-CP*, Find-ClaudeDesktop

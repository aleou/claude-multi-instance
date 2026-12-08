<p align="center">
  <img src="src/assets/logo.png" width="96" alt="">
</p>

<h1 align="center">claude-multi-instance</h1>

<p align="center">
  Run several Claude accounts side by side on Windows: work, personal, a client…<br>
  Each profile gets its own <b>Claude Desktop</b> window, its own <b>colored icon</b>, and its own <b>Claude Code</b> login in VS Code.
</p>

<p align="center">
  <img src="docs/screenshots/manager.png" width="560" alt="Claude Profiles manager">
</p>

---

## Why

Claude only lets you switch accounts in the app when they share the same email address.
If your work account (company email) and your personal account (personal email) are separate,
you have to sign out and in again, or juggle browser profiles.

claude-multi-instance runs **one Claude Desktop installation with several isolated data folders**, so both accounts stay signed in at the same time.

## Features

- **Claude Profiles manager**: a small Windows app to create, launch, recolor and delete profiles.
- **Isolated profiles**: each one has its own sign-in, chats, MCP servers (`claude_desktop_config.json`) and Claude Code settings.
- **Colored icons**: the Claude icon is tinted with the profile color, on the shortcut *and* on the running window in the taskbar.
- **Claude Profile Switcher for VS Code**: a status bar item that switches the Claude Code extension (and the `claude` CLI in the terminal) to another account in one click.
- **Survives updates**: profiles live outside the install folder, so `scoop update claude` updates every profile at once.
- **No credentials handled**: logins are written by Claude itself into each profile folder. Nothing is copied, uploaded or stored by this project.

## How it works

Claude Desktop is an Electron app, and Electron accepts `--user-data-dir`. Claude Code reads its config from `CLAUDE_CONFIG_DIR`.
A profile is just a folder for each:

```
%LOCALAPPDATA%\ClaudeProfiles\
├── profiles.json        list of profiles (name + color)
├── bin\                 installed scripts
└── Work\
    ├── desktop\         Claude Desktop data   → claude.exe --user-data-dir="...\Work\desktop"
    ├── code\            Claude Code data      → CLAUDE_CONFIG_DIR="...\Work\code"
    └── icon.ico         tinted icon
```

The launcher also gives the window its own [AppUserModelID](https://learn.microsoft.com/windows/win32/shell/appids),
which is how Windows decides which icon and taskbar button a window belongs to.

The **Default** profile is Claude as installed (`%APPDATA%\Claude` and `~\.claude`): your existing setup keeps working unchanged.

## Requirements

- Windows 10 or 11, Windows PowerShell 5.1 (built in)
- Claude Desktop installed with [Scoop](https://scoop.sh) (recommended), or with the legacy per-user installer
- Optional: VS Code with the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), and Node.js to build the extension from source

> [!IMPORTANT]
> **The MSIX version of Claude Desktop is not supported**: it does not accept the `--user-data-dir` argument that profiles rely on.
> The download on claude.ai and the Microsoft Store may install the MSIX version, so check before you start (next section).
> Cowork requires the MSIX version, so Cowork is not available in profiles.

## Install

### 1. Install Claude Desktop with Scoop

```powershell
# Scoop itself, if you don't have it yet
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression

# Claude Desktop
scoop bucket add extras
scoop install extras/claude
```

Already have Claude Desktop? Check which version it is:

```powershell
Test-Path "$env:LOCALAPPDATA\AnthropicClaude\claude.exe"   # True: legacy installer, works as is
Get-AppxPackage *Claude*                                    # lists a package: MSIX, not supported
```

If it is the MSIX version, replace it with the Scoop one:

```powershell
# Optional: keep your MCP servers config
Copy-Item "$env:LOCALAPPDATA\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Roaming\Claude\claude_desktop_config.json" "$HOME\claude_desktop_config.json"

Get-AppxPackage *Claude* | Remove-AppxPackage   # close Claude first, tray icon included
scoop install extras/claude

# Put the config back (start Claude once before, then close it)
Copy-Item "$HOME\claude_desktop_config.json" "$env:APPDATA\Claude\"
```

Your chats are stored in your account, so nothing is lost.

### 2. Install claude-multi-instance

```powershell
git clone https://github.com/aleou/claude-multi-instance.git
cd claude-multi-instance
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Options: `-DesktopShortcut` adds the manager to the desktop, `-NoVSCode` skips the VS Code extension.

Run `install.ps1` again after a `git pull` to update.

## Usage

### Create a profile

1. Open **Claude Profiles** from the Start menu.
2. Type a name (`Work`), pick a color, click **Create profile**.
   A `Claude Work` shortcut with the tinted icon appears on the desktop and in the Start menu.
3. Pin it: right-click the desktop shortcut → *Show more options* → *Pin to taskbar*.

### Sign in (first time only)

1. **Close every Claude window** (check the tray icon too).
2. Launch the new profile and sign in with the account you want.
3. Done: from now on, open as many profiles as you like at the same time.

> Why close the others? Sign-in comes back to the app through the `claude://` link, and Windows sends it to the instance that is already running.
> If it still goes to the wrong window, use the "sign in with email link" option.

### Switch accounts in VS Code

Click **Claude: Default** in the status bar and pick a profile. The window reloads and the Claude Code panel uses the other account.
The first time, run `/login` in Claude Code.

<!-- screenshot: docs/screenshots/vscode-switch.png -->

New integrated terminals follow too, so `claude` in the terminal uses the same account.
A profile is one account everywhere: Claude Desktop `Work`, the VS Code panel and the terminal share `Work\code`.

### Command line

The manager is optional. Everything is in a PowerShell module:

```powershell
Import-Module "$env:LOCALAPPDATA\ClaudeProfiles\bin\ClaudeProfiles.psm1"

New-CPProfile -Name Work -Color '#3B8DE0' -CreateShortcuts
Start-CPProfile -Name Work
Set-CPProfileColor -Name Work -Color '#2FA36B'
Get-CPProfiles -IncludeDefault
Remove-CPProfile -Name Work            # add -DeleteData to delete sign-ins and chats
```

## Updating Claude

```powershell
scoop update claude
```

Close every Claude window first. Profiles, sign-ins and icons are kept, since they live outside the Scoop folder,
and shortcuts point to Scoop's `current` folder.

## Uninstall

In VS Code, switch back to **Default** first. Then:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1             # keeps your profiles
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 -RemoveData # deletes them too
```

## Troubleshooting

| Problem | Fix |
|---|---|
| Sign-in lands in the wrong window | Close all Claude windows, open only the profile you are signing in to. |
| The taskbar icon is the regular orange one for a few seconds | Normal: the launcher tags the window once it appears. |
| The taskbar still shows the orange icon | Unpin and re-pin the profile shortcut, then relaunch from it. Profiles must be launched from their shortcut or the manager. |
| The icon in the notification area (tray) is the regular one | Known limitation: Claude draws it itself, and Windows does not let another program change it. |
| A pinned shortcut stopped working after an update | It pointed to a versioned folder. Re-run `install.ps1`, or pin the shortcut made by the manager. |
| "MSIX Claude Desktop is not supported" | Replace it with the Scoop version, see [Install](#1-install-claude-desktop-with-scoop). |
| "Claude Desktop not found" | Install it with Scoop, or set `"claudeExe": "C:\\path\\to\\claude.exe"` in `profiles.json`. |
| The VS Code extension is not installed | `install.ps1` needs Node.js (`scoop install nodejs-lts`) and the `code` command, and prints the build error if packaging fails. Or install the `.vsix` from the [releases](https://github.com/aleou/claude-multi-instance/releases). |
| Claude Code in an external terminal uses the wrong account | Set `CLAUDE_CONFIG_DIR` to the profile's `code` folder in that terminal. |

## Security

- Each profile folder contains sign-in tokens, like `%APPDATA%\Claude` and `~\.claude` do. Don't share or commit them.
- This project never reads, copies or sends credentials. It only chooses *which folder* Claude uses.
- Everything is installed per user, in `%LOCALAPPDATA%\ClaudeProfiles`. No admin rights, no registry changes.

## Caveats

This relies on standard Electron and Claude Code behavior (`--user-data-dir`, `CLAUDE_CONFIG_DIR`), not on an official multi-account feature.
A future Claude release could change it. If that happens, the Default profile keeps working as usual.

## Contributing

Issues and pull requests are welcome. Project layout:

```
src/
  ClaudeProfiles.psm1         core module (profiles, detection, shortcuts)
  ClaudeProfiles.Native.cs    taskbar identity + icon generation (compiled at runtime)
  Start-ClaudeProfile.ps1     launcher used by the shortcuts
  ClaudeProfilesManager.ps1   the WPF manager (-Demo -Screenshot file.png renders the README screenshot)
vscode-extension/             Claude Profile Switcher (plain JavaScript, no dependencies)
install.ps1 / uninstall.ps1
```

Try your changes without installing: double-click `Launch.cmd` (runs the manager straight from `src\`).

Build the extension:

```powershell
cd vscode-extension
mkdir dist -Force
npx @vscode/vsce package --out dist\claude-profile-switcher.vsix
code --install-extension dist\claude-profile-switcher.vsix --force
```

CI builds the extension and checks the PowerShell scripts on every pull request.
To release, bump `version` in `vscode-extension/package.json`, add a line to its `CHANGELOG.md`, then push a matching tag (`git tag v0.2.0; git push origin v0.2.0`).
The release workflow attaches the `.vsix` to a GitHub release, and publishes it to the VS Code Marketplace and Open VSX when the `VSCE_PAT` / `OVSX_PAT` secrets are set.

## License

[MIT](LICENSE)

Not affiliated with or endorsed by Anthropic. "Claude" is a trademark of Anthropic, PBC.
The tinted icons are generated locally from your own Claude installation; no Anthropic artwork is distributed with this project.

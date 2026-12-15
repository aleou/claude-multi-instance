<p align="center">
  <img src="src/assets/logo.png" width="88" alt="">
</p>

<h1 align="center">claude-multi-instance</h1>

<p align="center">
  <b>Several Claude accounts, signed in at the same time, on Windows.</b><br>
  One profile per account, each with its own Claude Desktop window, colored icon and Claude Code login.
</p>

<p align="center">
  <a href="https://github.com/aleou/claude-multi-instance/actions/workflows/ci.yml"><img src="https://github.com/aleou/claude-multi-instance/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D4" alt="Windows 10 | 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
</p>

<p align="center">
  <img src="docs/screenshots/manager.png" width="520" alt="The Claude Profiles manager">
</p>

## Why

Claude Desktop only switches between accounts that share an email address.
If your work and personal accounts use different emails, you sign out and back in all day.
claude-multi-instance gives each account its own profile, so they all stay signed in.

## Features

- **One profile per account**: separate sign-in, chats, MCP servers and Claude Code settings.
- **Side by side**: open as many profiles as you like at once.
- **Colored icons**: each profile gets Claude's icon in its own color, on the shortcut and in the taskbar. Icons follow Claude updates on their own.
- **VS Code switcher**: switch the Claude Code panel and the `claude` CLI to another account in one click.
- **Survives updates**: profiles live outside the install folder, so updating Claude updates them all.
- **No credentials handled**: Claude writes the logins itself. Nothing is copied, stored or sent.

## Quick start

**1. Install Claude Desktop with [Scoop](https://scoop.sh)**

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser   # once
Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression           # if you don't have Scoop
scoop bucket add extras
scoop install extras/claude
```

> [!IMPORTANT]
> The **MSIX** build of Claude Desktop (Microsoft Store, and possibly the claude.ai download) cannot run profiles.
> Already have Claude installed? Run `Get-AppxPackage *Claude*`: if it lists a package, see [Replacing the MSIX build](#replacing-the-msix-build).

**2. Install claude-multi-instance**

```powershell
git clone https://github.com/aleou/claude-multi-instance.git
cd claude-multi-instance
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**3. Open Claude Profiles** from the Start menu, then create your first profile.

## Usage

**Create a profile**: type a name, pick a color, click **Create profile**.
A `Claude <name>` shortcut appears on the desktop and in the Start menu. Pin it to the taskbar.

**Sign in, the first time only**: close every Claude window (tray icon included), launch the new profile and sign in.
After that, open profiles in any order. Sign-in comes back through a `claude://` link, which Windows sends to the window already running.

**Switch accounts in VS Code**: click **Claude: Default** in the status bar and pick a profile.
The window reloads on that account. The first time, run `/login` in Claude Code. New terminals follow, so `claude` uses the same account.
In a Remote SSH, WSL or container window, profiles belong to the remote machine: install the extension there too. See [the extension README](vscode-extension/README.md#remote-windows-ssh-wsl-containers).

<details>
<summary><b>Command line</b></summary>

Everything the manager does is available from PowerShell:

```powershell
Import-Module "$env:LOCALAPPDATA\ClaudeProfiles\bin\ClaudeProfiles.psm1"

New-CPProfile -Name Work -Color '#3B8DE0' -CreateShortcuts
Start-CPProfile -Name Work
Set-CPProfileColor -Name Work -Color '#2FA36B'
Get-CPProfiles -IncludeDefault
Remove-CPProfile -Name Work    # -DeleteData also deletes sign-ins and chats
```
</details>

## Update and uninstall

| | |
|---|---|
| Update Claude | `scoop update claude`, with every Claude window closed. Profiles are kept. |
| Update this project | `git pull`, then run `install.ps1` again. |
| Uninstall | Switch VS Code back to **Default**, then run `uninstall.ps1`. Add `-RemoveData` to also delete the profiles. |

## How it works

Claude Desktop is an Electron app, so it accepts `--user-data-dir`. Claude Code reads its config from `CLAUDE_CONFIG_DIR`.
A profile is one folder for each:

```
%LOCALAPPDATA%\ClaudeProfiles\
├── profiles.json     profile names and colors
└── Work\
    ├── desktop\      claude.exe --user-data-dir="...\Work\desktop"
    ├── code\         CLAUDE_CONFIG_DIR="...\Work\code"
    └── icon.ico
```

Each window also gets its own [AppUserModelID](https://learn.microsoft.com/windows/win32/shell/appids), which is how Windows picks its taskbar icon.
The **Default** profile is your regular install (`%APPDATA%\Claude` and `~\.claude`), left unchanged.

These are standard Electron and Claude Code options, not an official multi-account feature, so a future Claude release could break them.
The Default profile would keep working.

## Replacing the MSIX build

The MSIX build ignores `--user-data-dir`, so it cannot run profiles. Replace it with the Scoop build. Your chats are kept, since they live in your account.

```powershell
# 1. Optional: back up your MCP servers config
Copy-Item "$env:LOCALAPPDATA\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json" $HOME

# 2. Close Claude (tray icon included), then swap the builds
Get-AppxPackage *Claude* | Remove-AppxPackage
scoop install extras/claude

# 3. Start Claude once, close it, then restore the config
Copy-Item "$HOME\claude_desktop_config.json" "$env:APPDATA\Claude\"
```

Cowork needs the MSIX build, so it is not available with this project.

## Troubleshooting

<details>
<summary>Show common problems</summary>

| Problem | Fix |
|---|---|
| Sign-in lands in the wrong window | Close all Claude windows and open only the profile you are signing in to. Or use the "sign in with email link" option. |
| "MSIX Claude Desktop is not supported" | See [Replacing the MSIX build](#replacing-the-msix-build). |
| "Claude Desktop not found" | Install it with Scoop, or set `"claudeExe": "C:\\path\\to\\claude.exe"` in `profiles.json`. |
| The taskbar shows the orange icon | Unpin and re-pin the profile shortcut, then launch from it. Profiles must start from their shortcut or the manager. |
| The tray icon is the regular one | Known limitation: Claude draws it, and Windows does not let other programs change it. |
| A pinned shortcut broke after an update | Run `install.ps1` again, or pin the shortcut created by the manager. |
| The VS Code extension is missing | `install.ps1` needs Node.js (`scoop install nodejs-lts`) and the `code` command, and prints the error if the build fails. You can also install the `.vsix` from the [releases](https://github.com/aleou/claude-multi-instance/releases). |
| `claude` in an external terminal uses the wrong account | Set `CLAUDE_CONFIG_DIR` to the profile's `code` folder in that terminal. |
| In a remote window the status bar shows **Claude: local only** | Install the extension on the remote machine too (Extensions view, *Install in SSH: …*), then reload. |
</details>

## Security

- Profile folders hold sign-in tokens, like `%APPDATA%\Claude` and `~\.claude`. Don't share or commit them.
- This project never reads, copies or sends credentials: it only tells Claude which folder to use.
- Everything installs per user in `%LOCALAPPDATA%\ClaudeProfiles`. No admin rights, no registry changes.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the project layout and how to build and release.

## License

[MIT](LICENSE). Not affiliated with or endorsed by Anthropic. "Claude" is a trademark of Anthropic, PBC.
Tinted icons are generated locally from your own Claude installation. No Anthropic artwork ships with this project.

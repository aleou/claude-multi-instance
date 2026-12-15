# Profiles for Claude Code

Use several Claude accounts (work, personal, a client…) with the **Claude Code** extension, and switch between them in one click from the status bar.

<!-- screenshot: docs/screenshots/vscode-switch.png -->

## How it works

Claude Code keeps its login, settings and history in one folder: `CLAUDE_CONFIG_DIR` (`~/.claude` by default).
Each profile gets its own folder, and switching profile:

1. sets `CLAUDE_CONFIG_DIR` in the Claude Code setting `claudeCode.environmentVariables`;
2. sets it for new integrated terminals too, so the `claude` CLI follows (optional);
3. reloads the window, so the Claude Code panel restarts with the other account.

The first time you use a profile, run `/login` in Claude Code with the right account. After that, every switch is instant.
The status bar tooltip and the profile list show the account each profile is signed in with (email and organization).

**This extension never reads, copies or stores your credentials.** Claude Code writes the login into the profile's own folder, like it normally does in `~/.claude`.
To show the account, the extension reads only the email and organization that Claude Code keeps in `.claude.json`, never the tokens.
It does not bundle or modify the Claude Code extension, which keeps updating on its own.

## Remote windows (SSH, WSL, containers)

In a remote window, Claude Code runs on the remote machine, with that machine's `~/.claude`. So the extension runs there too:

- profiles are the remote machine's own (`~/.claude-profiles` there), and you sign in once per profile on each machine;
- switching writes the remote machine's Remote settings, which are the ones Claude Code reads there. Your local profile does not change;
- the status bar shows the profile and the account **of the remote machine**, with its name in the tooltip.

Install the extension on the remote machine too: VS Code offers *Install in SSH: …* in the Extensions view.
If it is installed only locally, the status bar shows **Claude: local only**, because it cannot see or change the remote account.

Sign-ins are not copied to remote machines on purpose: a copied login token would be refreshed from two places, which signs one of them out, and it would leave your tokens on the server.

**WSL: use the Windows profiles.** Turn on `claudeProfiles.wsl.useWindowsProfiles` to use the Windows profiles from WSL, through `/mnt/c`. They have the same accounts and sign-ins, so you don't need `/login` in WSL.
The trade-off is speed: history and sessions live on the Windows drive. The **Default** profile stays the distribution's own `~/.claude`.

## Commands

| Command | |
|---|---|
| `Claude Profiles: Switch Profile` | Pick the account (also: click the status bar item) |
| `Claude Profiles: New Profile` | Create a profile (name + color) |
| `Claude Profiles: Open Profiles Folder` | Open the folder that holds the profiles |

## Settings

| Setting | Default | |
|---|---|---|
| `claudeProfiles.root` | *(empty)* | Profiles folder on this machine. Empty: `%LOCALAPPDATA%\ClaudeProfiles` on Windows, `~/.claude-profiles` elsewhere |
| `claudeProfiles.applyToTerminal` | `true` | Also set `CLAUDE_CONFIG_DIR` for new integrated terminals |
| `claudeProfiles.afterSwitch` | `reload` | `reload`, `ask` or `nothing` |
| `claudeProfiles.wsl.useWindowsProfiles` | `false` | In WSL, use the Windows profiles and sign-ins |

## Works with Claude Desktop profiles

This extension is part of [claude-multi-instance](https://github.com/aleou/claude-multi-instance), which also runs several **Claude Desktop** accounts side by side on Windows.
Both share the same `profiles.json`, so a profile is one account everywhere: Desktop, the Claude Code panel and the terminal.

## Notes

- Switching ends the Claude Code conversation in progress (each profile has its own history).
- The **Default** profile is your regular `~/.claude`.
- On macOS, Claude Code keeps the login in the Keychain: the extension goes by the account details instead.

Not affiliated with or endorsed by Anthropic. "Claude" is a trademark of Anthropic, PBC.

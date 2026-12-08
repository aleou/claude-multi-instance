# Account Switcher for Claude Code

Use several Claude accounts (work, personal, a client…) with the **Claude Code** extension, and switch between them in one click from the status bar.

<!-- screenshot: docs/screenshots/vscode-switch.png -->

## How it works

Claude Code keeps its login, settings and history in one folder: `CLAUDE_CONFIG_DIR` (`~/.claude` by default).
Each profile gets its own folder, and switching profile:

1. sets `CLAUDE_CONFIG_DIR` in the Claude Code setting `claudeCode.environmentVariables`;
2. sets it for new integrated terminals too, so the `claude` CLI follows (optional);
3. reloads the window, so the Claude Code panel restarts with the other account.

The first time you use a profile, run `/login` in Claude Code with the right account. After that, every switch is instant.

**This extension never reads, copies or stores your credentials.** Claude Code writes the login into the profile's own folder, like it normally does in `~/.claude`.
It does not bundle or modify the Claude Code extension, which keeps updating on its own.

## Commands

| Command | |
|---|---|
| `Claude Profiles: Switch Profile` | Pick the account (also: click the status bar item) |
| `Claude Profiles: New Profile` | Create a profile (name + color) |
| `Claude Profiles: Open Profiles Folder` | Open the folder that holds the profiles |

## Settings

| Setting | Default | |
|---|---|---|
| `claudeProfiles.root` | *(empty)* | Profiles folder. Empty: `%LOCALAPPDATA%\ClaudeProfiles` on Windows, `~/.claude-profiles` elsewhere |
| `claudeProfiles.applyToTerminal` | `true` | Also set `CLAUDE_CONFIG_DIR` for new integrated terminals |
| `claudeProfiles.afterSwitch` | `reload` | `reload`, `ask` or `nothing` |

## Works with Claude Desktop profiles

This extension is part of [claude-multi-instance](https://github.com/aleou/claude-multi-instance), which also runs several **Claude Desktop** accounts side by side on Windows.
Both share the same `profiles.json`, so a profile is one account everywhere: Desktop, the Claude Code panel and the terminal.

## Notes

- Switching ends the Claude Code conversation in progress (each profile has its own history).
- The **Default** profile is your regular `~/.claude`.
- On macOS, Claude Code keeps the login in the Keychain, so the "signed in" hint is not shown.

Not affiliated with or endorsed by Anthropic. "Claude" is a trademark of Anthropic, PBC.

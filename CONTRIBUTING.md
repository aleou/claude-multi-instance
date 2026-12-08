# Contributing

Thanks for helping. Bug reports, fixes and ideas are all welcome.
For a bug, please use the issue template: it asks how Claude Desktop is installed, which explains most problems.

## Project layout

```
src/
  ClaudeProfiles.psm1         core module: profiles, Claude detection, shortcuts
  ClaudeProfiles.Native.cs    taskbar identity and icon generation, compiled at runtime
  Start-ClaudeProfile.ps1     launcher used by the profile shortcuts
  ClaudeProfilesManager.ps1   the WPF manager
  assets/
vscode-extension/             the VS Code switcher, plain JavaScript, no dependencies
install.ps1 / uninstall.ps1
Launch.cmd                    runs the manager from src\ without installing
```

Everything targets Windows PowerShell 5.1, which ships with Windows. Don't use PowerShell 7-only syntax.

## Try a change

- **Manager**: double-click `Launch.cmd`. It runs straight from `src\`.
  Profile shortcuts created this way point to the repository, so run `install.ps1` when you are done.
- **README screenshot**: `src\ClaudeProfilesManager.ps1 -Demo -Screenshot docs\screenshots\manager.png` renders it with sample profiles.
- **Extension**:

  ```powershell
  cd vscode-extension
  mkdir dist -Force
  npx @vscode/vsce package --out dist\account-switcher-for-claude-code.vsix
  code --install-extension dist\account-switcher-for-claude-code.vsix --force
  ```

  Then reload VS Code (*Developer: Reload Window*).

## Pull requests

CI packages the extension and checks every PowerShell script (parse, PSScriptAnalyzer errors, native code compile).
Please describe what you tested, and how Claude Desktop is installed on the machine you tested on.

## Releasing the extension

Releases are automatic. Every push to `main` that changes `vscode-extension/`:

1. picks the next version: the patch after the latest `v*` tag (`v0.1.3` -> `v0.1.4`);
2. adds the commit messages since that tag to the changelog;
3. creates the tag and a GitHub release with the `.vsix`;
4. publishes to the VS Code Marketplace and Open VSX, when the `VSCE_PAT` / `OVSX_PAT` repository secrets are set.

For a minor or major release, raise `version` in `vscode-extension/package.json` (for example to `0.2.0`) in your pull request.
A version higher than the latest tag is used as is. Write clear commit messages: they become the release notes.

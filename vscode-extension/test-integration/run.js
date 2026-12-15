// Runs the extension inside a real, isolated VS Code (its own user data and extensions folders)
// and checks what it writes. Local window only: VS Code cannot open a remote window in a test.
//
//   node test-integration/run.js [path to Code executable]
//
// Claude Code itself is not loaded: a stub extension declares `claudeCode.environmentVariables`
// with the same machine scope, so VS Code accepts and stores the setting like it does for real.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function findCode() {
  if (process.argv[2]) return process.argv[2];
  if (process.env.VSCODE_EXECUTABLE) return process.env.VSCODE_EXECUTABLE;
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe');
  if (process.platform === 'darwin') return '/Applications/Visual Studio Code.app/Contents/MacOS/Electron';
  return '/usr/share/code/code';
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-profiles-it-'));
const userData = path.join(work, 'user-data');
const extensions = path.join(work, 'extensions');
const root = path.join(work, 'profiles');
const workDir = path.join(root, 'Work', 'code');

// Profiles folder with one profile, signed in, with account details.
fs.mkdirSync(workDir, { recursive: true });
fs.writeFileSync(path.join(root, 'profiles.json'), JSON.stringify({ version: 1, profiles: [{ name: 'Work', color: '#2FA36B' }] }));
fs.writeFileSync(path.join(workDir, '.credentials.json'), '{"note":"fake, never read by the extension"}');
fs.writeFileSync(path.join(workDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'someone@example.com', organizationName: 'Example Org' } }));

// Stub of the Claude Code setting.
const stub = path.join(extensions, 'test.claude-code-settings-stub-0.0.1');
fs.mkdirSync(stub, { recursive: true });
fs.writeFileSync(path.join(stub, 'package.json'), JSON.stringify({
  name: 'claude-code-settings-stub', publisher: 'test', version: '0.0.1', engines: { vscode: '^1.85.0' },
  contributes: { configuration: { properties: { 'claudeCode.environmentVariables': { type: 'array', scope: 'machine', default: [] } } } }
}));

// User settings as 0.1.0 left them: the old terminal entry must be migrated.
const legacyKey = process.platform === 'win32' ? 'terminal.integrated.env.windows' : process.platform === 'darwin' ? 'terminal.integrated.env.osx' : 'terminal.integrated.env.linux';
fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({
  'claudeProfiles.root': root,
  'claudeProfiles.afterSwitch': 'nothing',
  [legacyKey]: { CLAUDE_CONFIG_DIR: workDir, KEEP_ME: '1' },
  'workbench.startupEditor': 'none',
  'security.workspace.trust.enabled': false
}, null, 2));

const env = Object.assign({}, process.env, { CLAUDE_PROFILES_IT: JSON.stringify({ root, workDir, work, legacyKey, settingsFile: path.join(userData, 'User', 'settings.json') }) });
delete env.ELECTRON_RUN_AS_NODE;
delete env.VSCODE_IPC_HOOK_CLI;
delete env.CLAUDE_CONFIG_DIR; // the shell running the test may itself be on a profile

const code = findCode();
console.log(`VS Code: ${code}\nTemp:    ${work}`);
const result = spawnSync(code, [
  `--extensionDevelopmentPath=${path.resolve(__dirname, '..')}`,
  `--extensionTestsPath=${path.join(__dirname, 'suite.js')}`,
  `--user-data-dir=${userData}`,
  `--extensions-dir=${extensions}`,
  '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--new-window',
  work
], { env, stdio: 'inherit', timeout: 180000 });

const report = path.join(work, 'report.txt');
if (fs.existsSync(report)) console.log(fs.readFileSync(report, 'utf8'));
if (result.error) { console.error(result.error); process.exit(1); }
console.log(`VS Code exited with ${result.status}`);
process.exit(result.status === 0 ? 0 : 1);

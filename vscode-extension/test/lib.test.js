'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../lib');
const { fakeHost, account, wslExec } = require('./helpers');

const WIN_LOCAL = 'C:\\Users\\al\\AppData\\Local';
const WIN_ROOT = `${WIN_LOCAL}\\ClaudeProfiles`;
const profilesJson = (...names) => JSON.stringify({ version: 1, profiles: names.map((name) => ({ name, color: '#3B8DE0' })) });

function windowsHost(files = {}) {
  return fakeHost({ platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL }, files });
}
function linuxHost(files = {}, env = {}, exec) {
  return fakeHost({ platform: 'linux', homedir: '/home/al', env, files, exec });
}

// ------------------------------------------------------------------ profiles folder (A)

test('Windows: profiles live in %LOCALAPPDATA%\\ClaudeProfiles', () => {
  const h = windowsHost({ [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') });
  const info = lib.profilesRoot(h);
  assert.deepEqual(info, { root: WIN_ROOT, sharedWithWindows: false });
  const profiles = lib.listProfiles(h, info.root);
  assert.deepEqual(profiles.map((p) => [p.name, p.codeDir]), [
    ['Default', 'C:\\Users\\al\\.claude'],
    ['ILEPS', `${WIN_ROOT}\\ILEPS\\code`]
  ]);
});

test('Remote Linux (SSH): profiles are the remote machine\'s own, in ~/.claude-profiles', () => {
  const h = linuxHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS') });
  const info = lib.profilesRoot(h);
  assert.deepEqual(info, { root: '/home/al/.claude-profiles', sharedWithWindows: false });
  assert.deepEqual(lib.listProfiles(h, info.root).map((p) => p.codeDir), ['/home/al/.claude', '/home/al/.claude-profiles/ILEPS/code']);
});

test('claudeProfiles.root and CLAUDE_PROFILES_ROOT win over the defaults', () => {
  assert.equal(lib.profilesRoot(linuxHost(), { root: '/srv/p' }).root, '/srv/p');
  assert.equal(lib.profilesRoot(linuxHost({}, { CLAUDE_PROFILES_ROOT: '/opt/p' })).root, '/opt/p');
});

test('Invalid names in profiles.json are skipped, a BOM is accepted', () => {
  const h = linuxHost({ '/r/profiles.json': '\uFEFF' + JSON.stringify({ profiles: [{ name: 'ok' }, { name: 'bad name' }, null, { name: '../x' }] }) });
  assert.deepEqual(lib.listProfiles(h, '/r').map((p) => p.name), ['Default', 'ok']);
});

// ------------------------------------------------------------------ current profile (A)

test('resolveCurrent: Default, known profile, custom folder', () => {
  const h = windowsHost({ [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') });
  const profiles = lib.listProfiles(h, WIN_ROOT);
  assert.equal(lib.resolveCurrent(h, profiles, null).name, 'Default');
  assert.equal(lib.resolveCurrent(h, profiles, `${WIN_ROOT.toLowerCase()}\\ileps\\code\\`).name, 'ILEPS', 'case and trailing slash ignored on Windows');
  const custom = lib.resolveCurrent(h, profiles, 'D:\\elsewhere');
  assert.equal(custom.isCustom, true);
  assert.equal(custom.isInvalid, undefined);
});

test('resolveCurrent: a Windows path seen from a Linux remote is invalid, not "ILEPS"', () => {
  // The reported bug: the Windows value showed "ILEPS" while the remote Claude Code used ~/.claude.
  const h = linuxHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS') });
  const cur = lib.resolveCurrent(h, lib.listProfiles(h, '/home/al/.claude-profiles'), `${WIN_ROOT}\\ILEPS\\code`);
  assert.equal(cur.isInvalid, true);
  assert.notEqual(cur.name, 'ILEPS');
  assert.equal(lib.isSignedIn(h, cur), undefined);
  assert.equal(lib.readAccount(h, cur), null);
});

test('resolveCurrent on Linux is case-sensitive', () => {
  const h = linuxHost({ '/r/profiles.json': profilesJson('ILEPS') });
  assert.equal(lib.resolveCurrent(h, lib.listProfiles(h, '/r'), '/r/ileps/code').isCustom, true);
});

// ------------------------------------------------------------------ account (B)

test('readAccount: Default reads ~/.claude.json, a profile reads <dir>/.claude.json', () => {
  const h = linuxHost({
    '/home/al/.claude.json': account('perso@gmail.com', 'perso@gmail.com\'s Organization'),
    '/r/ILEPS/code/.claude.json': account('a.tardif@ileps.fr', 'ILEPS'),
    '/r/profiles.json': profilesJson('ILEPS')
  });
  const [def, ileps] = lib.listProfiles(h, '/r');
  assert.deepEqual(lib.readAccount(h, def), { email: 'perso@gmail.com', name: 'Al', organization: 'perso@gmail.com\'s Organization' });
  assert.equal(lib.describeAccount(lib.readAccount(h, ileps)), 'a.tardif@ileps.fr (ILEPS)');
});

test('readAccount never opens the credentials file', () => {
  const h = linuxHost({ '/r/profiles.json': profilesJson('W'), '/r/W/code/.credentials.json': '{"secret":1}', '/r/W/code/.claude.json': account('w@x.io') });
  const [, w] = lib.listProfiles(h, '/r');
  lib.readAccount(h, w);
  lib.isSignedIn(h, w);
  assert.ok(!h.fs.reads.some((p) => p.endsWith('.credentials.json')), h.fs.reads.join(', '));
});

test('readAccount: missing file, broken JSON or no oauthAccount give null', () => {
  const h = linuxHost({ '/a/.claude.json': '{oops', '/b/.claude.json': '{"numStartups":1}', '/c/.claude.json': '{"oauthAccount":{}}' });
  for (const dir of ['/none', '/a', '/b', '/c']) assert.equal(lib.readAccount(h, { codeDir: dir, isDefault: false }), null, dir);
});

test('describeAccount does not repeat the organization when it equals the email', () => {
  assert.equal(lib.describeAccount({ email: 'a@b.c', organization: 'a@b.c' }), 'a@b.c');
  assert.equal(lib.describeAccount(null), '');
});

test('isSignedIn: credentials file on Windows/Linux, account details on macOS', () => {
  const lin = linuxHost({ '/p/.credentials.json': '{}' });
  assert.equal(lib.isSignedIn(lin, { codeDir: '/p' }), true);
  assert.equal(lib.isSignedIn(lin, { codeDir: '/q' }), false);
  const mac = fakeHost({ platform: 'darwin', homedir: '/Users/al', files: { '/Users/al/.claude.json': account('m@x.io') } });
  assert.equal(lib.isSignedIn(mac, { codeDir: '/Users/al/.claude', isDefault: true }), true);
  assert.equal(lib.isSignedIn(mac, { codeDir: '/Users/al/p', isDefault: false }), undefined);
});

// ------------------------------------------------------------------ WSL sharing (C)

test('isWsl: WSL_DISTRO_NAME or /proc/version, never on plain Linux or Windows', () => {
  assert.equal(lib.isWsl(linuxHost({}, { WSL_DISTRO_NAME: 'Ubuntu' })), true);
  assert.equal(lib.isWsl(linuxHost({ '/proc/version': 'Linux version 5.15.167.4-microsoft-standard-WSL2' })), true);
  assert.equal(lib.isWsl(linuxHost({ '/proc/version': 'Linux version 6.8.0-45-generic (Ubuntu)' })), false);
  assert.equal(lib.isWsl(windowsHost()), false);
});

test('WSL + wsl.useWindowsProfiles: the Windows profiles folder, through /mnt/c', () => {
  const h = linuxHost({ '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/profiles.json': profilesJson('ILEPS') }, { WSL_DISTRO_NAME: 'Ubuntu' }, wslExec);
  const info = lib.profilesRoot(h, { wslUseWindowsProfiles: true });
  assert.deepEqual(info, { root: '/mnt/c/Users/al/AppData/Local/ClaudeProfiles', sharedWithWindows: true });
  const profiles = lib.listProfiles(h, info.root);
  assert.deepEqual(profiles.map((p) => p.codeDir), ['/home/al/.claude', '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/ILEPS/code']);
  assert.equal(lib.resolveCurrent(h, profiles, '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/ILEPS/code').name, 'ILEPS');
  // Asked once, then cached.
  lib.profilesRoot(h, { wslUseWindowsProfiles: true });
  assert.equal(h.calls.filter((c) => c[0] === 'cmd.exe').length, 1);
});

test('WSL sharing falls back to the distribution\'s own profiles when Windows cannot be asked', () => {
  const h = linuxHost({}, { WSL_DISTRO_NAME: 'Ubuntu' }, () => { throw new Error('cmd.exe: not found (interop disabled)'); });
  assert.deepEqual(lib.profilesRoot(h, { wslUseWindowsProfiles: true }), { root: '/home/al/.claude-profiles', sharedWithWindows: false, wslShareFailed: true });
});

test('WSL sharing ignores an unexpanded %LOCALAPPDATA%', () => {
  const h = linuxHost({}, { WSL_DISTRO_NAME: 'Ubuntu' }, () => '%LOCALAPPDATA%\r\n');
  assert.equal(lib.profilesRoot(h, { wslUseWindowsProfiles: true }).wslShareFailed, true);
});

test('WSL sharing does nothing when off, on plain SSH Linux, or when claudeProfiles.root is set', () => {
  const wsl = linuxHost({}, { WSL_DISTRO_NAME: 'Ubuntu' }, wslExec);
  assert.equal(lib.profilesRoot(wsl, {}).root, '/home/al/.claude-profiles');
  assert.equal(lib.profilesRoot(wsl, { wslUseWindowsProfiles: true, root: '/srv/p' }).root, '/srv/p');
  assert.equal(wsl.calls.length, 0);
  const ssh = linuxHost({ '/proc/version': 'Linux version 6.8.0-generic' }, {}, wslExec);
  assert.equal(lib.profilesRoot(ssh, { wslUseWindowsProfiles: true }).root, '/home/al/.claude-profiles');
  assert.equal(ssh.calls.length, 0);
});

// ------------------------------------------------------------------ settings values

test('envVarsFor keeps the user\'s other variables and drops ours for Default', () => {
  const current = [{ name: 'FOO', value: '1' }, { name: 'CLAUDE_CONFIG_DIR', value: '/old' }, null];
  assert.deepEqual(lib.envVarsFor(current, { isDefault: false, codeDir: '/new' }), [{ name: 'FOO', value: '1' }, { name: 'CLAUDE_CONFIG_DIR', value: '/new' }]);
  assert.deepEqual(lib.envVarsFor(current, { isDefault: true }), [{ name: 'FOO', value: '1' }]);
  assert.deepEqual(lib.envVarsFor(undefined, { isDefault: true }), []);
});

test('terminalEnvWithoutLegacy removes only a value that points to a profile', () => {
  const h = windowsHost({ [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') });
  const profiles = lib.listProfiles(h, WIN_ROOT);
  assert.deepEqual(lib.terminalEnvWithoutLegacy(h, { CLAUDE_CONFIG_DIR: `${WIN_ROOT}\\ILEPS\\code`, FOO: '1' }, profiles), { FOO: '1' });
  assert.equal(lib.terminalEnvWithoutLegacy(h, { CLAUDE_CONFIG_DIR: 'D:\\mine' }, profiles), null, 'user value kept');
  assert.equal(lib.terminalEnvWithoutLegacy(h, { FOO: '1' }, profiles), null);
  assert.equal(lib.terminalEnvWithoutLegacy(h, undefined, profiles), null);
});

test('terminalEnvKey and machineLabel', () => {
  assert.equal(lib.terminalEnvKey(windowsHost()), 'terminal.integrated.env.windows');
  assert.equal(lib.terminalEnvKey(linuxHost()), 'terminal.integrated.env.linux');
  assert.equal(lib.machineLabel(undefined), 'this computer');
  assert.equal(lib.machineLabel('ssh-remote', 'build01'), 'SSH: build01');
  assert.equal(lib.machineLabel('wsl', 'DESKTOP-1'), 'WSL: DESKTOP-1');
  assert.equal(lib.machineLabel('something-new'), 'something-new');
});

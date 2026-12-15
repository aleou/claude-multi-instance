'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../lib');
const { fakeHost, account, wslExec } = require('./helpers');
const { createVscode, loadExtension } = require('./vscode-mock');

const WIN_LOCAL = 'C:\\Users\\al\\AppData\\Local';
const WIN_ROOT = `${WIN_LOCAL}\\ClaudeProfiles`;
const WIN_ILEPS = `${WIN_ROOT}\\ILEPS\\code`;
const profilesJson = (...names) => JSON.stringify({ version: 1, profiles: names.map((name) => ({ name, color: '#8B5CF6' })) });
const ENV = 'claudeCode.environmentVariables';

async function start({ host, ...vscodeOpts }) {
  lib.useHost(host);
  const mock = createVscode(vscodeOpts);
  const ext = loadExtension(mock);
  const api = await ext.activate(mock.context);
  const status = () => mock.vscode.window.status;
  return { mock, api, status, tooltip: () => status().tooltip.value };
}

test.afterEach(() => lib.useHost(null));

// ------------------------------------------------------------------ local window (unchanged behaviour)

test('local Windows window: switch to ILEPS writes the setting and the terminal variable', async () => {
  const host = fakeHost({
    platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL },
    files: { [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS'), [`${WIN_ILEPS}\\.credentials.json`]: '{}', [`${WIN_ILEPS}\\.claude.json`]: account('a.tardif@ileps.fr', 'ILEPS') }
  });
  const { mock, api, status, tooltip } = await start({ host, localUser: { 'claudeProfiles.afterSwitch': 'nothing' } });
  assert.equal(status().text, '$(account) Claude: Default');
  assert.match(tooltip(), /this computer/);

  await api.switchTo(api.listProfiles().find((p) => p.name === 'ILEPS'));
  assert.deepEqual(mock.settings.localUser[ENV], [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }]);
  assert.equal(api.terminalValue(), WIN_ILEPS);
  assert.equal(mock.collection.persistent, true);
  assert.equal(status().text, '$(account) Claude: ILEPS');
  assert.match(tooltip(), /a\\.tardif@ileps\\.fr \\\(ILEPS\\\)/, 'account shown (escaped Markdown)');
  assert.match(tooltip(), /Config folder: `C:\\Users\\al\\AppData\\Local\\ClaudeProfiles\\ILEPS\\code`/, 'path shown as is');
  assert.ok(!mock.log.updates.some((u) => u.key.startsWith('terminal.')), 'terminal settings untouched');

  await api.switchTo(api.listProfiles()[0]);
  assert.equal(mock.settings.localUser[ENV], undefined);
  assert.equal(api.terminalValue(), undefined);
});

test('migration: the 0.1.0 terminal setting loses our CLAUDE_CONFIG_DIR, keeps the rest', async () => {
  const host = fakeHost({ platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL }, files: { [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') } });
  const { mock, api } = await start({
    host,
    localUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }], 'terminal.integrated.env.windows': { CLAUDE_CONFIG_DIR: WIN_ILEPS, FOO: 'bar' } }
  });
  assert.deepEqual(mock.settings.localUser['terminal.integrated.env.windows'], { FOO: 'bar' });
  assert.equal(api.terminalValue(), WIN_ILEPS, 'now provided by the collection');
});

test('migration leaves a CLAUDE_CONFIG_DIR the user set by hand', async () => {
  const host = fakeHost({ platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL }, files: { [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') } });
  const { mock } = await start({ host, localUser: { 'terminal.integrated.env.windows': { CLAUDE_CONFIG_DIR: 'D:\\mine' } } });
  assert.deepEqual(mock.settings.localUser['terminal.integrated.env.windows'], { CLAUDE_CONFIG_DIR: 'D:\\mine' });
  assert.equal(mock.log.updates.length, 0);
});

test('applyToTerminal off: no terminal variable', async () => {
  const host = fakeHost({ platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL }, files: { [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') } });
  const { api } = await start({ host, localUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }], 'claudeProfiles.applyToTerminal': false } });
  assert.equal(api.terminalValue(), undefined);
});

// ------------------------------------------------------------------ remote SSH window (A + B)

function sshHost(files = {}) {
  return fakeHost({
    platform: 'linux', homedir: '/home/al', env: {},
    files: Object.assign({
      '/proc/version': 'Linux version 6.8.0-45-generic',
      '/home/al/.claude.json': account('perso@gmail.com', 'perso@gmail.com\'s Organization'),
      '/home/al/.claude/.credentials.json': '{}'
    }, files)
  });
}

test('the reported case: SSH window, ILEPS selected on Windows, remote signed in as perso', async () => {
  // Local settings say ILEPS (Windows path); the remote has never been given a profile.
  const { status, tooltip, api, mock } = await start({
    host: sshHost(), remoteName: 'ssh-remote', extensionKind: 2,
    localUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }] }
  });
  assert.equal(status().text, '$(account) Claude: Default', 'what Claude Code really uses there');
  assert.match(tooltip(), /perso@gmail\\.com/, 'the account really signed in is shown');
  assert.match(tooltip(), /SSH: /);
  assert.equal(api.terminalValue(), undefined);
  assert.equal(mock.log.updates.length, 0, 'local settings left alone');
});

test('SSH window: switching writes a remote path to the Remote settings, never to the local ones', async () => {
  const { mock, api, status, tooltip } = await start({
    host: sshHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS') }),
    remoteName: 'ssh-remote', extensionKind: 2,
    localUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }], 'claudeProfiles.afterSwitch': 'nothing' }
  });
  await api.switchTo(api.listProfiles().find((p) => p.name === 'ILEPS'));
  assert.deepEqual(mock.settings.remoteUser[ENV], [{ name: 'CLAUDE_CONFIG_DIR', value: '/home/al/.claude-profiles/ILEPS/code' }]);
  assert.deepEqual(mock.settings.localUser[ENV], [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }], 'Windows profile untouched');
  assert.equal(api.terminalValue(), '/home/al/.claude-profiles/ILEPS/code');
  assert.equal(status().text, '$(account) Claude: ILEPS');
  assert.match(tooltip(), /Not signed in on this machine yet/);
  assert.match(mock.log.messages.at(-1)[1], /Not signed in on SSH: .*sign-ins stay on each machine.*\/login/);
  assert.ok(lib.host().fs.dirs.has('/home/al/.claude-profiles/ILEPS/code'), 'profile folder created on the remote');
});

test('a Windows path that reached the remote settings is flagged, not shown as a profile', async () => {
  const { status, tooltip, api } = await start({
    host: sshHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS') }),
    remoteName: 'ssh-remote', extensionKind: 2,
    remoteUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }] }
  });
  assert.equal(status().text, '$(warning) Claude: invalid profile');
  assert.match(tooltip(), /does not exist on this machine/);
  assert.equal(api.terminalValue(), undefined);
});

test('SSH window, extension installed only locally: says so and refuses to switch', async () => {
  const host = fakeHost({ platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL }, files: { [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') } });
  const { mock, api, status } = await start({
    host, remoteName: 'ssh-remote', extensionKind: 1, answers: { warning: 'Show extension' },
    localUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }] }
  });
  assert.equal(status().text, '$(warning) Claude: local only');
  await mock.vscode.commands.registered.get('claudeProfiles.switch')();
  await api.switchTo(api.listProfiles()[1]);
  assert.equal(mock.log.updates.length, 0, 'nothing written');
  assert.equal(api.terminalValue(), undefined);
  assert.equal(mock.log.watched, undefined);
  assert.deepEqual(mock.log.commands.at(-1), ['workbench.extensions.search', '@id:aleou.profiles-for-claude-code']);
  assert.match(mock.log.messages[0][1], /only installed on this computer/);
});

test('quick pick lists the account of each profile on the remote machine', async () => {
  let shown;
  const { mock } = await start({
    host: sshHost({
      '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS'),
      '/home/al/.claude-profiles/ILEPS/code/.credentials.json': '{}',
      '/home/al/.claude-profiles/ILEPS/code/.claude.json': account('a.tardif@ileps.fr', 'ILEPS')
    }),
    remoteName: 'ssh-remote', extensionKind: 2, answers: { quickPick: (items) => { shown = items; } }
  });
  await mock.vscode.commands.registered.get('claudeProfiles.switch')();
  assert.match(mock.log.messages.at(-1)[1], /^Claude Profiles on SSH: /);
  assert.match(shown[0].description, /current · perso@gmail\.com/);
  assert.match(shown[1].description, /a\.tardif@ileps\.fr \(ILEPS\)/);
});

test('remote "Open profiles folder" offers copy / new window instead of opening a local path', async () => {
  const { mock } = await start({ host: sshHost(), remoteName: 'ssh-remote', extensionKind: 2, answers: { info: 'Copy path' } });
  await mock.vscode.commands.registered.get('claudeProfiles.openFolder')();
  assert.deepEqual(mock.log.commands.at(-1), ['clipboard', '/home/al/.claude-profiles']);
});

test('new profile on a Linux remote: no desktop folder', async () => {
  const { mock } = await start({ host: sshHost(), remoteName: 'ssh-remote', extensionKind: 2, answers: { input: 'Client', quickPick: (items) => items[0] } });
  await mock.vscode.commands.registered.get('claudeProfiles.newProfile')();
  const h = lib.host();
  assert.match(h.fs.store.get('/home/al/.claude-profiles/profiles.json'), /"Client"/);
  assert.ok(h.fs.dirs.has('/home/al/.claude-profiles/Client/code'));
  assert.ok(![...h.fs.dirs].some((d) => d.endsWith('/desktop')));
});

// ------------------------------------------------------------------ WSL window sharing Windows profiles (C)

function wslHost(files = {}) {
  return fakeHost({
    platform: 'linux', homedir: '/home/al', env: { WSL_DISTRO_NAME: 'Ubuntu' }, exec: wslExec,
    files: Object.assign({
      '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/profiles.json': profilesJson('ILEPS'),
      '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/ILEPS/code/.credentials.json': '{}',
      '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/ILEPS/code/.claude.json': account('a.tardif@ileps.fr', 'ILEPS')
    }, files)
  });
}

test('WSL + wsl.useWindowsProfiles: ILEPS uses the Windows folder and its existing sign-in', async () => {
  const { mock, api, status, tooltip } = await start({
    host: wslHost(), remoteName: 'wsl', extensionKind: 2,
    localUser: { 'claudeProfiles.wsl.useWindowsProfiles': true, 'claudeProfiles.afterSwitch': 'nothing' }
  });
  assert.ok(api.rootInfo().sharedWithWindows);
  await api.switchTo(api.listProfiles().find((p) => p.name === 'ILEPS'));
  const dir = '/mnt/c/Users/al/AppData/Local/ClaudeProfiles/ILEPS/code';
  assert.deepEqual(mock.settings.remoteUser[ENV], [{ name: 'CLAUDE_CONFIG_DIR', value: dir }]);
  assert.equal(api.terminalValue(), dir);
  assert.equal(status().text, '$(account) Claude: ILEPS');
  assert.match(tooltip(), /a\\.tardif@ileps\\.fr/);
  assert.match(tooltip(), /profiles shared with Windows/);
  assert.doesNotMatch(mock.log.messages.at(-1)[1], /login/, 'already signed in: no /login hint');
});

test('WSL without the option: the distribution keeps its own profiles', async () => {
  const { api } = await start({ host: wslHost(), remoteName: 'wsl', extensionKind: 2 });
  assert.equal(api.rootInfo().root, '/home/al/.claude-profiles');
  assert.equal(lib.host().calls.length, 0, 'Windows not even asked');
});

test('WSL sharing that fails falls back and says so', async () => {
  const host = fakeHost({ platform: 'linux', homedir: '/home/al', env: { WSL_DISTRO_NAME: 'Ubuntu' }, exec: () => { throw new Error('no interop'); } });
  const { tooltip, api } = await start({ host, remoteName: 'wsl', extensionKind: 2, localUser: { 'claudeProfiles.wsl.useWindowsProfiles': true } });
  assert.equal(api.rootInfo().root, '/home/al/.claude-profiles');
  assert.match(tooltip(), /Could not find the Windows profiles folder/);
});

// ------------------------------------------------------------------ remote sign-in warning

const sleep = () => new Promise((r) => setImmediate(r));
const remoteIleps = { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: '/home/al/.claude-profiles/ILEPS/code' }] };

test('remote window, profile not signed in there: warns that /login is needed on this machine', async () => {
  const { mock } = await start({
    host: sshHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS') }),
    remoteName: 'ssh-remote', extensionKind: 2, remoteUser: remoteIleps
  });
  await sleep();
  const warning = mock.log.messages.find((m) => m[0] === 'warning');
  assert.ok(warning, 'warning shown');
  assert.match(warning[1], /"ILEPS" is not signed in on SSH: .*stay on the machine where they were made.*\/login/);
  assert.match(mock.vscode.window.status.tooltip.value, /Not signed in on this machine yet/);
});

test('remote sign-in warning: "Don\'t show again" is remembered', async () => {
  const opts = {
    host: sshHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS') }),
    remoteName: 'ssh-remote', extensionKind: 2, remoteUser: remoteIleps, answers: { warning: "Don't show again" }
  };
  const first = await start(opts);
  await sleep();
  lib.useHost(opts.host);
  const mock2 = createVscode(opts);
  mock2.context.globalState = first.mock.context.globalState;
  await loadExtension(mock2).activate(mock2.context);
  await sleep();
  assert.equal(mock2.log.messages.filter((m) => m[0] === 'warning').length, 0);
});

test('no sign-in warning when signed in on the remote, or in a local window', async () => {
  const signed = await start({
    host: sshHost({ '/home/al/.claude-profiles/profiles.json': profilesJson('ILEPS'), '/home/al/.claude-profiles/ILEPS/code/.credentials.json': '{}' }),
    remoteName: 'ssh-remote', extensionKind: 2, remoteUser: remoteIleps
  });
  const local = await start({
    host: fakeHost({ platform: 'win32', homedir: 'C:\\Users\\al', env: { LOCALAPPDATA: WIN_LOCAL }, files: { [`${WIN_ROOT}\\profiles.json`]: profilesJson('ILEPS') } }),
    localUser: { [ENV]: [{ name: 'CLAUDE_CONFIG_DIR', value: WIN_ILEPS }] }
  });
  await sleep();
  for (const { mock } of [signed, local]) assert.equal(mock.log.messages.filter((m) => m[0] === 'warning').length, 0);
});

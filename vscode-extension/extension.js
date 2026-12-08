// Account Switcher for Claude Code
//
// Claude Code keeps its login, settings and history in one folder (CLAUDE_CONFIG_DIR, ~/.claude by
// default). The Claude Code extension passes the variables listed in `claudeCode.environmentVariables`
// to its process. Switching profile = pointing CLAUDE_CONFIG_DIR at another folder, then reloading.
//
// This extension never reads or stores credentials: each profile folder holds its own login,
// written by Claude Code itself the first time you sign in there.

'use strict';

const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ENV_NAME = 'CLAUDE_CONFIG_DIR';
const CLAUDE_ENV_SETTING = 'claudeCode.environmentVariables';
const DEFAULT_PROFILE = 'Default';
const DEFAULT_COLOR = '#D97757';
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;
const PALETTE = {
  Blue: '#3B8DE0', Green: '#2FA36B', Purple: '#8B5CF6', Pink: '#E0457B',
  Teal: '#14A3A3', Amber: '#D99A00', Red: '#DC4C3E', Indigo: '#5161D6'
};

/** @type {vscode.StatusBarItem} */
let statusItem;
let configWatcher;

// --------------------------------------------------------------------------- profiles

function profilesRoot() {
  const custom = vscode.workspace.getConfiguration('claudeProfiles').get('root');
  if (custom) return custom;
  if (process.env.CLAUDE_PROFILES_ROOT) return process.env.CLAUDE_PROFILES_ROOT;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'ClaudeProfiles');
  }
  return path.join(os.homedir(), '.claude-profiles');
}

function configPath() {
  return path.join(profilesRoot(), 'profiles.json');
}

function readConfig() {
  try {
    const text = fs.readFileSync(configPath(), 'utf8').replace(/^﻿/, '');
    const cfg = JSON.parse(text);
    if (!Array.isArray(cfg.profiles)) cfg.profiles = [];
    return cfg;
  } catch {
    return { version: 1, claudeExe: null, iconStyle: 'claude', profiles: [] };
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(profilesRoot(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

function defaultCodeDir() {
  return path.join(os.homedir(), '.claude');
}

/** Profiles known to this machine, Default first. */
function listProfiles() {
  const root = profilesRoot();
  const list = [{ name: DEFAULT_PROFILE, color: DEFAULT_COLOR, codeDir: defaultCodeDir(), isDefault: true }];
  for (const p of readConfig().profiles) {
    if (!p || typeof p.name !== 'string' || !NAME_PATTERN.test(p.name)) continue;
    list.push({ name: p.name, color: p.color || PALETTE.Blue, codeDir: path.join(root, p.name, 'code'), isDefault: false });
  }
  return list;
}

function samePath(a, b) {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
}

function isSignedIn(profile) {
  // On Windows and Linux Claude Code stores its login in <config dir>/.credentials.json.
  // On macOS it lives in the Keychain, so we cannot tell.
  if (process.platform === 'darwin') return undefined;
  return fs.existsSync(path.join(profile.codeDir, '.credentials.json'));
}

// --------------------------------------------------------------------------- settings

function claudeEnvVars() {
  const inspected = vscode.workspace.getConfiguration().inspect(CLAUDE_ENV_SETTING);
  const value = inspected && inspected.globalValue;
  return Array.isArray(value) ? value.filter((v) => v && typeof v.name === 'string') : [];
}

function currentConfigDir() {
  const entry = claudeEnvVars().find((v) => v.name === ENV_NAME);
  return entry && entry.value ? entry.value : null;
}

/** The active profile, or a pseudo-profile when CLAUDE_CONFIG_DIR points somewhere else. */
function currentProfile() {
  const dir = currentConfigDir();
  const profiles = listProfiles();
  if (!dir) return profiles[0];
  const match = profiles.find((p) => !p.isDefault && samePath(p.codeDir, dir));
  return match || { name: 'Custom', color: undefined, codeDir: dir, isDefault: false, isCustom: true };
}

function terminalEnvKey() {
  if (process.platform === 'win32') return 'terminal.integrated.env.windows';
  if (process.platform === 'darwin') return 'terminal.integrated.env.osx';
  return 'terminal.integrated.env.linux';
}

async function applyProfile(profile) {
  const config = vscode.workspace.getConfiguration();
  const target = vscode.ConfigurationTarget.Global;

  // 1. Claude Code extension
  const vars = claudeEnvVars().filter((v) => v.name !== ENV_NAME);
  if (!profile.isDefault) {
    fs.mkdirSync(profile.codeDir, { recursive: true });
    vars.push({ name: ENV_NAME, value: profile.codeDir });
  }
  await config.update(CLAUDE_ENV_SETTING, vars.length ? vars : undefined, target);

  // 2. Integrated terminal (claude CLI)
  if (vscode.workspace.getConfiguration('claudeProfiles').get('applyToTerminal')) {
    const key = terminalEnvKey();
    const inspected = config.inspect(key);
    const env = Object.assign({}, (inspected && inspected.globalValue) || {});
    if (profile.isDefault) delete env[ENV_NAME];
    else env[ENV_NAME] = profile.codeDir;
    await config.update(key, Object.keys(env).length ? env : undefined, target);
  }
}

// --------------------------------------------------------------------------- UI

function updateStatus() {
  const profile = currentProfile();
  const signedIn = profile.isCustom ? undefined : isSignedIn(profile);
  statusItem.text = `$(account) Claude: ${profile.name}`;
  statusItem.color = profile.isDefault ? undefined : profile.color;
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown(`**Claude profile: ${profile.name}**\n\n`);
  md.appendMarkdown(`Config folder: \`${profile.codeDir}\`\n\n`);
  if (signedIn === false) md.appendMarkdown('$(warning) Not signed in yet: run `/login` in Claude Code.\n\n');
  if (signedIn === true) md.appendMarkdown('$(pass) Signed in\n\n');
  md.appendMarkdown('Click to switch profile.');
  statusItem.tooltip = md;
  statusItem.show();
}

async function pickProfile() {
  const current = currentProfile();
  const items = listProfiles().map((p) => {
    const signedIn = isSignedIn(p);
    const isCurrent = !current.isCustom && current.name === p.name;
    const state = signedIn === true ? 'signed in' : signedIn === false ? 'not signed in yet' : '';
    return {
      label: `${isCurrent ? '$(check)' : '$(account)'} ${p.name}`,
      description: [isCurrent ? 'current' : '', state, p.isDefault ? 'standard ~/.claude' : ''].filter(Boolean).join(' · '),
      detail: p.codeDir,
      profile: p
    };
  });
  items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: '$(add) New profile…', action: 'new' });
  items.push({ label: '$(folder-opened) Open profiles folder', action: 'folder' });

  const choice = await vscode.window.showQuickPick(items, {
    title: 'Claude Profiles',
    placeHolder: `Current: ${current.name}. Pick the account Claude Code should use`
  });
  if (!choice) return;
  if (choice.action === 'new') return newProfile();
  if (choice.action === 'folder') return openFolder();
  if (!current.isCustom && choice.profile.name === current.name) return;
  await switchTo(choice.profile);
}

async function switchTo(profile) {
  await applyProfile(profile);
  updateStatus();
  const signedIn = isSignedIn(profile);
  const hint = signedIn === false ? ' First time here: run /login in Claude Code after the reload.' : '';
  const mode = vscode.workspace.getConfiguration('claudeProfiles').get('afterSwitch');
  if (mode === 'reload') {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  } else if (mode === 'ask') {
    const answer = await vscode.window.showInformationMessage(
      `Claude profile set to "${profile.name}". Reload the window to apply it.${hint}`, 'Reload now');
    if (answer) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  } else {
    vscode.window.showInformationMessage(`Claude profile set to "${profile.name}". It applies after the next reload.${hint}`);
  }
}

async function newProfile() {
  const existing = listProfiles().map((p) => p.name.toLowerCase());
  const name = await vscode.window.showInputBox({
    title: 'New Claude profile',
    prompt: 'Profile name (letters, digits, "-" or "_")',
    placeHolder: 'Work',
    validateInput: (value) => {
      if (!NAME_PATTERN.test(value)) return 'Use 1-24 letters, digits, "-" or "_" (no spaces).';
      if (existing.includes(value.toLowerCase())) return 'This name is already used.';
      return null;
    }
  });
  if (!name) return;
  const color = await vscode.window.showQuickPick(
    Object.entries(PALETTE).map(([label, hex]) => ({ label, description: hex, hex })),
    { title: `Color for "${name}"`, placeHolder: 'Used for the status bar and the Desktop icon' });
  if (!color) return;

  const cfg = readConfig();
  cfg.profiles.push({ name, color: color.hex });
  writeConfig(cfg);
  const dir = path.join(profilesRoot(), name);
  fs.mkdirSync(path.join(dir, 'code'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'desktop'), { recursive: true });

  const answer = await vscode.window.showInformationMessage(`Profile "${name}" created. Switch to it now?`, 'Switch');
  if (answer) await switchTo(listProfiles().find((p) => p.name === name));
}

function openFolder() {
  const root = profilesRoot();
  fs.mkdirSync(root, { recursive: true });
  return vscode.env.openExternal(vscode.Uri.file(root));
}

function watchConfig(context) {
  if (configWatcher) configWatcher.dispose();
  const root = profilesRoot();
  configWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), 'profiles.json'));
  configWatcher.onDidChange(updateStatus);
  configWatcher.onDidCreate(updateStatus);
  configWatcher.onDidDelete(updateStatus);
  context.subscriptions.push(configWatcher);
}

// --------------------------------------------------------------------------- activation

function activate(context) {
  statusItem = vscode.window.createStatusBarItem('claudeProfiles.status', vscode.StatusBarAlignment.Right, 100);
  statusItem.name = 'Claude Profile';
  statusItem.command = 'claudeProfiles.switch';
  context.subscriptions.push(statusItem);

  context.subscriptions.push(
    vscode.commands.registerCommand('claudeProfiles.switch', pickProfile),
    vscode.commands.registerCommand('claudeProfiles.newProfile', newProfile),
    vscode.commands.registerCommand('claudeProfiles.openFolder', openFolder),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeProfiles.root')) watchConfig(context);
      if (e.affectsConfiguration(CLAUDE_ENV_SETTING) || e.affectsConfiguration('claudeProfiles')) updateStatus();
    }),
    vscode.window.onDidChangeWindowState((s) => { if (s.focused) updateStatus(); })
  );

  watchConfig(context);
  updateStatus();
}

function deactivate() {}

module.exports = { activate, deactivate };

// Profiles for Claude Code
//
// Claude Code keeps its login, settings and history in one folder (CLAUDE_CONFIG_DIR, ~/.claude by
// default). The Claude Code extension passes the variables listed in `claudeCode.environmentVariables`
// to its process. Switching profile = pointing CLAUDE_CONFIG_DIR at another folder, then reloading.
//
// Remote windows (SSH, WSL, containers): Claude Code runs on the remote machine, so this extension
// prefers to run there too ("extensionKind": ["workspace", "ui"]). Profiles are then the remote
// machine's own, and `claudeCode.environmentVariables`, a machine-scoped setting, is written to
// that machine's Remote settings: the only ones Claude Code reads there.
//
// This extension never reads or stores credentials: each profile folder holds its own login,
// written by Claude Code itself the first time you sign in there.

'use strict';

const vscode = require('vscode');
const os = require('os');
const lib = require('./lib');

const { ENV_NAME, NAME_PATTERN, PALETTE } = lib;
const CLAUDE_ENV_SETTING = 'claudeCode.environmentVariables';

/** @type {vscode.StatusBarItem} */
let statusItem;
let configWatcher;
/** @type {vscode.ExtensionContext} */
let ctx;
/** Where this extension runs compared with the window. */
let placement = { remoteName: undefined, stranded: false, label: 'this computer' };

const H = () => lib.host();

// --------------------------------------------------------------------------- profiles

function settings() {
  const cfg = vscode.workspace.getConfiguration('claudeProfiles');
  return { root: cfg.get('root'), wslUseWindowsProfiles: cfg.get('wsl.useWindowsProfiles') };
}

function rootInfo() {
  return lib.profilesRoot(H(), settings());
}

function listProfiles(info = rootInfo()) {
  return lib.listProfiles(H(), info.root);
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

function currentProfile(info = rootInfo()) {
  return lib.resolveCurrent(H(), listProfiles(info), currentConfigDir());
}

/** New integrated terminals get CLAUDE_CONFIG_DIR on the machine where this extension runs. */
function syncTerminalEnv(profile = currentProfile()) {
  const collection = ctx.environmentVariableCollection;
  collection.persistent = true;
  const apply = vscode.workspace.getConfiguration('claudeProfiles').get('applyToTerminal');
  if (apply && !profile.isDefault && !profile.isInvalid) {
    collection.replace(ENV_NAME, profile.codeDir);
    collection.description = `Claude profile: ${profile.name}`;
  } else {
    collection.delete(ENV_NAME);
  }
}

/** Version 0.1.0 put CLAUDE_CONFIG_DIR in terminal.integrated.env.*: remove it, terminals use the collection now. */
async function migrateLegacyTerminalEnv() {
  const config = vscode.workspace.getConfiguration();
  const key = lib.terminalEnvKey(H());
  const inspected = config.inspect(key);
  const cleaned = lib.terminalEnvWithoutLegacy(H(), inspected && inspected.globalValue, listProfiles());
  if (!cleaned) return;
  await config.update(key, Object.keys(cleaned).length ? cleaned : undefined, vscode.ConfigurationTarget.Global);
}

async function applyProfile(profile) {
  if (!profile.isDefault) H().fs.mkdirSync(profile.codeDir, { recursive: true });
  const vars = lib.envVarsFor(claudeEnvVars(), profile);
  // Machine-scoped: in a remote window VS Code writes it to that machine's Remote settings.
  await vscode.workspace.getConfiguration().update(CLAUDE_ENV_SETTING, vars.length ? vars : undefined, vscode.ConfigurationTarget.Global);
  syncTerminalEnv(profile);
}

// --------------------------------------------------------------------------- UI

function md(text) {
  // Emails and names come from files: keep them from being read as Markdown.
  return String(text).replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}

/** A path shown as code: nothing to escape inside, except the backtick itself. */
function code(text) {
  return '`' + String(text).replace(/`/g, "'") + '`';
}

function updateStatus() {
  if (placement.stranded) {
    statusItem.text = '$(warning) Claude: local only';
    statusItem.color = undefined;
    const tip = new vscode.MarkdownString(undefined, true);
    tip.appendMarkdown(`**Claude profile: not available in this ${md(placement.label)} window**\n\n`);
    tip.appendMarkdown('Claude Code runs on the remote machine, but this extension is only installed on this computer. ');
    tip.appendMarkdown('Install it on the remote machine too (Extensions view, *Install in…*).\n\nClick for details.');
    statusItem.tooltip = tip;
    statusItem.show();
    return;
  }

  const info = rootInfo();
  const profile = currentProfile(info);
  const signedIn = lib.isSignedIn(H(), profile);
  const account = signedIn === false ? null : lib.readAccount(H(), profile);

  statusItem.text = profile.isInvalid ? '$(warning) Claude: invalid profile' : `$(account) Claude: ${profile.name}`;
  statusItem.color = profile.isDefault || profile.isCustom ? undefined : profile.color;

  const tip = new vscode.MarkdownString(undefined, true);
  tip.appendMarkdown(`**Claude profile: ${md(profile.name)}**\n\n`);
  if (account) tip.appendMarkdown(`$(person) ${md(lib.describeAccount(account))}\n\n`);
  tip.appendMarkdown(`$(${placement.remoteName ? 'remote' : 'device-desktop'}) ${md(placement.label)}`);
  if (info.sharedWithWindows) tip.appendMarkdown(' · profiles shared with Windows');
  tip.appendMarkdown('\n\n');
  if (info.wslShareFailed) tip.appendMarkdown('$(warning) Could not find the Windows profiles folder: using this distribution\'s own profiles.\n\n');
  if (profile.isInvalid) {
    tip.appendMarkdown(`$(warning) \`${ENV_NAME}\` points to a folder that does not exist on this machine: ${code(profile.codeDir)}. Pick a profile to fix it.\n\n`);
  } else {
    tip.appendMarkdown(`Config folder: ${code(profile.codeDir)}\n\n`);
  }
  if (signedIn === false) {
    tip.appendMarkdown(placement.remoteName
      ? '$(warning) Not signed in on this machine yet: run `/login` in Claude Code. Sign-ins stay on the machine where they were made.\n\n'
      : '$(warning) Not signed in yet: run `/login` in Claude Code.\n\n');
  }
  if (signedIn === true && !account) tip.appendMarkdown('$(pass) Signed in\n\n');
  tip.appendMarkdown('Click to switch profile.');
  statusItem.tooltip = tip;
  statusItem.show();
}

/**
 * Remote window, profile not signed in on that machine: say why /login is needed again.
 * Sign-ins are never copied between machines, so a profile signed in on this computer starts
 * signed out on each remote machine. "Don't show again" is remembered per machine and profile.
 */
async function warnRemoteLogin() {
  if (!placement.remoteName || placement.stranded) return;
  const profile = currentProfile();
  if (profile.isInvalid || lib.isSignedIn(H(), profile) !== false) return;
  const key = `remoteLoginWarning.dismissed:${placement.label}:${profile.codeDir}`;
  if (ctx.globalState.get(key)) return;
  const answer = await vscode.window.showWarningMessage(
    `Claude profile "${profile.name}" is not signed in on ${placement.label}. ` +
    'Sign-ins stay on the machine where they were made, so in a remote window you sign in again once: run /login in Claude Code.',
    'Got it', "Don't show again");
  if (answer === "Don't show again") await ctx.globalState.update(key, true);
}

async function explainStranded() {
  const answer = await vscode.window.showWarningMessage(
    `Claude Code runs on the remote machine (${placement.label}), but Profiles for Claude Code is only installed on this computer, ` +
    'so it cannot see or change the remote account. Install it on the remote machine, then reload the window.',
    'Show extension');
  if (answer) await vscode.commands.executeCommand('workbench.extensions.search', `@id:${ctx.extension.id}`);
}

async function pickProfile() {
  if (placement.stranded) return explainStranded();
  const info = rootInfo();
  const current = currentProfile(info);
  const items = listProfiles(info).map((p) => {
    const signedIn = lib.isSignedIn(H(), p);
    const account = signedIn === false ? null : lib.readAccount(H(), p);
    const isCurrent = !current.isCustom && current.name === p.name;
    const state = account ? lib.describeAccount(account) : signedIn === true ? 'signed in' : signedIn === false ? 'not signed in yet' : '';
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

  const where = placement.remoteName ? ` on ${placement.label}` : '';
  const choice = await vscode.window.showQuickPick(items, {
    title: `Claude Profiles${where}`,
    placeHolder: `Current: ${current.name}. Pick the account Claude Code should use`
  });
  if (!choice) return;
  if (choice.action === 'new') return newProfile();
  if (choice.action === 'folder') return openFolder();
  if (!current.isCustom && choice.profile.name === current.name) return;
  await switchTo(choice.profile);
}

async function switchTo(profile) {
  if (placement.stranded) return explainStranded();
  await applyProfile(profile);
  updateStatus();
  const signedIn = lib.isSignedIn(H(), profile);
  const where = placement.remoteName ? ` on ${placement.label}` : '';
  const hint = signedIn === false
    ? (placement.remoteName
      ? ` Not signed in on ${placement.label} yet (sign-ins stay on each machine): run /login in Claude Code after the reload.`
      : ' First time here: run /login in Claude Code after the reload.')
    : '';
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
  if (placement.stranded) return explainStranded();
  const info = rootInfo();
  const existing = listProfiles(info).map((p) => p.name.toLowerCase());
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

  const h = H();
  const p = lib.pathFor(h);
  const cfg = lib.readConfig(h, info.root);
  cfg.profiles.push({ name, color: color.hex });
  lib.writeConfig(h, info.root, cfg);
  h.fs.mkdirSync(p.join(info.root, name, 'code'), { recursive: true });
  // The Claude Desktop launcher only exists on Windows.
  if (h.platform === 'win32' || info.sharedWithWindows) h.fs.mkdirSync(p.join(info.root, name, 'desktop'), { recursive: true });

  const answer = await vscode.window.showInformationMessage(`Profile "${name}" created. Switch to it now?`, 'Switch');
  if (answer) await switchTo(listProfiles().find((x) => x.name === name));
}

function openFolder() {
  const { root } = rootInfo();
  H().fs.mkdirSync(root, { recursive: true });
  if (placement.remoteName) {
    // openExternal would look for the remote path on this computer: offer the remote ways instead.
    return vscode.window.showInformationMessage(`Profiles folder on ${placement.label}: ${root}`, 'Copy path', 'Open in new window')
      .then((answer) => {
        if (answer === 'Copy path') return vscode.env.clipboard.writeText(root);
        if (answer === 'Open in new window') return vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(root), { forceNewWindow: true });
      });
  }
  return vscode.env.openExternal(vscode.Uri.file(root));
}

function watchConfig() {
  if (configWatcher) configWatcher.dispose();
  if (placement.stranded) return;
  const { root } = rootInfo();
  configWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), 'profiles.json'));
  configWatcher.onDidChange(updateStatus);
  configWatcher.onDidCreate(updateStatus);
  configWatcher.onDidDelete(updateStatus);
  ctx.subscriptions.push(configWatcher);
}

// --------------------------------------------------------------------------- activation

function detectPlacement(context) {
  const remoteName = vscode.env.remoteName;
  // In a remote window, ExtensionKind.UI means we run on this computer while Claude Code runs remotely.
  const stranded = Boolean(remoteName) && context.extension.extensionKind === vscode.ExtensionKind.UI;
  const hostname = remoteName && !stranded ? os.hostname() : undefined;
  return { remoteName, stranded, label: lib.machineLabel(remoteName, hostname) };
}

async function activate(context) {
  ctx = context;
  placement = detectPlacement(context);

  statusItem = vscode.window.createStatusBarItem('claudeProfiles.status', vscode.StatusBarAlignment.Right, 100);
  statusItem.name = 'Claude Profile';
  statusItem.command = 'claudeProfiles.switch';
  context.subscriptions.push(statusItem);

  context.subscriptions.push(
    vscode.commands.registerCommand('claudeProfiles.switch', pickProfile),
    vscode.commands.registerCommand('claudeProfiles.newProfile', newProfile),
    vscode.commands.registerCommand('claudeProfiles.openFolder', openFolder),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (placement.stranded) return;
      if (e.affectsConfiguration('claudeProfiles.root') || e.affectsConfiguration('claudeProfiles.wsl')) watchConfig();
      if (e.affectsConfiguration(CLAUDE_ENV_SETTING) || e.affectsConfiguration('claudeProfiles')) {
        syncTerminalEnv();
        updateStatus();
      }
    }),
    vscode.window.onDidChangeWindowState((s) => { if (s.focused) updateStatus(); })
  );

  if (!placement.stranded) {
    try { await migrateLegacyTerminalEnv(); } catch (err) { console.warn('[claude-profiles] terminal settings migration failed:', err); }
    syncTerminalEnv();
  }
  watchConfig();
  updateStatus();
  // Not awaited: activation must not wait for the user to close the notification.
  warnRemoteLogin().catch((err) => console.warn('[claude-profiles] remote login warning failed:', err));

  // Used by the integration tests.
  return {
    placement: () => placement,
    rootInfo,
    listProfiles,
    currentProfile,
    switchTo,
    status: () => ({ text: statusItem.text, tooltip: statusItem.tooltip && statusItem.tooltip.value }),
    terminalValue: () => {
      const entry = context.environmentVariableCollection.get(ENV_NAME);
      return entry ? entry.value : undefined;
    }
  };
}

function deactivate() {}

module.exports = { activate, deactivate };

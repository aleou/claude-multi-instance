'use strict';

// Just enough of the `vscode` API for extension.js, with a recorder for what it does.
// Configuration targets follow VS Code: in a remote window, a Global write of a machine-scoped
// setting (claudeCode.environmentVariables, claudeProfiles.root) lands in the Remote settings,
// any other Global write lands in the local user settings.

const Module = require('module');
const path = require('path');

const MACHINE_SCOPED = new Set(['claudeCode.environmentVariables', 'claudeProfiles.root']);
const DEFAULTS = { 'claudeProfiles.applyToTerminal': true, 'claudeProfiles.afterSwitch': 'reload', 'claudeProfiles.wsl.useWindowsProfiles': false };

function createVscode({ remoteName, extensionKind = 1, localUser = {}, remoteUser = {}, answers = {} } = {}) {
  const log = { updates: [], commands: [], messages: [] };
  const listeners = [];
  const settings = { localUser: Object.assign({}, localUser), remoteUser: Object.assign({}, remoteUser) };

  // Effective user value: VS Code ignores local machine-scoped values in a remote window.
  function userValue(key) {
    if (remoteName && key in settings.remoteUser) return settings.remoteUser[key];
    if (remoteName && MACHINE_SCOPED.has(key)) return undefined;
    return settings.localUser[key];
  }

  function getConfiguration(section) {
    const full = (k) => (section ? `${section}.${k}` : k);
    return {
      get(k) { const v = userValue(full(k)); return v === undefined ? DEFAULTS[full(k)] : v; },
      inspect(k) { return { key: full(k), defaultValue: DEFAULTS[full(k)], globalValue: userValue(full(k)) }; },
      async update(k, value, target) {
        const key = full(k);
        const where = remoteName && (MACHINE_SCOPED.has(key) || key in settings.remoteUser) ? 'remoteUser' : 'localUser';
        log.updates.push({ key, value, target, where });
        if (value === undefined) delete settings[where][key]; else settings[where][key] = value;
        const event = { affectsConfiguration: (s) => key === s || key.startsWith(s + '.') };
        for (const l of listeners) l(event);
      }
    };
  }

  const collection = {
    map: new Map(), persistent: false, description: undefined,
    replace(name, value) { this.map.set(name, { value, type: 1 }); },
    delete(name) { this.map.delete(name); },
    get(name) { return this.map.get(name); }
  };

  const disposable = { dispose() {} };
  const vscode = {
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    ExtensionKind: { UI: 1, Workspace: 2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    MarkdownString: class { constructor(v = '', icons) { this.value = v; this.supportThemeIcons = icons; } appendMarkdown(t) { this.value += t; return this; } },
    RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
    Uri: { file: (p) => ({ fsPath: p, scheme: 'file' }) },
    env: {
      remoteName,
      openExternal: async (uri) => { log.commands.push(['openExternal', uri.fsPath]); return true; },
      clipboard: { writeText: async (t) => { log.commands.push(['clipboard', t]); } }
    },
    window: {
      status: null,
      createStatusBarItem(id) { this.status = { id, text: '', tooltip: undefined, show() { this.visible = true; }, dispose() {} }; return this.status; },
      async showInformationMessage(msg, ...items) { log.messages.push(['info', msg]); return answers.info; },
      async showWarningMessage(msg, ...items) { log.messages.push(['warning', msg]); return answers.warning; },
      async showQuickPick(items, opts) { log.messages.push(['quickpick', opts && opts.title, items]); return answers.quickPick ? answers.quickPick(items) : undefined; },
      async showInputBox() { return answers.input; },
      onDidChangeWindowState() { return disposable; }
    },
    commands: {
      registered: new Map(),
      registerCommand(id, fn) { this.registered.set(id, fn); return disposable; },
      async executeCommand(id, ...args) { log.commands.push([id, ...args]); }
    },
    workspace: {
      getConfiguration,
      onDidChangeConfiguration(fn) { listeners.push(fn); return disposable; },
      createFileSystemWatcher(pattern) { log.watched = pattern; return { onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }; }
    }
  };

  const context = {
    subscriptions: [],
    environmentVariableCollection: collection,
    globalState: { store: new Map(), get(k) { return this.store.get(k); }, async update(k, v) { this.store.set(k, v); } },
    extension: { id: 'aleou.profiles-for-claude-code', extensionKind }
  };
  return { vscode, context, log, settings, collection };
}

/** Load a fresh extension.js wired to `mock.vscode`. */
function loadExtension(mock) {
  const extPath = path.join(__dirname, '..', 'extension.js');
  delete require.cache[require.resolve(extPath)];
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'vscode') return mock.vscode;
    return originalLoad.call(this, request, ...rest);
  };
  try { return require(extPath); } finally { Module._load = originalLoad; }
}

module.exports = { createVscode, loadExtension };

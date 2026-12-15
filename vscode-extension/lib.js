// Profiles for Claude Code: logic that does not need VS Code.
//
// Every function takes a `host`: the machine the extension runs on. In a Remote SSH or WSL window
// that is the remote machine (the extension runs there, next to Claude Code), so paths, the
// profiles folder and the sign-in state are the remote ones. Tests pass a fake host.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ENV_NAME = 'CLAUDE_CONFIG_DIR';
const DEFAULT_PROFILE = 'Default';
const DEFAULT_COLOR = '#D97757';
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;
const PALETTE = {
  Blue: '#3B8DE0', Green: '#2FA36B', Purple: '#8B5CF6', Pink: '#E0457B',
  Teal: '#14A3A3', Amber: '#D99A00', Red: '#DC4C3E', Indigo: '#5161D6'
};

// --------------------------------------------------------------------------- host

function systemHost() {
  return { platform: process.platform, homedir: os.homedir(), env: process.env, fs, exec: execFileSync };
}

let currentHost = systemHost();
/** The host in use. Tests replace it with useHost(). */
function host() { return currentHost; }
function useHost(h) { currentHost = h || systemHost(); windowsRootCache.clear(); }

/** path.win32 or path.posix, after the host, not after the machine running the tests. */
function pathFor(h) {
  return h.platform === 'win32' ? path.win32 : path.posix;
}

function isWsl(h) {
  if (h.platform !== 'linux') return false;
  if (h.env.WSL_DISTRO_NAME || h.env.WSL_INTEROP) return true;
  try { return /microsoft/i.test(h.fs.readFileSync('/proc/version', 'utf8')); } catch { return false; }
}

// --------------------------------------------------------------------------- profiles folder

const windowsRootCache = new Map();

/**
 * From WSL: the Windows profiles folder (%LOCALAPPDATA%\ClaudeProfiles) as a /mnt path, or null.
 * Asks Windows through cmd.exe, then translates the path with wslpath.
 */
function windowsProfilesRootFromWsl(h) {
  if (windowsRootCache.has(h)) return windowsRootCache.get(h);
  let result = null;
  try {
    const opts = { encoding: 'utf8', timeout: 5000, cwd: '/', stdio: ['ignore', 'pipe', 'ignore'] };
    const win = String(h.exec('cmd.exe', ['/d', '/c', 'echo %LOCALAPPDATA%'], opts)).trim();
    if (win && !win.includes('%')) {
      const linux = String(h.exec('wslpath', ['-u', win], opts)).trim();
      if (linux.startsWith('/')) result = path.posix.join(linux, 'ClaudeProfiles');
    }
  } catch {
    result = null;
  }
  windowsRootCache.set(h, result);
  return result;
}

/**
 * Where the profiles and profiles.json live on this host.
 * @param {{root?: string, wslUseWindowsProfiles?: boolean}} settings
 * @returns {{root: string, sharedWithWindows: boolean, wslShareFailed?: boolean}}
 */
function profilesRoot(h, settings = {}) {
  const p = pathFor(h);
  if (settings.root) return { root: settings.root, sharedWithWindows: false };
  if (h.env.CLAUDE_PROFILES_ROOT) return { root: h.env.CLAUDE_PROFILES_ROOT, sharedWithWindows: false };
  if (h.platform === 'win32' && h.env.LOCALAPPDATA) {
    return { root: p.join(h.env.LOCALAPPDATA, 'ClaudeProfiles'), sharedWithWindows: false };
  }
  const local = { root: p.join(h.homedir, '.claude-profiles'), sharedWithWindows: false };
  if (settings.wslUseWindowsProfiles && isWsl(h)) {
    const shared = windowsProfilesRootFromWsl(h);
    if (shared) return { root: shared, sharedWithWindows: true };
    return Object.assign(local, { wslShareFailed: true });
  }
  return local;
}

function readConfig(h, root) {
  try {
    const text = String(h.fs.readFileSync(pathFor(h).join(root, 'profiles.json'), 'utf8')).replace(/^﻿/, '');
    const cfg = JSON.parse(text);
    if (!Array.isArray(cfg.profiles)) cfg.profiles = [];
    return cfg;
  } catch {
    return { version: 1, claudeExe: null, iconStyle: 'claude', profiles: [] };
  }
}

function writeConfig(h, root, cfg) {
  h.fs.mkdirSync(root, { recursive: true });
  h.fs.writeFileSync(pathFor(h).join(root, 'profiles.json'), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

function defaultCodeDir(h) {
  return pathFor(h).join(h.homedir, '.claude');
}

/** Profiles known to this host, Default first. */
function listProfiles(h, root) {
  const p = pathFor(h);
  const list = [{ name: DEFAULT_PROFILE, color: DEFAULT_COLOR, codeDir: defaultCodeDir(h), isDefault: true }];
  for (const item of readConfig(h, root).profiles) {
    if (!item || typeof item.name !== 'string' || !NAME_PATTERN.test(item.name)) continue;
    list.push({ name: item.name, color: item.color || PALETTE.Blue, codeDir: p.join(root, item.name, 'code'), isDefault: false });
  }
  return list;
}

function samePath(h, a, b) {
  const p = pathFor(h);
  const norm = (x) => p.resolve(x).replace(/[\\/]+$/, '');
  return h.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

/**
 * The active profile, given the CLAUDE_CONFIG_DIR value found in the settings.
 * - no value: Default;
 * - a path of a known profile: that profile;
 * - another absolute path: a "Custom" pseudo-profile;
 * - a path that is not absolute here (a Windows path seen from Linux, for example): "invalid",
 *   because Claude Code on this host cannot use it.
 */
function resolveCurrent(h, profiles, configDir) {
  if (!configDir) return profiles[0];
  if (!pathFor(h).isAbsolute(configDir)) {
    return { name: 'Invalid', color: undefined, codeDir: configDir, isDefault: false, isCustom: true, isInvalid: true };
  }
  const match = profiles.find((x) => !x.isDefault && samePath(h, x.codeDir, configDir));
  return match || { name: 'Custom', color: undefined, codeDir: configDir, isDefault: false, isCustom: true };
}

// --------------------------------------------------------------------------- account

/**
 * Claude Code keeps non-secret account details (email, organization) in .claude.json:
 * ~/.claude.json for the standard folder, <CLAUDE_CONFIG_DIR>/.claude.json otherwise.
 */
function accountFile(h, profile) {
  const p = pathFor(h);
  return profile.isDefault ? p.join(h.homedir, '.claude.json') : p.join(profile.codeDir, '.claude.json');
}

/**
 * The account Claude Code last signed in with for this profile, or null.
 * Reads only the oauthAccount block of .claude.json: no token is ever read.
 * @returns {{email?: string, name?: string, organization?: string} | null}
 */
function readAccount(h, profile) {
  if (profile.isInvalid) return null;
  try {
    const text = String(h.fs.readFileSync(accountFile(h, profile), 'utf8')).replace(/^﻿/, '');
    const acc = JSON.parse(text).oauthAccount;
    if (!acc || typeof acc !== 'object') return null;
    const pick = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const info = {
      email: pick(acc.emailAddress),
      name: pick(acc.displayName) || pick(acc.fullName),
      organization: pick(acc.organizationName)
    };
    return info.email || info.name || info.organization ? info : null;
  } catch {
    return null;
  }
}

function describeAccount(account) {
  if (!account) return '';
  const who = account.email || account.name || '';
  return account.organization && account.organization !== who ? `${who} (${account.organization})` : who;
}

/**
 * true / false, or undefined when we cannot tell.
 * Windows and Linux: Claude Code stores the login in <config dir>/.credentials.json (we only check
 * that the file exists). macOS: the login is in the Keychain, so we go by the account details.
 */
function isSignedIn(h, profile) {
  if (profile.isInvalid) return undefined;
  if (h.platform === 'darwin') return readAccount(h, profile) ? true : undefined;
  return h.fs.existsSync(pathFor(h).join(profile.codeDir, '.credentials.json'));
}

// --------------------------------------------------------------------------- settings values

/** New claudeCode.environmentVariables array for `profile`, keeping the user's other variables. */
function envVarsFor(current, profile) {
  const vars = (Array.isArray(current) ? current : []).filter((v) => v && typeof v.name === 'string' && v.name !== ENV_NAME);
  if (!profile.isDefault) vars.push({ name: ENV_NAME, value: profile.codeDir });
  return vars;
}

function terminalEnvKey(h) {
  if (h.platform === 'win32') return 'terminal.integrated.env.windows';
  if (h.platform === 'darwin') return 'terminal.integrated.env.osx';
  return 'terminal.integrated.env.linux';
}

/**
 * Version 0.1.0 wrote CLAUDE_CONFIG_DIR into terminal.integrated.env.*; terminals now get it from
 * the extension's environment variable collection. Returns the terminal env object without our
 * entry, or null when there is nothing to remove. Only removes a value that points to a profile.
 */
function terminalEnvWithoutLegacy(h, env, profiles) {
  if (!env || typeof env !== 'object' || typeof env[ENV_NAME] !== 'string') return null;
  if (!profiles.some((x) => !x.isDefault && samePath(h, x.codeDir, env[ENV_NAME]))) return null;
  const copy = Object.assign({}, env);
  delete copy[ENV_NAME];
  return copy;
}

// --------------------------------------------------------------------------- machine label

/** A short name for where the extension runs, shown in the tooltip. */
function machineLabel(remoteName, hostname) {
  if (!remoteName) return 'this computer';
  const kinds = {
    'ssh-remote': 'SSH', wsl: 'WSL', 'dev-container': 'Dev Container', 'attached-container': 'Container',
    codespaces: 'Codespaces', tunnel: 'Tunnel'
  };
  const kind = kinds[remoteName] || remoteName;
  return hostname ? `${kind}: ${hostname}` : kind;
}

module.exports = {
  ENV_NAME, DEFAULT_PROFILE, DEFAULT_COLOR, NAME_PATTERN, PALETTE,
  systemHost, host, useHost, pathFor, isWsl,
  windowsProfilesRootFromWsl, profilesRoot, readConfig, writeConfig, defaultCodeDir, listProfiles,
  samePath, resolveCurrent, accountFile, readAccount, describeAccount, isSignedIn,
  envVarsFor, terminalEnvKey, terminalEnvWithoutLegacy, machineLabel
};

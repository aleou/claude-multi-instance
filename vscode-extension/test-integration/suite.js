// Runs inside the test VS Code (see run.js). Throws on the first failed check.

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const ENV = 'claudeCode.environmentVariables';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(200);
  }
}

/** Opens a terminal that writes CLAUDE_CONFIG_DIR to a file, returns what it wrote. */
async function terminalSees(dir, name) {
  const out = path.join(dir, `${name}.txt`);
  let shell;
  if (process.platform === 'win32') {
    const script = path.join(dir, `${name}.cmd`);
    fs.writeFileSync(script, `@echo off\r\nif defined CLAUDE_CONFIG_DIR (echo %CLAUDE_CONFIG_DIR%> "${out}") else (echo UNSET> "${out}")\r\n`);
    shell = { shellPath: 'cmd.exe', shellArgs: ['/d', '/c', script] };
  } else {
    shell = { shellPath: '/bin/sh', shellArgs: ['-c', `echo "\${CLAUDE_CONFIG_DIR:-UNSET}" > "${out}"`] };
  }
  const term = vscode.window.createTerminal(Object.assign({ name }, shell));
  const text = await waitFor(() => fs.existsSync(out) && fs.readFileSync(out, 'utf8').trim(), `terminal ${name}`);
  term.dispose();
  return text;
}

exports.run = async function run() {
  const cfg = JSON.parse(process.env.CLAUDE_PROFILES_IT);
  const lines = [];
  const ok = (msg) => { lines.push(`ok   ${msg}`); };
  try {
    const ext = vscode.extensions.getExtension('aleou.profiles-for-claude-code');
    assert.ok(ext, 'extension found');
    const api = await ext.activate();
    const config = () => vscode.workspace.getConfiguration();

    assert.equal(api.placement().remoteName, undefined);
    assert.equal(api.placement().stranded, false);
    ok('local window, extension runs here');

    const legacy = await waitFor(() => {
      const v = config().inspect(cfg.legacyKey).globalValue;
      return v && !('CLAUDE_CONFIG_DIR' in v) && v;
    }, 'terminal settings migration');
    assert.deepEqual(legacy, { KEEP_ME: '1' });
    ok(`0.1.0 ${cfg.legacyKey} entry migrated, other variables kept`);

    assert.equal(api.currentProfile().name, 'Default');
    assert.match(api.status().text, /Claude: Default/);
    ok('starts on Default');

    const workProfile = api.listProfiles().find((p) => p.name === 'Work');
    await api.switchTo(workProfile);
    const vars = config().inspect(ENV).globalValue;
    assert.deepEqual(vars, [{ name: 'CLAUDE_CONFIG_DIR', value: cfg.workDir }]);
    await waitFor(() => fs.readFileSync(cfg.settingsFile, 'utf8').includes('claudeCode.environmentVariables'), 'settings.json written');
    ok('switch to Work: claudeCode.environmentVariables written to user settings.json');

    assert.equal(api.status().text, '$(account) Claude: Work');
    assert.match(api.status().tooltip, /someone@example\\\.com \\\(Example Org\\\)/);
    ok('status bar shows Work and the signed-in account');

    assert.equal(api.terminalValue(), cfg.workDir);
    assert.equal(await terminalSees(cfg.work, 'term-work'), cfg.workDir);
    ok('a new integrated terminal really gets CLAUDE_CONFIG_DIR');

    await api.switchTo(api.listProfiles()[0]);
    assert.equal(config().inspect(ENV).globalValue, undefined);
    assert.equal(api.terminalValue(), undefined);
    assert.equal(await terminalSees(cfg.work, 'term-default'), 'UNSET');
    ok('back to Default: setting and terminal variable removed');

    assert.ok(!fs.readFileSync(cfg.settingsFile, 'utf8').includes('.credentials'), 'no credentials in settings');
    lines.push('ALL PASSED');
  } catch (err) {
    lines.push(`FAIL ${err && err.stack || err}`);
    throw err;
  } finally {
    fs.writeFileSync(path.join(cfg.work, 'report.txt'), lines.join('\n') + '\n');
  }
};

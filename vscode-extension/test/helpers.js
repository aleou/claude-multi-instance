'use strict';

/** In-memory fs with the few calls lib.js and extension.js use. `reads` lists every file read. */
function fakeFs(files = {}) {
  const store = new Map(Object.entries(files));
  const dirs = new Set();
  const reads = [];
  return {
    store, dirs, reads,
    readFileSync(p) {
      reads.push(p);
      if (!store.has(p)) { const e = new Error(`ENOENT: ${p}`); e.code = 'ENOENT'; throw e; }
      return store.get(p);
    },
    writeFileSync(p, data) { store.set(p, String(data)); },
    existsSync(p) { return store.has(p) || dirs.has(p); },
    mkdirSync(p) { dirs.add(p); }
  };
}

/** A fake machine. `exec` answers cmd.exe / wslpath for the WSL tests. */
function fakeHost({ platform, homedir, env = {}, files = {}, exec } = {}) {
  const calls = [];
  return {
    platform, homedir, env, fs: fakeFs(files), calls,
    exec(cmd, args) {
      calls.push([cmd, ...args]);
      if (!exec) throw new Error(`unexpected exec ${cmd}`);
      return exec(cmd, args);
    }
  };
}

const account = (email, organizationName, extra = {}) =>
  JSON.stringify(Object.assign({ numStartups: 3, oauthAccount: { emailAddress: email, organizationName, displayName: 'Al' } }, extra));

/** A WSL exec stub: Windows says %LOCALAPPDATA% is C:\Users\al\AppData\Local. */
function wslExec(cmd, args) {
  if (cmd === 'cmd.exe') return 'C:\\Users\\al\\AppData\\Local\r\n';
  if (cmd === 'wslpath' && args[1] === 'C:\\Users\\al\\AppData\\Local') return '/mnt/c/Users/al/AppData/Local\n';
  throw new Error(`unexpected ${cmd}`);
}

module.exports = { fakeFs, fakeHost, account, wslExec };

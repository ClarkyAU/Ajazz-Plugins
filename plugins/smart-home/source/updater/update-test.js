'use strict';
// Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
//
// Tests the Update button of this plugin on Windows: the real installer, the real update.ps1 and
// the built plugin, against a local web server and a pretend plugins folder. The Stream Dock
// software and the installed plugins are not touched. Build the plugin first.
//   node updater/update-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync, execFile } = require('child_process');
const { WebSocketServer } = require('ws');
const { Updater, isNewer, parseLatest } = require('./update');
const { stage, versionOf, writeZip, walk } = require('./release');
const config = require('./plugin.json');

const ROOT = path.join(__dirname, '..');
const NODE = process.env.NODE20 || process.execPath;
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (c, m, extra = '') => { console.log((c ? '  ok   ' : '  FAIL ') + m + (c ? '' : '  ' + extra)); if (!c) failures++; };
const make = (dir, baseUrl) => new Updater({ config, current: versionOf(dir), pluginDir: dir, scriptDir: path.join(dir, config.release.code), log: () => {}, baseUrl });

process.env.AJAZZ_UPDATE_TEST_NORESTART = '1';
if (process.argv[2] === 'child') { // the plugin process of the "has stopped" test
  const u = make(process.argv[4], process.argv[3]);
  u.check().then(() => u.install()).then(() => process.exit(u.status === 'installing' ? 0 : 1));
} else if (process.platform !== 'win32') { console.log('Skipped: needs Windows'); } else main().catch((e) => { console.error(e); process.exit(1); });

async function main() {
  console.log(`${config.name}: updates from GitHub`);
  check(isNewer('2.10.0', '2.9.9') && !isNewer('2.1.0', '2.1.0') && !isNewer('2.0.9', '2.1.0'), 'only a higher version counts as newer');
  const bad = ['x', '{}', '{"version":"../../evil","sha256":"' + 'a'.repeat(64) + '"}', '{"version":"3.0.0","sha256":"abc"}'];
  check(bad.every((t) => { try { parseLatest(t); return false; } catch (_) { return true; } }), 'a bad version file is refused');

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'update-test-'));
  const setVersion = (pkg, version) => {
    const f = path.join(pkg, config.folder, config.versionFile);
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), Version: version }, null, 2));
  };
  const release = (label, version, { claim = version, installer } = {}) => {
    const pkg = path.join(base, 'release-' + label);
    stage(pkg);
    setVersion(pkg, version);
    if (installer) fs.writeFileSync(path.join(pkg, 'install.ps1'), installer);
    writeZip(pkg + '.zip', pkg, walk(pkg));
    const data = fs.readFileSync(pkg + '.zip');
    return { data, latest: { version: claim, sha256: crypto.createHash('sha256').update(data).digest('hex'), notes: 'Test notes' } };
  };
  const now = path.join(base, 'now'); // the install zip of the version that was built
  stage(now);
  const CURRENT = versionOf(path.join(now, config.folder));
  const used = path.join(base, 'used'), clean = path.join(base, 'clean'); // a built folder that tests ran in
  fs.cpSync(path.join(now, config.folder), used, { recursive: true });
  const left = [...config.keep.map((k) => (path.extname(k) ? k : k + '/saved.txt')), config.result];
  for (const f of left) { fs.mkdirSync(path.dirname(path.join(used, f)), { recursive: true }); fs.writeFileSync(path.join(used, f), 'test'); }
  stage(clean, used);
  check(walk(clean).join() === walk(now).join() && !left.some((f) => fs.existsSync(path.join(now, config.folder, f))), 'a release never contains logs or saved files');
  const code = `${config.folder}\\${config.release.code}`;
  const sets = {
    good: release('good', '9.0.0'),
    damaged: release('damaged', '9.0.0'),
    wrong: release('wrong', '8.0.0', { claim: '9.0.0' }),
    broken: release('broken', '9.0.0', { installer: `param([string]$PluginsDir,[switch]$NoRestart)\r\nRemove-Item -LiteralPath (Join-Path $PluginsDir '${code}') -Recurse -Force\r\nWrite-Host 'disk full'\r\nexit 1\r\n` }),
    same: { data: Buffer.alloc(0), latest: { version: CURRENT, sha256: 'a'.repeat(64) } },
  };
  sets.damaged.data = Buffer.concat([sets.damaged.data.subarray(0, -9), Buffer.alloc(9)]);
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    const [, set, ...rest] = req.url.split('/'), s = sets[set], file = rest.join('/');
    if (s && file === 'latest.json') return res.end(JSON.stringify(s.latest));
    if (s && file === `releases/${config.id}-${s.latest.version}.zip`) return res.end(s.data);
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = (set) => `http://127.0.0.1:${server.address().port}/${set}/`;

  const run = (script, dir, ...args) => new Promise((done) => execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(now, script), '-PluginsDir', path.dirname(dir), '-NoRestart', ...args], { windowsHide: true }, (err, out) => done({ ok: !err, out })));
  // The plugin's own saved files, one of them deeper than the 260 characters Windows normally allows.
  const long = (p) => '\\\\?\\' + p;
  const saved = (dir) => config.keep.map((k) => (path.extname(k) ? path.join(dir, k) : path.join(dir, k, 'a'.repeat(120), 'b'.repeat(120), 'saved.txt')));
  const before = new Map(); // folder -> files that were there before this plugin was installed
  const install = async (label) => {
    const dir = path.join(base, 'pc-' + label, 'StreamDock', 'plugins', config.folder);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    if (config.release.testSeed) { fs.cpSync(path.join(ROOT, config.release.testSeed), dir, { recursive: true }); before.set(dir, walk(dir)); }
    const r = await run('install.ps1', dir);
    if (!r.ok || versionOf(dir) !== CURRENT) throw new Error('the installer failed: ' + r.out);
    for (const f of saved(dir)) { fs.mkdirSync(long(path.dirname(f)), { recursive: true }); fs.writeFileSync(long(f), 'mine'); }
    return dir;
  };
  const kept = (dir) => saved(dir).filter((f) => { try { return fs.readFileSync(long(f), 'utf8') !== 'mine'; } catch (_) { return true; } });
  const version = (dir) => { try { return versionOf(dir); } catch (_) { return null; } };
  const result = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, config.result), 'utf8')); } catch (_) { return null; } };
  const wait = async (dir) => { for (let i = 0; i < 200 && !result(dir); i++) await sleep(250); await sleep(300); return result(dir); };
  const alone = (dir) => fs.readdirSync(path.dirname(dir)).join() === config.folder;
  const intact = (dir) => version(dir) === CURRENT && config.needs.every((f) => fs.existsSync(path.join(dir, f))) && !kept(dir).length;

  const jobs = [
    async () => {
      const dir = await install('good'), u = make(dir, url('good')), seen = [];
      check(alone(dir), 'install.ps1 installs this version');
      u.on('change', () => seen.push(u.status));
      await u.check();
      check(u.view().available === '9.0.0' && u.view().notes === 'Test notes' && intact(dir), 'a newer version is offered, and the check installs nothing');
      await u.install();
      const r = await wait(dir);
      check(r && r.ok && version(dir) === '9.0.0' && seen.includes('downloading') && seen.includes('installing'), 'the update installs', JSON.stringify([r, u.view()]));
      check(!kept(dir).length, `your files are kept (${config.keep.join(', ')})`, 'lost: ' + kept(dir).join());
      check(alone(dir), 'nothing else is left in the plugins folder', fs.readdirSync(path.dirname(dir)).join());
      const gone = config.release.installer ? await run('uninstall.ps1', dir) : await run('install.ps1', dir, '-Mode', 'uninstall');
      if (before.has(dir)) {
        const was = path.join(ROOT, config.release.testSeed);
        const changed = before.get(dir).filter((f) => !fs.existsSync(path.join(dir, f)) || !fs.readFileSync(path.join(dir, f)).equals(fs.readFileSync(path.join(was, f))));
        check(gone.ok && !changed.length && walk(dir).length === before.get(dir).length, 'uninstall puts the original plugin back exactly', changed.join() + ' | ' + walk(dir).join());
      } else check(gone.ok && !fs.existsSync(dir), 'uninstall removes the plugin', gone.out);
    },
    async () => {
      const dir = await install('stopped');
      const exit = await new Promise((r) => spawn(process.execPath, [__filename, 'child', url('good'), dir], { stdio: 'ignore' }).on('exit', r));
      const r = await wait(dir);
      check(exit === 0 && r && r.ok && version(dir) === '9.0.0', 'the update finishes after the plugin itself has stopped', JSON.stringify([exit, r]));
    },
    async () => {
      const dir = await install('refused');
      for (const [set, why, what] of [['damaged', /checksum/, 'a damaged download'], ['wrong', /not a complete version 9\.0\.0/, 'a zip holding another version']]) {
        const u = make(dir, url(set));
        await u.check(); await u.install();
        check(why.test(u.view().error) && intact(dir), what + ' is refused and changes nothing', u.view().error);
      }
      const u = make(dir, url('same'));
      await u.check(); await u.install();
      check(u.view().available === '' && u.view().checked && !asked.some((x) => /same\/releases/.test(x)), 'nothing is downloaded when up to date');
      const off = make(dir, 'http://127.0.0.1:9/'), none = make(dir, url('unpublished'));
      await off.check(); await none.check();
      check(off.view().status === 'idle' && off.view().error === 'could not reach GitHub' && /nothing is published/.test(none.view().error), 'being offline, or nothing published yet, is reported and harmless', off.view().error + ' | ' + none.view().error);
    },
    async () => {
      const dir = await install('broken'), u = make(dir, url('broken'));
      await u.check(); await u.install();
      const r = await wait(dir);
      check(r && !r.ok && /disk full/.test(r.message) && intact(dir), 'when the installer fails, the old version is put back', JSON.stringify([r, kept(dir)]));
      const again = make(dir, url('broken')); again.readResult();
      check(/disk full/.test(again.view().lastFailure), 'the old version then says why the update failed');
    },
    async () => {
      const dir = await install('locked'), u = make(dir, url('good'));
      // A file another program keeps open without sharing it.
      const target = path.join(dir, config.release.code, 'index.js');
      const holder = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `$f=[IO.File]::Open('${target}','Open','Read','Read'); 'open'; Start-Sleep 60`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      await new Promise((r) => holder.stdout.once('data', r));
      await u.check(); await u.install();
      const r = await wait(dir);
      holder.kill();
      check(r && !r.ok && intact(dir) && alone(dir), 'a file in use leaves the old version whole', JSON.stringify([r, version(dir), kept(dir)]));
    },
    async () => plugin(await install('panel'), url('good'), { version, wait, base }),
  ];
  await Promise.all(jobs.map((j) => j().catch((e) => check(false, 'a test stopped', e.stack))));
  server.close();
  spawnSync('cmd.exe', ['/d', '/c', 'rd', '/s', '/q', long(base)], { windowsHide: true });
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll update checks passed');
  process.exit(failures ? 1 : 0);
}

// The built plugin itself: its settings panel asks for a check and then for the update.
async function plugin(dir, url, { version, wait, base }) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.on('listening', r));
  const states = [];
  const connected = new Promise((done) => wss.on('connection', (sock) => sock.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.event === 'registerPlugin') done(sock);
    if (m.event === 'getGlobalSettings') sock.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: {} } }));
    if (m.event === 'sendToPropertyInspector' && m.payload && m.payload.update) states.push(m.payload.update);
  })));
  const fill = (v) => v.replace(/\$NODE/g, NODE.replace(/\\/g, '/')).replace(/\$SOURCE/g, ROOT.replace(/\\/g, '/')).replace(/\$TEMP/g, base.replace(/\\/g, '/'));
  const env = { ...process.env, AJAZZ_UPDATE_TEST_URL: url };
  for (const [k, v] of Object.entries(config.release.testEnv || {})) env[k] = fill(v); // no real devices or accounts
  const info = JSON.stringify({ application: { version: '3.10.200' }, plugin: {}, devices: [{ id: 'D', name: 'AKP153E', size: { columns: 6, rows: 3 } }] });
  const child = spawn(NODE, [path.join(dir, config.release.code, 'index.js'), '-port', String(wss.address().port), '-pluginUUID', 'U', '-registerEvent', 'registerPlugin', '-info', info], { env, cwd: base, windowsHide: true, stdio: 'ignore' });
  const sock = await Promise.race([connected, sleep(15000)]);
  if (!sock) { child.kill(); return check(false, 'the built plugin starts'); }
  const action = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).Actions[0].UUID;
  const send = (event, payload) => sock.send(JSON.stringify({ event, action, context: 'K', device: 'D', payload }));
  const until = async (fn) => { for (let i = 0; i < 80; i++) { const s = states.find(fn); if (s) return s; await sleep(100); } return null; };
  send('willAppear', { settings: {}, coordinates: { column: 0, row: 0 }, isInMultiAction: false, controller: 'Keypad' });
  await sleep(300);
  send('sendToPlugin', { type: 'hello' });
  const first = await until((s) => s.current);
  check(first && first.current === version(dir), 'the settings panel shows the version', JSON.stringify(first));
  send('sendToPlugin', { type: 'checkUpdate' });
  check(await until((s) => s.available === '9.0.0' && s.status === 'idle'), 'the panel button finds the new version', JSON.stringify(states.slice(-1)));
  send('sendToPlugin', { type: 'installUpdate' });
  const r = await wait(dir);
  check(r && r.ok && version(dir) === '9.0.0' && states.some((s) => s.status === 'installing'), 'the panel button installs it', JSON.stringify([r, states.slice(-1)]));
  sock.close(); wss.close();
  await Promise.race([new Promise((done) => child.on('exit', done)), sleep(3000)]);
  child.kill();
}

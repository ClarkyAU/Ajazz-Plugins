'use strict';
// Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
//
// Tests the Update button of this plugin on Windows: the real update.exe, the built plugin and the
// newest published version, against a local web server and a pretend plugins folder. The Stream Dock
// software and the installed plugins are not touched. Build the plugin first.
//   node updater/update-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { WebSocketServer } = require('ws');
const { Updater, isNewer, parseLatest } = require('./update');
const { stage, versionOf, writeZip, walk } = require('./release');
const config = require('./plugin.json');

const ROOT = path.join(__dirname, '..');
const SEED = config.patch && path.join(ROOT, config.release.testSeed); // a patch: the plugin from the Ajazz store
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
  const release = (label, version, { claim = version, change, old } = {}) => {
    const pkg = path.join(base, 'release-' + label);
    setVersion(stage(pkg, { old }), version);
    if (change) change(pkg);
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
  stage(clean, { built: used });
  check(walk(clean).join() === walk(now).join() && !left.some((f) => fs.existsSync(path.join(now, config.folder, f))), 'a release never contains logs or saved files');
  const sets = {
    good: release('good', '9.0.0'),
    damaged: release('damaged', '9.0.0'),
    wrong: release('wrong', '8.0.0', { claim: '9.0.0' }),
    incomplete: release('incomplete', '9.0.0', { change: (pkg) => fs.rmSync(path.join(pkg, config.folder, config.release.code, 'index.js')) }),
    other: release('other', '9.0.0', { change: (pkg) => fs.writeFileSync(path.join(pkg, 'plugin.json'), JSON.stringify({ ...config, folder: 'com.someone.other.sdPlugin' })) }),
    same: { data: Buffer.alloc(0), latest: { version: CURRENT, sha256: 'a'.repeat(64) } },
    now: release('now', CURRENT, { old: config.release.old }), // as it is published
    plain: release('plain', CURRENT),
  };
  const older = { version: '8.0.0', sha256: 'b'.repeat(64), notes: '' };
  sets.moved = { ...sets.good, says: older }; // latest.json changes between the check and the button
  sets.lagging = { ...sets.good };
  sets.damaged.data = Buffer.concat([sets.damaged.data.subarray(0, -9), Buffer.alloc(9)]);
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    const [, set, ...rest] = req.url.split('/'), s = sets[set], file = rest.join('/');
    if (s && file === 'latest.json') return res.end(JSON.stringify(s.says || s.latest));
    if (s && file === `releases/${config.id}-${s.latest.version}.zip`) return res.end(s.data);
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = (set) => `http://127.0.0.1:${server.address().port}/${set}/`;

  // The plugin's own saved files, one of them deeper than the 260 characters Windows normally allows.
  const long = (p) => '\\\\?\\' + p;
  const saved = (dir) => config.keep.map((k) => (path.extname(k) ? path.join(dir, k) : path.join(dir, k, ...(dir.includes('pc-older') ? [] : ['a'.repeat(120), 'b'.repeat(120)]), 'saved.txt')));
  // update.exe by itself: how a patch gets onto the plugin from the store, and how an update that was cut off is done again.
  const updateExe = (dir, set, version, exe = path.join(now, config.folder, config.release.code, 'update.exe')) => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'PluginUpdate-'));
    fs.copyFileSync(exe, path.join(work, 'update.exe'));
    fs.writeFileSync(path.join(work, 'update.zip'), sets[set].data);
    fs.writeFileSync(path.join(work, 'job.json'), JSON.stringify({ folder: config.folder, result: config.result, version, pluginsDir: path.dirname(dir), noRestart: true }));
    const did = ['check', 'install'].map((step) => spawnSync(path.join(work, 'update.exe'), [step]).status).join();
    fs.rmSync(work, { recursive: true, force: true });
    return did;
  };
  const install = async (label, from = path.join(now, config.folder)) => {
    const dir = path.join(base, 'pc-' + label, 'StreamDock', 'plugins', config.folder);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    if (typeof from === 'function') from(dir);
    else if (!SEED) fs.cpSync(from, dir, { recursive: true });
    else {
      fs.cpSync(SEED, dir, { recursive: true });
      if (updateExe(dir, 'plain', CURRENT) !== '0,0') throw new Error('the patch did not install');
      fs.rmSync(path.join(dir, config.result));
    }
    for (const f of saved(dir)) { fs.mkdirSync(long(path.dirname(f)), { recursive: true }); fs.writeFileSync(long(f), 'mine'); }
    return dir;
  };
  const kept = (dir) => saved(dir).filter((f) => { try { return !/^mine$|^mine.*\n$/s.test(fs.readFileSync(long(f), 'utf8')); } catch (_) { return true; } }); // (a log may go on)
  const version = (dir) => { try { return versionOf(dir); } catch (_) { return null; } };
  const result = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, config.result), 'utf8')); } catch (_) { return null; } };
  const wait = async (dir) => { for (let i = 0; i < 200 && !result(dir); i++) await sleep(250); await sleep(300); return result(dir); };
  const alone = (dir) => fs.readdirSync(path.dirname(dir)).join() === config.folder;
  const intact = (dir) => version(dir) === CURRENT && config.needs.every((f) => fs.existsSync(path.join(dir, f))) && !kept(dir).length;

  const jobs = [
    async () => {
      const dir = await install('good'), u = make(dir, url('good')), seen = [];
      u.on('change', () => seen.push(u.status));
      await u.check();
      check(u.view().available === '9.0.0' && u.view().notes === 'Test notes' && intact(dir), 'a newer version is offered, and the check installs nothing');
      await u.install();
      const r = await wait(dir);
      check(r && r.ok && version(dir) === '9.0.0' && seen.includes('downloading') && seen.includes('installing'), 'the update installs', JSON.stringify([r, u.view()]));
      check(!kept(dir).length, `your files are kept (${config.keep.join(', ')})`, 'lost: ' + kept(dir).join());
      check(alone(dir), 'nothing else is left in the plugins folder', fs.readdirSync(path.dirname(dir)).join());
      const next = make(dir, url('good'));
      next.readResult(); await sleep(1000); next.tidy();
      check(r && /PluginUpdate-/.test(r.work) && !fs.existsSync(r.work), 'the temporary folder is deleted afterwards', r && r.work);
    },
    async () => {
      const dir = await install('stopped');
      const exit = await new Promise((r) => spawn(process.execPath, [__filename, 'child', url('good'), dir], { stdio: 'ignore' }).on('exit', r));
      const r = await wait(dir);
      check(exit === 0 && r && r.ok && version(dir) === '9.0.0', 'the update finishes after the plugin itself has stopped', JSON.stringify([exit, r]));
    },
    async () => {
      const dir = await install('refused');
      for (const [set, why, what] of [['damaged', /checksum/, 'a damaged download'], ['wrong', /not a complete version 9\.0\.0/, 'a zip holding another version'],
        ['incomplete', /not a complete version 9\.0\.0/, 'a zip with a file missing'], ['other', /another plugin/, 'a zip holding another plugin']]) {
        const u = make(dir, url(set));
        await u.check(); await u.install();
        check(why.test(u.view().error) && intact(dir) && !u.work, what + ' is refused and changes nothing', u.view().error);
      }
      const u = make(dir, url('same'));
      await u.check(); await u.install();
      check(u.view().available === '' && u.view().checked && !asked.some((x) => /same\/releases/.test(x)), 'nothing is downloaded when up to date');
      const off = make(dir, 'http://127.0.0.1:9/'), none = make(dir, url('unpublished'));
      await off.check(); await none.check();
      check(off.view().status === 'idle' && off.view().error === 'could not reach GitHub' && /nothing is published/.test(none.view().error), 'being offline, or nothing published yet, is reported and harmless', off.view().error + ' | ' + none.view().error);
    },
    async () => {
      const dir = await install('moved'), u = make(dir, url('moved'));
      await u.check();
      const offered = u.view().available;
      delete sets.moved.says; // 9.0.0 is published after the check
      await u.install();
      const r = await wait(dir);
      check(offered === '8.0.0' && r && r.ok && version(dir) === '9.0.0' && !kept(dir).length, 'a version published after the check is the one that gets installed', JSON.stringify([offered, r, u.view()]));
    },
    async () => {
      const dir = await install('lagging'), u = make(dir, url('lagging'));
      await u.check();
      sets.lagging.says = older; // GitHub answers with an old copy
      await u.install();
      const r = await wait(dir);
      check(r && r.ok && version(dir) === '9.0.0', 'never one older than the button said', JSON.stringify([r, u.view()]));
      const gone = make(await install('gone'), url('good'));
      await gone.check();
      gone.baseUrl = 'http://127.0.0.1:9/';
      await gone.install();
      check(gone.view().error === 'could not reach GitHub' && gone.view().available === '9.0.0' && intact(gone.pluginDir), 'offline when the button is pressed: nothing changes, and it can be pressed again', JSON.stringify(gone.view()));
    },
    async () => {
      // An update that was cut off between its two renames, for example by a power cut.
      const cut = await install('cut-off');
      fs.renameSync(cut, cut + '.old'); fs.mkdirSync(cut + '.new');
      const did = updateExe(cut, 'good', '9.0.0', path.join(cut + '.old', config.release.code, 'update.exe'));
      check(did === '0,0' && version(cut) === '9.0.0' && !kept(cut).length && alone(cut), 'after an install that was cut off half way, the next one still finds your files', fs.readdirSync(path.dirname(cut)).join());
      check(updateExe(cut, 'now', CURRENT) === '0,0' && version(cut) === CURRENT && !kept(cut).length, 'update.exe installs the zip as it is published');
    },
    async () => {
      const dir = await install('locked'), u = make(dir, url('good'));
      // A file another program keeps open without sharing it.
      const target = path.join(dir, config.release.code, 'index.js');
      const holder = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', "$f=[IO.File]::Open($env:HELD,'Open','Read','Read'); 'open'; Start-Sleep 60"], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, HELD: target } });
      await new Promise((r) => holder.stdout.once('data', r));
      await u.check(); await u.install();
      const r = await wait(dir);
      holder.kill();
      check(r && !r.ok && intact(dir) && alone(dir), 'a file in use leaves the old version whole', JSON.stringify([r, version(dir), kept(dir)]));
      const again = make(dir, url('good')); again.readResult();
      check(/still in use/.test(again.view().lastFailure), 'the old version then says why the update failed', again.view().lastFailure);
      check(u.status === 'installing' && u.stillHere() === 'idle' && /still in use/.test(u.view().lastFailure) && !u.view().error, 'so does a plugin that was never stopped', JSON.stringify(u.view()));
      check(again.stillHere() === 'idle' && !again.view().error, '(and that does nothing when no update is running)');
    },
    async () => plugin(await install('panel'), url('good'), '9.0.0', { version, wait, base }),
    async () => {
      // The newest version that was published before this one updates itself to the version that was just built.
      const older = fs.readdirSync(path.join(ROOT, '..', 'releases')).map((f) => (f.startsWith(config.id + '-') && /-(\d+\.\d+\.\d+)\.zip$/.exec(f) || [])[1])
        .filter((v) => v && isNewer(CURRENT, v)).sort((a, b) => (isNewer(a, b) ? -1 : 1))[0];
      if (!older) return console.log('  --   no older version to update from yet');
      const zip = path.join(ROOT, '..', 'releases', `${config.id}-${older}.zip`);
      let un = path.join(base, 'older');
      execFileSync(POWERSHELL, ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${un}'`]);
      if (!fs.existsSync(path.join(un, config.folder))) un = path.join(un, fs.readdirSync(un)[0]); // some have everything in one folder
      const dir = await install('older', !SEED ? path.join(un, config.folder) : (to) => {
        fs.cpSync(SEED, to, { recursive: true });
        execFileSync(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(un, 'install.ps1'), '-PluginsDir', path.dirname(to), '-NoRestart']);
      });
      await plugin(dir, url('now'), CURRENT, { version, wait, base, from: older });
      check(!kept(dir).length && alone(dir), `and your files are kept coming from ${older}`, 'lost: ' + kept(dir).join() + ' ' + fs.readdirSync(path.dirname(dir)).join());
    },
    async () => {
      if (!SEED) return;
      const dir = await install('patch'), added = (f) => f.startsWith(config.release.code + '/');
      const wrong = (a, b) => walk(a).filter((f) => !added(f) && !config.patch.changes.some((c) => new RegExp('^' + c.file.replace(/[.]/g, '\\.').replace('*', '[^/]+') + '$').test(f)) && !(fs.existsSync(path.join(b, f)) && fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f)))));
      check(!wrong(dir, SEED).length && !wrong(SEED, dir).length, 'the patch leaves the other files of the store plugin alone', [...wrong(dir, SEED), ...wrong(SEED, dir)].join());
      const differ = Object.entries(config.release.testPatched || {}).filter(([f, want]) => !fs.readFileSync(path.join(dir, f)).equals(fs.readFileSync(path.join(ROOT, want))));
      check(!differ.length, 'and changes its files exactly as before', differ.join());
      const texts = () => walk(dir).filter((f) => !added(f)).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('\0'), once = texts();
      check(updateExe(dir, 'plain', CURRENT) === '0,0' && texts() === once, 'installing it twice adds it once');
      const other = path.join(base, 'pc-changed', config.folder), manifest = path.join(other, 'manifest.json');
      fs.cpSync(SEED, other, { recursive: true });
      fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('"CodePath"', '"CodePathNew"'));
      const before = walk(other).join() + fs.readFileSync(manifest);
      check(updateExe(other, 'plain', CURRENT) === '0,1' && walk(other).join() + fs.readFileSync(manifest) === before, 'a store plugin the patch does not know is left as it is');
    },
  ];
  await Promise.all(jobs.map((j) => j().catch((e) => check(false, 'a test stopped', e.stack))));
  server.close();
  spawnSync('cmd.exe', ['/d', '/c', 'rd', '/s', '/q', long(base)], { windowsHide: true });
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll update checks passed');
  process.exit(failures ? 1 : 0);
}

// A plugin itself: its settings panel asks for a check and then for the update.
async function plugin(dir, url, newer, { version, wait, base, from }) {
  const who = from ? `version ${from}: ` : '';
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.on('listening', r));
  const states = [];
  const connected = new Promise((done) => wss.on('connection', (sock) => sock.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.event === 'registerPlugin') done(sock);
    if (m.event === 'getGlobalSettings') sock.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: {} } }));
    if (m.event === 'sendToPropertyInspector' && m.payload && m.payload.update) states.push(m.payload.update);
  })));
  const fill = (v) => v.replace(/\$NODE/g, NODE.replace(/\\/g, '/')).replace(/\$SOURCE/g, ROOT.replace(/\\/g, '/')).replace(/\$TEMP/g, base.replace(/\\/g, '/')).replace(/\$URL/g, url);
  const env = { ...process.env, AJAZZ_UPDATE_TEST_URL: url };
  for (const [k, v] of Object.entries({ ...config.release.testEnv, ...(from && config.release.old && config.release.old.testEnv) })) env[k] = fill(v); // no real devices or accounts
  const info = JSON.stringify({ application: { version: '3.10.200' }, plugin: {}, devices: [{ id: 'D', name: 'AKP153E', size: { columns: 6, rows: 3 } }] });
  const child = spawn(NODE, [path.join(dir, config.release.code, 'index.js'), '-port', String(wss.address().port), '-pluginUUID', 'U', '-registerEvent', 'registerPlugin', '-info', info], { env, cwd: base, windowsHide: true, stdio: 'ignore' });
  const sock = await Promise.race([connected, sleep(15000)]);
  if (!sock) { child.kill(); return check(false, who + 'the plugin starts'); }
  const action = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).Actions[0].UUID;
  const send = (event, payload) => sock.send(JSON.stringify({ event, action, context: 'K', device: 'D', payload }));
  const until = async (fn) => { for (let i = 0; i < 80; i++) { const s = states.find(fn); if (s) return s; await sleep(100); } return null; };
  send('willAppear', { settings: {}, coordinates: { column: 0, row: 0 }, isInMultiAction: false, controller: 'Keypad' });
  await sleep(300);
  send('sendToPlugin', { type: config.release.testHello || 'hello' });
  const first = await until((s) => s.current);
  check(first && first.current === version(dir), who + 'the settings panel shows the version', JSON.stringify(first));
  send('sendToPlugin', { type: 'checkUpdate' });
  check(await until((s) => s.available === newer && s.status === 'idle'), who + 'the panel button finds the new version', JSON.stringify(states.slice(-1)));
  send('sendToPlugin', { type: 'installUpdate' });
  const r = await wait(dir);
  check(r && r.ok && version(dir) === newer && states.some((s) => s.status === 'installing'), who + 'the panel button installs it', JSON.stringify([r, states.slice(-1)]));
  sock.close(); wss.close();
  await Promise.race([new Promise((done) => child.on('exit', done)), sleep(3000)]);
  child.kill();
}

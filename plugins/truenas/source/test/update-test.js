'use strict';
// Tests the Update button's work (src/update.js + update.ps1) against a local
// web server and a pretend plugins folder. Needs Windows PowerShell.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { Updater, isNewer, parseLatest } = require('../src/update');

const ROOT = path.resolve(__dirname, '..');
const NAME = 'com.clarkyau.truenas.sdPlugin';
const PKG = 'TrueNAS-for-Ajazz';
const BUILT = path.join(ROOT, 'build', PKG, NAME);
const { version: CURRENT } = require('../package.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (c, m, extra = '') => { console.log((c ? '  ok   ' : '  FAIL ') + m + (c ? '' : ' ' + extra)); if (!c) failures++; };

if (process.argv[2] === 'child') { // the plugin process of the "survives" test
  const [, , , url, dir] = process.argv;
  const u = new Updater({ current: CURRENT, pluginDir: dir, scriptDir: path.join(dir, 'plugin'), log: () => {}, baseUrl: url });
  u.check().then(() => u.install()).then(() => process.exit(u.status === 'installing' ? 0 : 1));
} else main().catch((e) => { console.error(e); process.exit(1); });

function newVersion(base, label, version, { claim = version, installer = null } = {}) {
  const pkg = path.join(base, 'make-' + label, PKG);
  fs.mkdirSync(pkg, { recursive: true });
  fs.cpSync(BUILT, path.join(pkg, NAME), { recursive: true });
  const man = path.join(pkg, NAME, 'manifest.json');
  fs.writeFileSync(man, fs.readFileSync(man, 'utf8').replace(`"Version": "${CURRENT}"`, `"Version": "${version}"`));
  if (installer) fs.writeFileSync(path.join(pkg, 'installer.ps1'), installer);
  else fs.copyFileSync(path.join(ROOT, 'build', PKG, 'installer.ps1'), path.join(pkg, 'installer.ps1'));
  const zip = path.join(base, label + '.zip');
  execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, PKG], { cwd: path.dirname(pkg) });
  const data = fs.readFileSync(zip);
  return { data, latest: { version: claim, sha256: crypto.createHash('sha256').update(data).digest('hex'), notes: 'Test notes' } };
}

async function main() {
  console.log('Updates from GitHub');
  check(isNewer('2.10.0', '2.9.9') && !isNewer('2.1.0', '2.1.0') && !isNewer('2.0.9', '2.1.0'), 'only a higher version counts as newer');
  const bad = ['x', '{}', '{"version":"../../evil","sha256":"' + 'a'.repeat(64) + '"}', '{"version":"3.0.0","sha256":"abc"}'];
  check(bad.every((t) => { try { parseLatest(t); return false; } catch (_) { return true; } }), 'a bad version file is refused');
  if (process.platform !== 'win32') { console.log('  skip installing: needs Windows'); process.exit(failures ? 1 : 0); }

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-update-'));
  process.env.TRUENAS_UPDATE_NORESTART = '1';
  const broken = 'param([string]$Mode,[string]$PluginsDir,[switch]$NoRestart)\r\nRemove-Item -LiteralPath (Join-Path $PluginsDir "com.clarkyau.truenas.sdPlugin\\plugin") -Recurse -Force\r\nWrite-Host "disk full"\r\nexit 1\r\n';
  const sets = {
    good: newVersion(base, 'good', '9.0.0'),
    damaged: newVersion(base, 'damaged', '9.0.0'),
    wrong: newVersion(base, 'wrong', '8.0.0', { claim: '9.0.0' }),
    broken: newVersion(base, 'broken', '9.0.0', { installer: broken }),
    same: { data: Buffer.alloc(0), latest: { version: CURRENT, sha256: 'a'.repeat(64) } }
  };
  sets.damaged.data = Buffer.concat([sets.damaged.data.subarray(0, -9), Buffer.alloc(9)]);
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    const [, set, ...rest] = req.url.split('/');
    const s = sets[set], file = rest.join('/');
    if (s && file === 'latest.json') return res.end(JSON.stringify(s.latest));
    if (s && file === `releases/com.clarkyau.truenas-${s.latest.version}.zip`) return res.end(s.data);
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = (set) => `http://127.0.0.1:${server.address().port}/${set}/`;

  const setup = (label) => { // a plugins folder with this version in it
    const dir = path.join(base, 'pc-' + label, 'StreamDock', 'plugins', NAME);
    fs.cpSync(BUILT, dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'cache'));
    fs.writeFileSync(path.join(dir, 'cache', 'keep.txt'), 'x');
    fs.writeFileSync(path.join(dir, 'plugin.log'), 'old log\n');
    return dir;
  };
  const version = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).Version; } catch (_) { return null; } };
  const result = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'update-result.json'), 'utf8')); } catch (_) { return null; } };
  const wait = async (dir) => { for (let i = 0; i < 120 && !result(dir); i++) await sleep(250); await sleep(300); return result(dir); };
  const make = (set, dir) => new Updater({ current: CURRENT, pluginDir: dir, scriptDir: path.join(dir, 'plugin'), log: () => {}, baseUrl: url(set) });
  const intact = (dir) => version(dir) === CURRENT && fs.existsSync(path.join(dir, 'plugin', 'index.js'));

  await Promise.all([
    (async () => {
      const dir = setup('good'), u = make('good', dir), seen = [];
      u.on('change', () => seen.push(u.status));
      await u.check();
      check(u.view().available === '9.0.0' && u.view().notes === 'Test notes' && intact(dir), 'a newer version is offered, and nothing is installed by the check');
      await u.install();
      const r = await wait(dir);
      check(r && r.ok && version(dir) === '9.0.0' && seen.includes('downloading') && seen.includes('installing'), 'the update installs', JSON.stringify([r, u.view()]));
      check(fs.existsSync(path.join(dir, 'cache', 'keep.txt')) && fs.existsSync(path.join(dir, 'plugin.log')), 'the icon cache and the log are kept');
      check(fs.readdirSync(path.dirname(dir)).join() === NAME, 'nothing else is left in the plugins folder', fs.readdirSync(path.dirname(dir)).join());
    })(),
    (async () => {
      const dir = setup('survive');
      const code = await new Promise((r) => spawn(process.execPath, [__filename, 'child', url('good'), dir], { stdio: 'ignore' }).on('exit', r));
      const r = await wait(dir);
      check(code === 0 && r && r.ok && version(dir) === '9.0.0', 'the update finishes after the plugin itself has stopped', JSON.stringify(r));
    })(),
    (async () => {
      const dir = setup('damaged'), u = make('damaged', dir);
      await u.check(); await u.install();
      check(/checksum/.test(u.view().error) && intact(dir), 'a damaged download is refused and changes nothing', u.view().error);
    })(),
    (async () => {
      const dir = setup('wrong'), u = make('wrong', dir);
      await u.check(); await u.install();
      check(/not a complete version 9\.0\.0/.test(u.view().error) && intact(dir), 'a zip holding another version is refused', u.view().error);
    })(),
    (async () => {
      const dir = setup('broken'), u = make('broken', dir);
      await u.check(); await u.install();
      const r = await wait(dir);
      check(r && !r.ok && /disk full/.test(r.message) && intact(dir), 'when the installer fails, the old version is put back', JSON.stringify(r));
      const again = make('broken', dir); again.start();
      check(/disk full/.test(again.view().lastFailure), 'the old version then says why the update failed');
    })(),
    (async () => {
      const dir = setup('locked'), u = make('good', dir);
      const file = fs.openSync(path.join(dir, 'static', 'plugin.png'), 'r'); // a file that stays in use
      await u.check(); await u.install();
      const r = await wait(dir);
      fs.closeSync(file);
      check(r && !r.ok && /still in use/.test(r.message) && intact(dir) && fs.readdirSync(path.dirname(dir)).join() === NAME, 'a file in use leaves the old version whole', JSON.stringify(r));
    })(),
    (async () => {
      const dir = setup('same'), u = make('same', dir);
      await u.check(); await u.install();
      check(u.view().available === '' && u.view().checked && !asked.some((x) => /same\/releases/.test(x)), 'nothing is downloaded when up to date');
      const off = new Updater({ current: CURRENT, pluginDir: dir, scriptDir: dir, log: () => {}, baseUrl: 'http://127.0.0.1:9/' });
      await off.check();
      check(off.view().status === 'idle' && off.view().error === 'could not reach GitHub', 'being offline is reported and harmless', off.view().error);
    })()
  ]);
  const left = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('TrueNASUpdate-'));
  check(left.length === 0, 'temporary folders are cleaned up', left.join());
  server.close();
  try { fs.rmSync(base, { recursive: true, force: true }); } catch (_) { /* temp */ }
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}

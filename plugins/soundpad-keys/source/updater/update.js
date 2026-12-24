'use strict';
// Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
//
// Updates from GitHub, started only by the Update button in the settings panel.
//   1. check():   reads latest.json (version, sha256, notes) from the repo.
//   2. install(): reads latest.json again, as step 1 can be a day old. Then it
//                 downloads the newest zip and checks its sha256. A copy of
//                 update.exe, outside the plugin folder, unpacks it and checks
//                 it really is this plugin and version.
//   3. update.exe closes the Stream Dock software, swaps the plugin folder and
//      starts the software again. If that fails, the old version stays.
// Nothing on the PC changes until step 3.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const EventEmitter = require('events');
const web = require('./web');

const REPO = 'https://raw.githubusercontent.com/ClarkyAU/Ajazz-Plugins/main/plugins/';
const DAY = 24 * 3600 * 1000;
const RETRY = 15 * 60 * 1000; // when GitHub could not be reached
const MAX_ZIP = 50 * 1024 * 1024;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const TEMP = path.join(os.tmpdir(), 'PluginUpdate-');

function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Returns { version, sha256, notes } or throws. The download address is built
// from the version, never taken from the file.
function parseLatest(text) {
  let j;
  try { j = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (_) { throw new Error('the version file on GitHub could not be read'); }
  if (!j || !VERSION.test(j.version) || !/^[0-9a-f]{64}$/i.test(j.sha256)) throw new Error('the version file on GitHub is not valid');
  return { version: j.version, sha256: j.sha256.toLowerCase(), notes: String(j.notes || '').slice(0, 300) };
}

async function get(url, limit, timeout) {
  let res;
  try { res = await web.get(url, { limit, timeout, headers: { 'User-Agent': 'Ajazz-Plugins-updater', 'Cache-Control': 'no-cache' } }); } catch (e) {
    if (/larger than/.test(e.message)) throw e;
    throw Object.assign(new Error('could not reach GitHub'), { why: e.message });
  }
  if (res.status !== 200) throw new Error(res.status === 404 ? 'nothing is published for this plugin on GitHub yet' : `GitHub answered ${res.status}`);
  return res.body;
}
const inLog = (e) => e.message + (e.why ? ` (${e.why})` : '');

class Updater extends EventEmitter {
  // config: this plugin's updater/plugin.json. pluginDir: its .sdPlugin folder.
  // scriptDir: where update.exe is.
  constructor({ config, current, pluginDir, scriptDir, log, baseUrl }) {
    super();
    const test = process.env.AJAZZ_UPDATE_TEST_URL; // tests: this PC only
    this.baseUrl = baseUrl || (/^http:\/\/127\.0\.0\.1:\d+\//.test(test || '') ? test : `${REPO}${config.repoFolder}/`);
    this.config = config;
    this.current = current;
    this.pluginDir = pluginDir;
    this.scriptDir = scriptDir;
    this.log = log;
    this.latest = null;
    this.status = 'idle'; // idle | checking | downloading | installing
    this.error = '';
    this.checkedAt = 0;
    this.lastFailure = '';
  }

  // What the settings panel shows.
  view() {
    const newer = this.latest && isNewer(this.latest.version, this.current);
    return {
      current: this.current, status: this.status, error: this.error, checked: this.checkedAt > 0,
      available: newer ? this.latest.version : '', notes: newer ? this.latest.notes : '', lastFailure: this.lastFailure,
    };
  }

  // A message from the settings panel. Returns true if it was for the updater.
  onPanel(type) {
    if (type === 'checkUpdate') this.check();
    else if (type === 'installUpdate') this.install();
    else return false;
    return true;
  }

  set(status, error = '') { this.status = status; this.error = error; this.emit('change'); }

  start() {
    this.readResult();
    const next = async () => { await this.check(); setTimeout(next, this.error ? RETRY : DAY).unref(); };
    // The outcome again: after a failed update this version may start before update.exe has written why.
    setTimeout(() => { this.readResult(); this.tidy(); next(); }, 20000).unref();
  }

  // update.exe leaves its outcome here. A failure is shown by the old version.
  readResult() {
    let text;
    try { text = fs.readFileSync(path.join(this.pluginDir, this.config.result), 'utf8').replace(/^\uFEFF/, ''); } catch (_) { return; } // no update has run
    if (text === this.resultText) return;
    this.resultText = text;
    try {
      const r = JSON.parse(text);
      this.work = r.work;
      if (!r.ok) this.lastFailure = String(r.message || 'unknown reason').slice(0, 200);
      this.log('last update: ' + (r.ok ? 'installed ' + r.version : 'failed: ' + r.message));
    } catch (_) { /* half written */ }
  }

  // Deletes the temporary folder of the last update: update.exe can't delete itself.
  tidy() {
    const dir = this.work && path.resolve(String(this.work));
    if (!dir || !dir.startsWith(TEMP) || path.dirname(dir) !== path.dirname(TEMP)) return;
    this.work = null;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* temp folder */ }
  }

  async readLatest() { return parseLatest((await get(this.baseUrl + 'latest.json', 65536, 15000)).toString('utf8')); }

  async check() {
    if (this.status !== 'idle') return;
    this.set('checking');
    try {
      this.latest = await this.readLatest();
      this.checkedAt = Date.now();
      if (isNewer(this.latest.version, this.current)) this.log(`version ${this.latest.version} is available`);
      this.set('idle');
    } catch (e) {
      this.log('update check failed: ' + inLog(e));
      this.set('idle', e.message);
    }
  }

  async install() {
    const offered = this.latest;
    if (this.status !== 'idle' || !offered || !isNewer(offered.version, this.current)) return;
    this.lastFailure = '';
    this.set('downloading');
    let work = null;
    try {
      // The newest one now, but never older than what the button says: GitHub can answer with an old copy for some minutes.
      const now = await this.readLatest();
      const target = this.latest = isNewer(offered.version, now.version) ? offered : now;
      const zip = await get(`${this.baseUrl}releases/${this.config.id}-${target.version}.zip`, MAX_ZIP, 120000);
      if (crypto.createHash('sha256').update(zip).digest('hex') !== target.sha256) throw new Error('the download was damaged (checksum does not match)');
      work = fs.mkdtempSync(TEMP);
      const exe = path.join(work, 'update.exe');
      fs.writeFileSync(path.join(work, 'update.zip'), zip);
      fs.copyFileSync(path.join(this.scriptDir, 'update.exe'), exe);
      const { folder, result } = this.config;
      fs.writeFileSync(path.join(work, 'job.json'), JSON.stringify({
        folder, result, version: target.version,
        pluginsDir: path.dirname(this.pluginDir), noRestart: !!process.env.AJAZZ_UPDATE_TEST_NORESTART,
      }));
      await new Promise((resolve, reject) => {
        execFile(exe, ['check'], { windowsHide: true, timeout: 90000 }, (err, stdout) => (err ? reject(new Error((stdout.trim() || err.message).slice(0, 200))) : resolve()));
      });
      this.log(`installing version ${target.version}`);
      // "detached", so it carries on when the software and this plugin stop.
      const child = spawn(exe, ['install'], { cwd: work, detached: true, stdio: 'ignore', windowsHide: true });
      await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
      child.unref();
      this.set('installing');
      work = null; // needed until the next start: see tidy
      setTimeout(() => this.stillHere(), 90000).unref();
    } catch (e) {
      if (work) { this.work = work; this.tidy(); }
      this.log('update failed: ' + inLog(e));
      this.set('idle', e.message);
    }
  }

  // Normally this process is stopped within seconds of the update. If not, say why.
  stillHere() {
    if (this.status === 'installing') {
      this.readResult();
      this.set('idle', this.lastFailure ? '' : 'the installer did not start');
    }
    return this.status;
  }
}

module.exports = { Updater, isNewer, parseLatest };

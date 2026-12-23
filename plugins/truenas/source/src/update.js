'use strict';
// Updates from GitHub, started only by the Update button in the settings panel.
//
//   1. check():   reads latest.json (version, sha256, notes) from the repo.
//   2. install(): downloads that version's build zip, checks its sha256,
//                 unpacks it and checks it really is this plugin and version.
//   3. update.ps1 (a copy, outside the plugin folder) then runs the new
//      version's own installer.ps1, which closes the Stream Dock software,
//      replaces the plugin and starts it again. If that fails, update.ps1 puts
//      the old version back.
//
// Nothing on the PC changes until step 3.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const EventEmitter = require('events');

const BASE_URL = 'https://raw.githubusercontent.com/ClarkyAU/Ajazz-Plugins/main/plugins/truenas/';
const ID = 'com.clarkyau.truenas';
const DAY = 24 * 3600 * 1000;
const MAX_ZIP = 50 * 1024 * 1024;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];

function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Returns { version, sha256, notes } or throws. The download address is built
// from the version, never taken from the file.
function parseLatest(text) {
  let j;
  try { j = JSON.parse(text); } catch (_) { throw new Error('the version file on GitHub could not be read'); }
  if (!j || !VERSION.test(j.version) || !/^[0-9a-f]{64}$/i.test(j.sha256)) throw new Error('the version file on GitHub is not valid');
  return { version: j.version, sha256: j.sha256.toLowerCase(), notes: String(j.notes || '').slice(0, 300) };
}

async function get(url, limit, timeout) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': 'TrueNAS-StreamDock-plugin' }, cache: 'no-store' });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > limit) throw new Error('the download is larger than expected');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const friendly = (e) => (/fetch failed|timeout|aborted|terminated/i.test(`${e.name} ${e.message}`) ? 'could not reach GitHub' : e.message);

class Updater extends EventEmitter {
  constructor({ current, pluginDir, scriptDir, log, baseUrl = BASE_URL }) {
    super();
    this.current = current;
    this.pluginDir = pluginDir;
    this.scriptDir = scriptDir;
    this.log = log;
    this.baseUrl = baseUrl;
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
      available: newer ? this.latest.version : '', notes: newer ? this.latest.notes : '', lastFailure: this.lastFailure
    };
  }

  set(status, error = '') { this.status = status; this.error = error; this.emit('change'); }

  start() {
    // A failed update leaves its reason here for the old version to show.
    try {
      const r = JSON.parse(fs.readFileSync(path.join(this.pluginDir, 'update-result.json'), 'utf8').replace(/^\uFEFF/, ''));
      if (!r.ok) this.lastFailure = String(r.message || 'unknown reason').slice(0, 200);
      this.log('last update: ' + (r.ok ? 'installed ' + r.version : 'failed: ' + r.message));
    } catch (_) { /* no update has run */ }
    setTimeout(() => this.check(), 20000).unref();
    setInterval(() => this.check(), DAY).unref();
  }

  async check() {
    if (this.status !== 'idle') return;
    this.set('checking');
    try {
      this.latest = parseLatest((await get(this.baseUrl + 'latest.json', 65536, 15000)).toString('utf8').replace(/^\uFEFF/, ''));
      this.checkedAt = Date.now();
      if (isNewer(this.latest.version, this.current)) this.log(`version ${this.latest.version} is available`);
      this.set('idle');
    } catch (e) {
      this.log('update check failed: ' + e.message);
      this.set('idle', friendly(e));
    }
  }

  async install() {
    const target = this.latest;
    if (this.status !== 'idle' || !target || !isNewer(target.version, this.current)) return;
    this.lastFailure = '';
    this.set('downloading');
    let work = null;
    try {
      const zip = await get(`${this.baseUrl}releases/${ID}-${target.version}.zip`, MAX_ZIP, 120000);
      if (crypto.createHash('sha256').update(zip).digest('hex') !== target.sha256) throw new Error('the download was damaged (checksum does not match)');
      // The plugin ID must not be in this path: installer.ps1 stops every process
      // that has it on its command line, and that would include update.ps1.
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'TrueNASUpdate-'));
      fs.writeFileSync(path.join(work, 'update.zip'), zip);
      fs.copyFileSync(path.join(this.scriptDir, 'update.ps1'), path.join(work, 'update.ps1'));
      await this.powershell(work, ['-Step', 'Unpack', '-Version', target.version]);
      this.log(`installing version ${target.version}`);
      this.set('installing');
      await this.launch(work, target.version);
      work = null; // update.ps1 cleans up from here
      // Normally this process is stopped within seconds. If not, say so.
      setTimeout(() => { if (this.status === 'installing') this.set('idle', 'the installer did not start'); }, 90000).unref();
    } catch (e) {
      if (work) { try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) { /* temp folder */ } }
      this.log('update failed: ' + e.message);
      this.set('idle', friendly(e));
    }
  }

  powershell(work, args) {
    return new Promise((resolve, reject) => {
      execFile(POWERSHELL, [...PS_ARGS, path.join(work, 'update.ps1'), ...args], { windowsHide: true, timeout: 90000 }, (err, stdout, stderr) => {
        if (!err) return resolve();
        reject(new Error((stdout.trim().split('\n').pop() || stderr.trim() || err.message).trim().slice(0, 200)));
      });
    });
  }

  // update.ps1 starts itself again in a hidden window that does not belong to
  // this process, so it carries on when the software and this plugin stop.
  // (Node's own "detached" gives no console, and PowerShell then does nothing.)
  launch(work, version) {
    const args = ['-Step', 'Start', '-Version', version, '-PluginsDir', path.dirname(this.pluginDir)];
    if (process.env.TRUENAS_UPDATE_NORESTART) args.push('-NoRestart'); // tests
    return this.powershell(work, args);
  }
}

module.exports = { Updater, isNewer, parseLatest };

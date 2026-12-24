'use strict';
// All devices: the list from the cloud (saved in devices.json, so the keys work without the cloud), where each one is
// on the network, its connection, and the cloud as a fallback.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { TuyaDevice } = require('./device');
const { TuyaCloud, REGIONS } = require('./cloud');
const { Discovery } = require('./discovery');
const model = require('./model');
const { log, dir } = require('../log');

const FILE = path.join(dir, 'devices.json'); // the Moza R5 plugin reads this file too
const HISTORY_MAX = 180;

// Events: change (something to draw or to tell the settings panel), failed (a device that didn't do what was asked).
class Hub extends EventEmitter {
  constructor() {
    super();
    // id -> { info, ip, version, conn, link, cloudOnline, history, reported: what the device said, dps: with what was just asked }
    this.devices = new Map();
    this.wanted = new Map(); // id of a device on the deck -> whether to ask for its power
    this.creds = '';
    this.cloud = null;
    this.account = { state: 'none', message: 'Not set up yet', region: null, kind: '' };
    this.discovery = new Discovery((found) => this.onFound(found));
  }

  // ------------------------------------------------------------ the saved list

  load() {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return; } // nothing saved yet
    for (const { ip, version, ...info } of saved.devices || []) Object.assign(this.put(info), { ip: ip || '', version: version || '' });
    this.account.region = saved.region || null;
    log(`loaded ${this.devices.size} devices from devices.json`);
  }

  save() {
    const devices = [...this.devices.values()].map(({ info, ip, version }) => ({ ...info, ip, version }));
    try {
      fs.writeFileSync(FILE + '.tmp', JSON.stringify({ region: this.account.region, devices }, null, 1));
      fs.renameSync(FILE + '.tmp', FILE);
    } catch (e) {
      log(`could not save devices.json: ${e.message}`);
    }
  }

  put(info) {
    let e = this.devices.get(info.id);
    if (!e) {
      e = { ip: '', version: '', link: 'offline', history: [], reported: {}, dps: {}, asked: {} };
      this.devices.set(info.id, e);
    }
    e.info = info;
    if (e.conn) e.conn.update({ key: info.key });
    return e;
  }

  // ------------------------------------------------------------ account and cloud

  setCredentials({ accessId, accessSecret, region }) {
    const creds = JSON.stringify([accessId, accessSecret, region]);
    if (creds === this.creds) return;
    this.creds = creds;
    this.refreshing = null; // that was with the old details
    this.cloud = accessId && accessSecret ? new TuyaCloud({ accessId, accessSecret, region, lastRegion: this.account.region }) : null;
    if (this.cloud) this.refresh();
    else if (this.devices.size) this.setAccount('cached', 'Using saved device list');
    else this.setAccount('none', 'Not set up yet');
  }

  setAccount(state, message, kind = '') {
    Object.assign(this.account, { state, message, kind });
    for (const e of this.devices.values()) this.updateLink(e);
    this.emit('change');
  }

  /** Get the device list (names, local keys, data points) from the cloud. */
  refresh() {
    if (this.refreshing) return;
    if (!this.cloud) return this.setAccount('none', 'Enter your Access ID and Access Secret first.');
    this.setAccount('working', 'Connecting to the Tuya cloud…');
    const { cloud } = this;
    const run = (this.refreshing = this.fetchList(cloud).then((list) => {
      if (this.refreshing !== run) return; // other account details came in between
      this.refreshing = null;
      this.useList(list);
    }, (e) => {
      if (this.refreshing !== run) return;
      this.refreshing = null;
      log(`cloud refresh failed: ${e.message}`);
      this.setAccount(e.kind === 'expired' ? 'expired' : 'error', this.devices.size ? `${e.message} Using saved device list.` : e.message, e.kind);
    }));
  }

  async fetchList(cloud) {
    this.account.region = (await cloud.connect()) || this.account.region;
    const list = (await cloud.listDevices()).filter((raw) => !raw.sub); // Zigbee and Bluetooth devices behind a hub have no connection of their own
    for (const raw of list) {
      try { raw.spec = await cloud.specifications(raw.id); } catch (e) { log(`no data point list for ${raw.name}: ${e.message}`); }
    }
    return list;
  }

  useList(list) {
    for (const [id, e] of this.devices) {
      if (list.some((raw) => raw.id === id)) continue;
      if (e.conn) e.conn.stop();
      this.devices.delete(id);
    }
    for (const raw of list) {
      const old = this.devices.get(raw.id), info = model.describe(raw, raw.spec);
      if (!raw.spec && old) info.cloudCodes = old.info.cloudCodes;
      const e = this.put(info);
      e.cloudOnline = raw.online;
      // the cloud's view of the state, until the device itself reports
      if (!Object.keys(e.reported).length) this.onDps(e, model.cloudStatusToDps(info, raw.status));
    }
    this.save();
    const n = this.devices.size, where = REGIONS[this.account.region] ? ` · ${REGIONS[this.account.region].name}` : '';
    this.setAccount('ok', n ? `Found ${n} device${n === 1 ? '' : 's'}${where}` : `Signed in, but no devices found${where}. Link the Smart Life app to the project (Devices > Link Tuya App Account).`);
    log(`cloud refresh: ${n} devices: ${[...this.devices.values()].map(({ info }) => `${info.name} (${info.kind}, ${info.category})`).join(', ')}`);
  }

  // ------------------------------------------------------------ home network

  onDeck() {
    return [...this.wanted.keys()].map((id) => this.devices.get(id)).filter(Boolean);
  }

  /** Which devices are on keys now: id -> whether to ask for the power. */
  setWanted(wanted) {
    this.wanted = wanted;
    for (const [id, e] of this.devices) {
      if (wanted.has(id) && e.info.key) {
        if (!e.conn) this.connect(e);
      } else if (e.conn) {
        e.conn.removeAllListeners();
        e.conn.stop();
        e.conn = null;
        this.updateLink(e);
      }
    }
    if (!wanted.size) this.poller = clearInterval(this.poller);
    else if (!this.poller) this.poller = setInterval(() => this.poll(), 4000);
    this.lookSoon();
  }

  connect(e) {
    const { id, key, name } = e.info;
    const conn = (e.conn = new TuyaDevice({ id, key, ip: e.ip, version: e.version, log }));
    e.failed = false; // whether it couldn't be reached last time
    conn.on('state', () => {
      if (conn.state !== 'connecting') e.failed = conn.state === 'idle';
      this.updateLink(e);
    });
    conn.on('version', (version) => { e.version = version; this.save(); });
    conn.on('dps', (dps) => this.onDps(e, dps));
    conn.on('authError', () => {
      // Pairing a device again gives it a new key.
      if (!this.cloud || Date.now() - (this.keyRefresh || 0) < 5 * 60000) return;
      this.keyRefresh = Date.now();
      log(`${name}: key rejected, refreshing device list`);
      this.refresh();
    });
    conn.start();
    this.updateLink(e);
  }

  /** local: on the home network. cloud: through Tuya's cloud. */
  updateLink(e) {
    const state = e.conn && e.conn.state;
    let link = 'offline';
    if (!e.info.key) link = 'nokey';
    else if (state === 'connected') link = 'local';
    else if (this.cloud && this.account.state === 'ok' && e.cloudOnline !== false) link = 'cloud';
    else if (!e.ip) link = 'searching';
    else if (state === 'connecting' && !e.failed) link = 'connecting';
    if (link === e.link) return;
    if (link === 'local') log(`${e.info.name}: connected on home network (${e.ip}, v${e.conn.version})`);
    e.link = link;
    this.emit('change');
    this.lookSoon();
  }

  lookSoon() {
    if (!this.lookTimer) this.lookTimer = setTimeout(() => { this.lookTimer = null; this.look(); }, 1000);
  }

  /** Listen for the broadcasts of devices on the deck that aren't connected. Nothing to do once they all are. */
  look() {
    const lost = this.onDeck().filter((e) => e.info.key && e.link !== 'local');
    if (lost.length) this.discovery.start(lost.some((e) => !e.version || e.version === '3.5'));
    else this.discovery.stop();
    if (!this.scanTimer && lost.some((e) => !e.ip)) this.scanTimer = setTimeout(() => this.scan(), 15000);
  }

  onFound({ id, ip, version }) {
    const e = this.devices.get(id);
    if (!e || (e.ip === ip && (!version || e.version === version))) return;
    log(`${e.info.name} is at ${ip} (v${version || '?'})`);
    e.ip = ip;
    if (version) e.version = version;
    this.save();
    if (e.conn) e.conn.update({ ip, version });
  }

  /** Try every address that could be one of the devices that no broadcast came from. */
  async scan() {
    const missing = () => this.onDeck().filter((e) => e.info.key && !e.ip);
    if (missing().length) {
      const taken = [...this.devices.values()].map((e) => e.ip);
      for (const host of await this.discovery.scan()) {
        for (const e of taken.includes(host) ? [] : missing()) {
          const version = await probe(e, host);
          if (!version) continue;
          this.onFound({ id: e.info.id, ip: host, version });
          break;
        }
      }
    }
    this.scanTimer = missing().length ? setTimeout(() => this.scan(), 5 * 60000) : null;
  }

  // ------------------------------------------------------------ state

  onDps(e, dps) {
    Object.assign(e.reported, dps);
    const changed = Object.keys(dps).filter((k) => e.dps[k] !== dps[k]);
    if (!changed.length) return;
    Object.assign(e.dps, dps);
    if (e.info.power && changed.includes(e.info.power.dp)) this.recordPower(e);
    this.emit('change');
  }

  recordPower(e) {
    const w = model.powerWatts(e.info, e.dps), t = Date.now(), last = e.history[e.history.length - 1];
    if (w === null) return;
    if (last && t - last.t < 1500) last.w = w;
    else if (e.history.push({ t, w }) > HISTORY_MAX) e.history.shift();
  }

  /** Every few seconds: ask for the power, and ask the cloud about devices that can't be reached. */
  poll() {
    const now = Date.now(), due = (e, what, ms) => now - (e.asked[what] || 0) > ms - 1000 && (e.asked[what] = now);
    for (const e of this.onDeck()) {
      if (e.info.power && this.wanted.get(e.info.id) && due(e, 'power', 8000)) {
        if (e.link === 'local') {
          e.conn.requestDp(e.info.power.dp);
          this.recordPower(e);
        }
        this.emit('change'); // graphs move on
      }
      if (e.link !== 'local' && this.cloud && this.account.state === 'ok' && due(e, 'cloud', 20000)) this.pollCloud(e);
    }
  }

  async pollCloud(e) {
    try {
      const status = await this.cloud.status(e.info.id);
      e.cloudOnline = true;
      this.onDps(e, model.cloudStatusToDps(e.info, status));
    } catch (err) {
      log(`cloud status for ${e.info.name} failed: ${err.message}`);
      if (/offline/i.test(err.message)) e.cloudOnline = false;
    }
    this.updateLink(e);
  }

  // ------------------------------------------------------------ control

  /** Change data points of a device. The keys show it straight away, and go back to what the device last said if it fails. */
  async set(e, dps) {
    Object.assign(e.dps, dps);
    this.emit('change');
    const ok = (e.conn && await e.conn.set(dps)) || await this.setByCloud(e, dps);
    if (ok) return Object.assign(e.reported, dps);
    for (const k of Object.keys(dps)) if (e.dps[k] === dps[k]) e.dps[k] = e.reported[k];
    this.emit('failed', e);
  }

  async setByCloud(e, dps) {
    const commands = model.dpsToCloudCommands(e.info, dps);
    if (!this.cloud || this.account.state === 'expired' || !commands.length) return false;
    try {
      await this.cloud.command(e.info.id, commands);
      return true;
    } catch (err) {
      log(`cloud command for ${e.info.name} failed: ${err.message}`);
      return false;
    }
  }

  /** The devices for the settings panel. */
  list() {
    return [...this.devices.values()].map(({ info, link, ip, version }) => ({
      id: info.id,
      name: info.name,
      kind: info.kind,
      product: info.product,
      switches: info.switches.map(({ dp, label }) => ({ dp, label })),
      hasPower: !!info.power,
      isLight: !!info.light,
      dimmable: model.dimmable(info),
      link: this.wanted.has(info.id) || link === 'nokey' ? link : 'unused',
      ip,
      version,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }
}

/** Is this device at `host`? Resolves to its protocol version, or null. */
function probe({ info, version }, host) {
  return new Promise((resolve) => {
    const conn = new TuyaDevice({ id: info.id, key: info.key, ip: host, version });
    const finish = (found) => {
      clearTimeout(timer);
      conn.stop();
      resolve(found);
    };
    const timer = setTimeout(finish, version ? 7000 : 16000, null);
    conn.on('dps', () => finish(conn.version));
    conn.on('authError', () => { if (version) finish(null); });
    conn.start();
  });
}

module.exports = { Hub };

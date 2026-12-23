'use strict';
// TrueNAS 25.x client: JSON-RPC 2.0 over a secure WebSocket (wss://host/api/current).
// API keys are only ever sent over wss:// — TrueNAS revokes keys used over plain ws://.

const WebSocket = require('ws');
const { EventEmitter } = require('events');

const HISTORY = 60; // samples kept for graphs (~2 min at 2 s)
const QUIET_MS = 10000; // nothing heard for this long: ask for a sign of life
const SILENT_MS = 30000; // no message at all for this long: the connection is dead
const LIVE_STALE_MS = 30000; // live stats normally arrive every 2 s
const APP_JOB_MS = 180000; // longest wait for an app to start or stop
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeHost(input) {
  let h = String(input || '').trim();
  h = h.replace(/^(https?|wss?):\/\//i, '');
  h = h.replace(/\/.*$/, '');
  return h;
}

class TrueNAS extends EventEmitter {
  constructor(log) {
    super();
    this.log = log;
    this.cfg = { host: '', apiKey: '', username: '', allowSelfSigned: true };
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.status = 'unconfigured'; // unconfigured | connecting | connected | error | auth
    this.statusText = 'Open the settings';
    this.retryMs = 2000;
    this.timers = [];
    this.reconnectTimer = null;
    this.gen = 0;
    this.wants = () => true; // (kind) => is any key showing storage | alerts | app?
    this.polls = {}; // kind -> run now
    this.said = new Map(); // subject -> last warning, so the log only gets changes
    this.data = this.emptyData();
  }

  emptyData() {
    return {
      info: null,
      cpu: null, cpuTemp: null,
      mem: null, arc: null,
      ifaces: {}, ifaceNames: [], ifaceTypes: {}, mainIfaces: [],
      pools: [], alerts: [], apps: [],
      hist: { cpu: [], ram: [], down: {}, up: {} },
      lastRealtime: 0,
      updatedAt: 0,
    };
  }

  configure(cfg) {
    const next = {
      host: normalizeHost(cfg.host),
      apiKey: String(cfg.apiKey || '').trim(),
      username: String(cfg.username || '').trim(),
      allowSelfSigned: cfg.allowSelfSigned !== false,
    };
    const same = next.host === this.cfg.host && next.apiKey === this.cfg.apiKey &&
      next.username === this.cfg.username &&
      next.allowSelfSigned === this.cfg.allowSelfSigned;
    this.cfg = next;
    if (same && (this.status === 'connected' || this.status === 'connecting')) return;
    this.restart();
  }

  get baseUrl() { return this.cfg.host ? `https://${this.cfg.host}` : ''; }

  // Log a problem once, not on every retry. ok() forgets it again.
  warn(subject, message, kind = message) {
    if (this.said.get(subject) === kind) return;
    this.said.set(subject, kind);
    this.log.warn(`${subject}: ${message}`);
  }
  ok(subject) { this.said.delete(subject); }

  setStatus(status, text) {
    if (this.status === status && this.statusText === text) return;
    this.status = status;
    this.statusText = text;
    this.log.info(`TrueNAS status: ${status} - ${text}`);
    this.emit('status');
    this.emit('update');
  }

  restart() {
    this.stop();
    this.data = this.emptyData();
    if (!this.cfg.host || !this.cfg.apiKey) {
      this.setStatus('unconfigured', !this.cfg.host ? 'Add your TrueNAS address' : 'Add your API key');
      return;
    }
    this.retryMs = 2000;
    this.said.clear();
    this.connect();
  }

  stop() {
    this.gen++;
    clearTimeout(this.reconnectTimer);
    this.timers.forEach(clearInterval);
    this.timers = [];
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(transportError('Disconnected')); }
    this.pending.clear();
    if (this.ws) {
      try { this.ws.removeAllListeners(); this.ws.on('error', () => {}); this.ws.terminate(); } catch (_) {}
      this.ws = null;
    }
  }

  scheduleReconnect() {
    const gen = this.gen;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => { if (gen === this.gen) this.connect(true); }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, 30000);
  }

  // A retry keeps showing the last error: nothing is logged or redrawn until something changes.
  connect(retry = false) {
    this.stop();
    const gen = this.gen;
    const url = `wss://${this.cfg.host}/api/current`;
    if (!retry) {
      this.setStatus('connecting', 'Connecting…');
      this.log.info(`Connecting to ${url}`);
    }
    let ws;
    try {
      ws = new WebSocket(url, {
        rejectUnauthorized: !this.cfg.allowSelfSigned,
        handshakeTimeout: 10000,
        perMessageDeflate: false, // not worth the work on a home network
        maxPayload: 64 * 1024 * 1024,
      });
    } catch (e) {
      this.setStatus('error', 'Check the address');
      this.log.error('Bad address', e.message);
      return;
    }
    this.ws = ws;
    ws.on('open', () => { if (gen === this.gen) this.onOpen(gen); });
    ws.on('message', (buf) => { if (gen === this.gen) this.onMessage(buf); });
    ws.on('error', (err) => {
      if (gen !== this.gen) return;
      const m = String(err.code || err.message || '');
      if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/i.test(m)) this.lastError = 'Certificate not trusted';
      else if (/ENOTFOUND|EAI_AGAIN/i.test(m)) this.lastError = 'Address not found';
      else if (/ECONNREFUSED/i.test(m)) this.lastError = 'Connection refused';
      else if (/ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|timed out/i.test(m)) this.lastError = "Can't reach TrueNAS";
      else if (/Unexpected server response: (301|302|404)/.test(m)) this.lastError = 'Needs TrueNAS 25.04+';
      else this.lastError = "Can't reach TrueNAS";
      this.warn('Connection error', err.message || err.code, this.lastError);
    });
    ws.on('close', () => {
      if (gen !== this.gen) return;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(transportError('Disconnected')); }
      this.pending.clear();
      this.timers.forEach(clearInterval);
      this.timers = [];
      if (this.status === 'auth') return; // wait for new settings
      this.setStatus('error', this.lastError || 'Connection lost');
      this.lastError = null;
      this.scheduleReconnect();
    });
  }

  call(method, params = [], timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return reject(transportError('Not connected'));
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(transportError(`Timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  onMessage(buf) {
    this.lastMessageAt = Date.now();
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
    if (msg.id != null && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) {
        const reason = msg.error.data?.reason || msg.error.message || 'Error';
        const e = new Error(reason);
        e.code = msg.error.code;
        e.errname = msg.error.data?.errname;
        p.reject(e);
      } else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'collection_update' && msg.params) {
      const ev = msg.params;
      if (ev.collection && ev.collection.startsWith('reporting.realtime') && ev.fields) this.onRealtime(ev.fields);
    } else if (msg.method === 'notify_unsubscribed') {
      this.log.warn('Unsubscribed:', JSON.stringify(msg.params).slice(0, 300));
    }
  }

  async onOpen(gen) {
    let refused = null; // why TrueNAS turned the login down, if it did
    try {
      refused = await this.login();
    } catch (e) {
      if (gen !== this.gen) return;
      this.warn('Login failed', e.message);
      refused = loginRefusal(e);
      if (!refused) {
        // No real answer about the key (e.g. the NAS is still starting): try again later.
        this.lastError = 'TrueNAS not ready';
        this.dropConnection();
        return;
      }
    }
    if (gen !== this.gen) return;
    if (refused) {
      this.setStatus('auth', refused);
      try { this.ws.close(); } catch (_) {}
      return;
    }
    this.retryMs = 2000;
    this.lastError = null;
    this.ok('Connection error'); this.ok('Login failed');
    // Anything kept from an earlier connection is out of date until it is loaded again.
    Object.assign(this.data, { lastRealtime: 0, poolsLoaded: false, alertsLoaded: false, appsLoaded: false });
    this.setStatus('connected', 'Connected');
    await this.refreshIfaceTypes(5000).catch((e) => this.warn('Port types unavailable', e.message));
    if (gen !== this.gen || this.status !== 'connected') return;
    await this.subscribeLive();
    if (gen !== this.gen || this.status !== 'connected') return;
    this.timers.push(setInterval(() => { if (gen === this.gen) this.checkAlive(); }, 5000));
    // Pools, alerts and apps are only fetched while a key shows them.
    this.polls = {};
    const poll = (subject, fn, ms, kind) => {
      let busy = false; // never pile up requests on a slow NAS
      let last = 0, done = 0;
      const run = () => {
        if (gen !== this.gen || busy || (kind && !this.wants(kind))) return;
        if (Date.now() - done < ms - 60000) return; // slow ones: tried every minute until it works
        busy = true;
        last = Date.now();
        fn().then(() => { done = Date.now(); this.ok(subject); }, (e) => { if (!e.transport || gen === this.gen) this.warn(subject, e.message); })
          .finally(() => { busy = false; });
      };
      if (kind) this.polls[kind] = () => { if (Date.now() - last > 3000) run(); };
      run();
      this.timers.push(setInterval(run, Math.min(ms, 60000)));
    };
    poll('System info', () => this.refreshInfo(), 600000);
    poll('Port types unavailable', () => this.refreshIfaceTypes(), 600000);
    poll('Pools', () => this.refreshPools(), 30000, 'storage');
    poll('Alerts', () => this.refreshAlerts(), 30000, 'alerts');
    poll('Apps', () => this.refreshApps(), 5000, 'app');
  }

  // A key of this kind appeared: fetch its data now instead of at the next turn.
  need(kind) { if (this.status === 'connected' && this.polls[kind]) this.polls[kind](); }

  // Returns null when logged in, or a short reason when TrueNAS turned the key down.
  // auth.login_with_api_key goes away in TrueNAS 28; its replacement needs the username.
  async login() {
    const { apiKey, username } = this.cfg;
    if (!username) return (await this.call('auth.login_with_api_key', [apiKey])) ? null : 'API key rejected';
    const res = await this.call('auth.login_ex', [{ mechanism: 'API_KEY_PLAIN', username, api_key: apiKey }]);
    const type = res && res.response_type;
    if (type === 'SUCCESS') return null;
    return type === 'EXPIRED' ? 'API key expired' : 'Login rejected';
  }

  // Close a connection that is no use; the 'close' handler shows the error and retries.
  dropConnection() {
    try { this.ws.terminate(); } catch (_) {}
  }

  async subscribeLive() {
    this.liveAskedAt = Date.now();
    try {
      await this.call('core.subscribe', ['reporting.realtime']);
      this.ok('Live stats unavailable');
    } catch (e) {
      this.warn('Live stats unavailable', e.message);
    }
  }

  // Old numbers must not look live.
  checkAlive() {
    const now = Date.now();
    const quiet = now - this.lastMessageAt;
    if (quiet > QUIET_MS) this.call('core.ping', [], SILENT_MS).catch(() => {}); // any answer will do
    if (quiet > SILENT_MS) {
      this.log.warn('TrueNAS stopped answering; reconnecting');
      this.lastError = 'TrueNAS stopped answering';
      this.dropConnection();
    } else if (now - Math.max(this.data.lastRealtime, this.liveAskedAt || 0) > LIVE_STALE_MS) {
      this.warn('Live stats', 'stopped; asking for them again');
      this.data.lastRealtime = 0;
      this.changed();
      this.subscribeLive();
    }
  }

  async refreshIfaceTypes(timeoutMs) {
    const list = await this.call('interface.query', [], timeoutMs);
    this.data.ifaceTypes = Object.fromEntries((list || []).map((i) => [i.name, i.type]));
  }

  async refreshInfo() {
    const info = await this.call('system.info');
    this.data.info = info;
    this.data.infoAt = Date.now();
    this.changed();
  }

  async refreshPools() {
    const pools = await this.call('pool.query');
    const usable = await this.usableSpace((pools || []).map((p) => p.name));
    this.data.pools = (pools || []).map((p) => ({
      name: p.name,
      status: p.status,
      healthy: p.healthy !== false && (p.status === 'ONLINE'),
      warning: !!p.warning,
      size: Number(p.size) || 0,
      allocated: Number(p.allocated) || 0,
      free: Number(p.free) || 0,
      ...usable[p.name],
      scan: p.scan ? { state: p.scan.state, function: p.scan.function, percentage: p.scan.percentage } : null,
    })).sort((a, b) => (a.healthy - b.healthy) || (b.size - a.size) || a.name.localeCompare(b.name));
    this.data.poolsLoaded = true;
    this.changed();
  }

  // pool.query counts raw disk space, parity included. The pool's top dataset gives the
  // space that can really be used, which is what the TrueNAS storage page shows.
  async usableSpace(names) {
    const out = {};
    if (!names.length) return out;
    try {
      const sets = await this.call('pool.dataset.query', [[['id', 'in', names]], { extra: { retrieve_children: false, properties: ['used', 'available'] } }]);
      for (const s of sets || []) {
        const used = num(s.used?.parsed), free = num(s.available?.parsed);
        if (used != null && free != null && used + free > 0) out[s.id] = { size: used + free, allocated: used, free };
      }
    } catch (e) {
      if (!this.usableWarned) this.log.warn('Usable space unavailable, showing raw pool space:', e.message);
      this.usableWarned = true;
    }
    return out;
  }

  async refreshAlerts() {
    const alerts = await this.call('alert.list');
    const rank = { CRITICAL: 5, ALERT: 5, EMERGENCY: 5, ERROR: 4, WARNING: 3, NOTICE: 2, INFO: 1 };
    this.data.alerts = (alerts || [])
      .filter((a) => !a.dismissed)
      .map((a) => ({
        id: a.uuid || a.id,
        level: String(a.level || 'INFO').toUpperCase(),
        rank: rank[String(a.level || 'INFO').toUpperCase()] || 1,
        text: plainText(a.formatted || a.text || a.klass || 'Alert'),
        klass: a.klass,
      }))
      .sort((a, b) => b.rank - a.rank);
    this.data.alertsLoaded = true;
    this.changed();
  }

  async refreshApps() {
    const apps = await this.call('app.query', [[], { select: ['name', 'id', 'state', 'metadata', 'upgrade_available', 'portals'] }])
      .catch(() => this.call('app.query'));
    this.data.apps = (apps || []).map((a) => ({
      name: a.name,
      id: a.id || a.name,
      title: a.metadata?.title || a.name,
      icon: a.metadata?.icon || '',
      state: a.state,
      upgrade: !!a.upgrade_available,
      portal: a.portals ? Object.values(a.portals)[0] : '',
    })).sort((a, b) => a.name.localeCompare(b.name));
    this.data.appsLoaded = true;
    this.changed();
  }

  onRealtime(f) {
    const d = this.data;
    const now = Date.now();
    if (f.cpu) {
      const agg = f.cpu.cpu || f.cpu.average || {};
      d.cpu = num(agg.usage);
      const temps = Object.entries(f.cpu).filter(([k]) => k !== 'cpu').map(([, v]) => num(v?.temp)).filter((t) => t != null && t > 0);
      d.cpuTemp = num(agg.temp) || (temps.length ? Math.max(...temps) : null);
    }
    if (f.memory) {
      const total = num(f.memory.physical_memory_total);
      const avail = num(f.memory.physical_memory_available);
      if (total) d.mem = { total, used: Math.max(0, total - (avail || 0)), arc: num(f.memory.arc_size) || 0 };
    }
    if (f.memory || f.zfs) {
      d.arc = { size: num(f.memory?.arc_size) || 0 };
    }
    if (f.interfaces) {
      d.ifaces = {};
      for (const [name, v] of Object.entries(f.interfaces)) {
        d.ifaces[name] = {
          up: v.link_state === 'LINK_STATE_UP',
          speed: num(v.speed),
          rx: num(v.received_bytes_rate) || 0,
          tx: num(v.sent_bytes_rate) || 0,
        };
      }
      d.ifaceNames = Object.keys(d.ifaces).sort();
      // Bridges, VLANs and bonds carry the same traffic as the real ports under them,
      // so "All ports" adds up the real ports only (or everything if none are known).
      const real = d.ifaceNames.filter((n) => d.ifaceTypes[n] === 'PHYSICAL');
      d.mainIfaces = real.length ? real : d.ifaceNames;
      const all = { rx: 0, tx: 0 };
      for (const [name, v] of Object.entries(d.ifaces)) {
        push(d.hist.down, name, v.rx);
        push(d.hist.up, name, v.tx);
        if (d.mainIfaces.includes(name)) { all.rx += v.rx; all.tx += v.tx; }
      }
      push(d.hist.down, '*', all.rx);
      push(d.hist.up, '*', all.tx);
    }
    if (d.cpu != null) pushArr(d.hist.cpu, d.cpu);
    if (d.mem) pushArr(d.hist.ram, (d.mem.used / d.mem.total) * 100);
    if (!d.lastRealtime) this.ok('Live stats');
    d.lastRealtime = now;
    this.changed();
  }

  changed() {
    this.data.updatedAt = Date.now();
    this.emit('update');
  }

  async startApp(name) { return this.runAppJob('app.start', name); }
  async stopApp(name) { return this.runAppJob('app.stop', name); }

  // Resolves once the app has started/stopped and rejects if TrueNAS says it failed.
  // Starting and stopping are jobs: TrueNAS answers either when the job is done, or at
  // once with the job's number, which then has to be followed.
  async runAppJob(method, name) {
    const end = Date.now() + APP_JOB_MS;
    const id = await this.call(method, [name], APP_JOB_MS);
    if (typeof id !== 'number') return;
    while (Date.now() < end) {
      await wait(1000);
      const job = ((await this.call('core.get_jobs', [[['id', '=', id]]])) || [])[0];
      if (!job || job.state === 'SUCCESS') return;
      if (job.state === 'FAILED' || job.state === 'ABORTED') throw new Error(job.error || `Job ${job.state.toLowerCase()}`);
    }
    throw transportError(`Timed out: ${method}`);
  }
}

// The connection failed, so it is not known what TrueNAS would have said.
function transportError(message) { return Object.assign(new Error(message), { transport: true }); }

// Did TrueNAS turn the login down for good (returns the text to show), or could it just not answer now (null)?
function loginRefusal(e) {
  if (e.transport) return null;
  if (e.code === -32601) return 'Add your username'; // the username-less login no longer exists
  if (/revoked/i.test(e.message)) return 'API key revoked';
  if (/expired/i.test(e.message)) return 'API key expired';
  if (/EACCES|EPERM|ENOTAUTHENTICATED|EINVAL/.test(e.errname || '') || /invalid|not authori[sz]ed|denied/i.test(e.message)) return 'API key rejected';
  return null;
}

// Alert texts are HTML: drop the tags, then turn codes such as &quot; back into characters.
function plainText(html) {
  const named = { quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', amp: '&' };
  return String(html).replace(/<[^>]+>/g, '')
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(quot|apos|lt|gt|nbsp|amp));/gi, (all, hex, dec, name) => {
      if (name) return named[name.toLowerCase()];
      const n = hex ? parseInt(hex, 16) : Number(dec);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : all;
    })
    .replace(/\s+/g, ' ').trim();
}

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
function pushArr(arr, v) { arr.push(v); if (arr.length > HISTORY) arr.shift(); }
function push(map, key, v) { (map[key] = map[key] || []); pushArr(map[key], v); }

module.exports = { TrueNAS, normalizeHost, plainText };

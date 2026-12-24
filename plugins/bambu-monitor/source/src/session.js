'use strict';
// The Bambu account: stays signed in, keeps the list of printers, and gets their reports through Bambu's printer feed.
const { EventEmitter } = require('events');
const cloud = require('./cloud');
const { log } = require('./log');
const { Mqtt, SECOND } = require('./mqtt');
const { createState, applyReport, isPrinting } = require('./printer-state');

const QUIET_PRINTING_MS = 45 * SECOND, QUIET_IDLE_MS = 300 * SECOND; // a printer that says nothing for so long needs waking up
const KEEP_FRESH_MS = 300 * SECOND, ASK_AGAIN_MS = 60 * SECOND;
const LIST_MS = 5 * 60000, COMMAND_MS = 8 * SECOND;
const RETRY_S = [5, 10, 30, 60, 120, 300];

/** Events: change (something to show changed), tokens (save these), expired (sign in again). */
class Session extends EventEmitter {
  auth = null; // { region, token, refreshToken, username }
  status = 'signedOut'; // or connecting, connected, error
  message = '';
  devices = []; // the printers of the account
  printers = new Map(); // serial -> state
  feeds = new Map(); // serial -> { subscribed, askedAt, tries, since: the last try to get reports }, for printers on the deck
  commands = new Map(); // sequence id -> done(result), waiting for the printer's answer
  sequence = 1000 + Math.floor(Math.random() * 1000);
  failures = 0;

  setStatus(status, message = '') {
    if (this.status === status && this.message === message) return;
    Object.assign(this, { status, message });
    log(`[cloud] ${status} ${message}`);
    this.emit('change');
  }

  printer(serial) {
    if (!this.printers.has(serial)) this.printers.set(serial, createState(serial));
    return this.printers.get(serial);
  }

  // ------------------------------------------------------------------ signing in

  /** Start, or start again. Without a token it only stops. */
  async start(auth) {
    this.close();
    if (!auth.token) return this.setStatus('signedOut');
    this.auth = auth;
    this.setStatus('connecting', 'Signing in…');
    try {
      if (!auth.username) {
        const username = await this.signedIn(() => cloud.getUsername(auth.region, auth.token));
        if (this.auth !== auth) return;
        auth.username = username;
        this.emit('tokens', { username });
      }
      await this.listDevices();
      if (this.auth === auth) this.connect();
    } catch (e) {
      if (this.auth !== auth) return; // signed out or started again meanwhile
      log(`Sign-in failed: ${e.message}`);
      if (e.code === 'unauthorized') {
        this.stop();
        return this.emit('expired');
      }
      if (e.code === 'cloudflare') this.failures = RETRY_S.length; // blocked: don't hammer it
      this.setStatus('error', e.message);
      this.retryLater();
    }
  }

  stop() {
    this.close();
    this.setStatus('signedOut');
  }

  close() {
    clearTimeout(this.retry);
    clearInterval(this.watchdog);
    this.disconnect();
    this.auth = null;
    for (const done of this.commands.values()) done({ ok: false, reason: 'Disconnected' });
  }

  /** Bambu or the network couldn't be reached: try again, less often each time. */
  retryLater() {
    const wait = RETRY_S[Math.min(this.failures++, RETRY_S.length - 1)];
    log(`Trying again in ${wait}s`);
    this.retry = setTimeout(() => this.start(this.auth), wait * SECOND);
  }

  /** Does something that needs the sign-in; renews the sign-in if it's refused. */
  async signedIn(job) {
    const { auth } = this;
    try {
      return await job();
    } catch (e) {
      if (e.code !== 'unauthorized' || !auth.refreshToken || this.auth !== auth) throw e;
      log('[cloud] token rejected, refreshing');
      await this.renew();
      if (this.auth === auth) return job();
    }
  }

  /** New tokens. Two at once share one request. */
  renew() {
    const { auth } = this;
    auth.renewing = auth.renewing || cloud.refresh(auth.region, auth.refreshToken).then((tokens) => {
      if (this.auth !== auth) return;
      Object.assign(auth, tokens);
      if (this.feed) this.feed.password = tokens.token;
      this.emit('tokens', tokens);
    }).finally(() => { auth.renewing = null; });
    return auth.renewing;
  }

  async listDevices() {
    const { auth } = this;
    this.listedAt = Date.now();
    const devices = await this.signedIn(() => cloud.getDevices(auth.region, auth.token));
    if (this.auth !== auth) return;
    this.devices = devices;
    for (const { id, name, model, online } of devices) Object.assign(this.printer(id), { name, model, cloudOnline: online });
    this.emit('change');
  }

  // ------------------------------------------------------------------ printer feed

  connect() {
    const { auth } = this;
    this.setStatus('connecting', 'Connecting to printer feed…');
    this.feed = new Mqtt(cloud.region(auth.region).feed, auth.username, auth.token);
    this.feed.on('connect', () => {
      auth.renewed = false;
      this.failures = 0;
      this.setStatus('connected');
      for (const [serial, f] of this.feeds) this.subscribe(serial, f);
    });
    this.feed.on('offline', (why) => {
      for (const f of this.feeds.values()) f.subscribed = false;
      this.setStatus('connecting', `No connection to the printer feed: ${why}`);
    });
    this.feed.on('denied', () => this.denied());
    this.feed.on('message', (topic, content) => this.onReport(topic.split('/')[1], content));
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => this.checkFeeds(), Math.max(200, 10 * SECOND));
  }

  disconnect() {
    if (this.feed) this.feed.end();
    this.feed = null;
    for (const f of this.feeds.values()) f.subscribed = false;
  }

  get connected() {
    return !!this.feed && this.feed.connected;
  }

  /** The printer feed refused the sign-in: renew it, once. */
  async denied() {
    const { auth } = this;
    log('[feed] sign-in refused');
    this.disconnect();
    try {
      if (!auth.refreshToken || auth.renewed) throw Object.assign(new Error('Bambu rejected the sign-in. Please sign in again.'), { code: 'unauthorized' });
      auth.renewed = true;
      await this.renew();
      if (this.auth === auth) this.connect();
    } catch (e) {
      if (this.auth !== auth) return;
      this.setStatus('error', e.code === 'unauthorized' ? 'Bambu rejected the sign-in. Please sign in again.' : e.message);
      if (e.code !== 'unauthorized') this.retryLater();
    }
  }

  /** The printers that keys need. */
  setWanted(serials) {
    for (const [serial, f] of this.feeds) {
      if (serials.has(serial)) continue;
      this.feeds.delete(serial);
      if (f.subscribed && this.connected) this.feed.unsubscribe(`device/${serial}/report`);
    }
    for (const serial of serials) {
      if (this.feeds.has(serial)) continue;
      const f = { subscribed: false, askedAt: 0, tries: 0, since: 0 };
      this.feeds.set(serial, f);
      if (this.connected) this.subscribe(serial, f);
    }
  }

  subscribe(serial, f) {
    f.subscribed = true;
    f.since = Date.now();
    this.feed.subscribe(`device/${serial}/report`, (ok) => {
      if (ok) this.ask(serial);
      else log(`[feed] no permission for ${this.printer(serial).name || 'a printer'}`);
    });
  }

  /** Ask a printer to send everything. */
  ask(serial) {
    const f = this.feeds.get(serial);
    if (!f || !this.connected) return;
    f.askedAt = Date.now();
    this.publish(serial, 'pushing', { command: 'pushall', version: 1, push_target: 1 });
  }
  /** Not more often than once a minute. Returns whether it asked. */
  askSometimes(serial) {
    const f = this.feeds.get(serial);
    if (!f || !this.connected || Date.now() - f.askedAt < 60000) return false;
    this.ask(serial);
    return true;
  }

  publish(serial, section, body) {
    const id = String((this.sequence = (this.sequence + 1) % 1e6));
    this.feed.publish(`device/${serial}/request`, JSON.stringify({ [section]: { sequence_id: id, ...body } }));
    return id;
  }

  /** Keeps the list of printers up to date, and wakes up printers that have gone quiet. */
  checkFeeds() {
    const now = Date.now();
    if (now - this.listedAt >= LIST_MS) this.listDevices().catch((e) => log(`[cloud] list of printers: ${e.message}`));
    if (!this.connected) return;
    for (const [serial, f] of this.feeds) {
      if (!f.subscribed) continue;
      const st = this.printer(serial), printing = isPrinting(st), sinceAsked = now - f.askedAt;
      // While printing, ask for everything now and then. Printers also don't always say that an error was cleared.
      if (!f.tries && ((printing && sinceAsked > KEEP_FRESH_MS) || ((st.gcodeState === 'FAILED' || st.printError) && st.cloudOnline !== false && sinceAsked > ASK_AGAIN_MS))) this.ask(serial);
      const limit = printing || !(st.gotReport || f.tries) ? QUIET_PRINTING_MS : QUIET_IDLE_MS;
      if (now - Math.max(st.heardAt, f.since) < limit || (!printing && st.cloudOnline === false)) continue;
      f.tries++;
      f.since = now;
      log(`[feed] ${st.name} is quiet: ${['asking for a full status', 'subscribing again'][f.tries - 1] || 'reconnecting'}`);
      if (f.tries === 1) this.ask(serial);
      else if (f.tries === 2) {
        this.feed.unsubscribe(`device/${serial}/report`);
        this.subscribe(serial, f);
      } else {
        this.disconnect();
        return this.connect();
      }
    }
  }

  onReport(serial, content) {
    const st = this.printer(serial), f = this.feeds.get(serial);
    let msg;
    try { msg = JSON.parse(content); } catch (_) { return; }
    for (const answer of [msg.print, msg.system]) {
      const done = answer && answer.command !== 'push_status' && this.commands.get(String(answer.sequence_id));
      if (!done) continue;
      const { result, reason, err_code: code = answer.errno } = answer;
      done(result && result.toLowerCase() !== 'success' ? { ok: false, reason: reason || (code ? `Error ${code}` : 'Rejected'), code } : { ok: true });
    }
    if (f && f.tries) {
      f.tries = 0;
      log(`[feed] updates from ${st.name} are back`);
    }
    const back = !st.cloudOnline;
    st.cloudOnline = true;
    st.heardAt = Date.now();
    if (applyReport(st, msg) || back) this.emit('change');
  }

  /** Send a command. -> { ok: true }, { ok: false, reason, code }, or {} without an answer: it may still have worked. */
  command(serial, section, body) {
    if (!this.connected) return Promise.resolve({ ok: false, reason: 'Not connected' });
    return new Promise((resolve) => {
      const id = this.publish(serial, section, body), done = (result) => {
        clearTimeout(timer);
        this.commands.delete(id);
        resolve(result);
      };
      const timer = setTimeout(done, COMMAND_MS, {});
      this.commands.set(id, done);
    });
  }
}

module.exports = { Session };

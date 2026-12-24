'use strict';
// One lasting connection to a Tuya device on the home network (protocol 3.3, 3.4 or 3.5). It reports every change the
// device sends, also the ones made in Google Home or the phone app, and sends commands.
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const P = require('./protocol');

const { CMD } = P;
const PORT = 6668;
const HEARTBEAT_MS = 10000;
const DEAD_MS = 32000; // nothing heard for this long: connect again
const VERSIONS = ['3.3', '3.4', '3.5'];

// Events: state, version (found out by trying), dps (what the device reported), authError.
class TuyaDevice extends EventEmitter {
  /** key: the 16 character local key. version: '' to find out by trying. */
  constructor({ id, key, ip = '', version, log = () => {} }) {
    super();
    this.id = id;
    this.key = Buffer.from(key, 'latin1');
    this.ip = ip;
    this.version = VERSIONS.includes(version) ? version : '';
    this.log = (m) => log(`[${id}] ${m}`);
    this.device22 = id.length === 22; // these answer another status question
    this.tries = 0;
    this.dps = {};
    this.state = 'idle'; // idle | connecting | connected | waiting (for an address)
    this.timers = {};
    this.backoff = 2000;
    this.pending = []; // commands the device hasn't answered yet: { dps, done(ok) }
  }

  get usableVersion() {
    return this.version || VERSIONS[this.tries % VERSIONS.length];
  }

  /** New details, from a broadcast or a cloud refresh. */
  update({ ip, version, key }) {
    let changed = false;
    if (ip && ip !== this.ip) { this.ip = ip; changed = true; }
    if (VERSIONS.includes(version) && version !== this.version) { this.version = version; changed = true; }
    if (key && key !== this.key.toString('latin1')) { this.key = Buffer.from(key, 'latin1'); changed = true; }
    if (changed && this.wanted) this.restart('details changed');
  }

  start() {
    this.wanted = true;
    if (this.state === 'idle') this.connect();
  }

  stop() {
    this.wanted = false;
    this.disconnect();
    this.setState('idle');
  }

  restart(why) {
    this.log(`reconnecting (${why})`);
    this.connect();
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('state');
  }

  // ------------------------------------------------------------ connection

  connect() {
    this.disconnect();
    if (!this.ip || this.key.length !== 16) return this.setState('waiting');
    this.setState('connecting');
    const version = this.usableVersion;
    this.sessionKey = null;
    this.buffer = Buffer.alloc(0);
    this.seq = 1;
    const socket = (this.socket = net.connect({ host: this.ip, port: PORT, noDelay: true }));
    socket.setTimeout(8000, () => socket.destroy(new Error(`connect timeout ${this.ip}`)));
    socket.on('connect', () => {
      socket.setTimeout(0);
      this.lastHeard = Date.now();
      if (version !== '3.3') this.negotiate();
      else if (this.version) this.onReady();
      else this.probe33();
    });
    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('error', (e) => this.log(`socket error: ${e.code || e.message}`));
    socket.on('close', () => { if (this.socket === socket) this.onLost(); });
  }

  onLost() {
    const wasConnected = this.state === 'connected';
    this.disconnect();
    this.setState('idle');
    if (wasConnected) this.backoff = 1000;
    else {
      if (!this.version) this.tries++; // the next version, then
      this.backoff = Math.min(this.backoff * 2, 30000);
    }
    this.timers.retry = setTimeout(() => this.connect(), this.backoff);
  }

  disconnect() {
    for (const t of Object.values(this.timers)) clearTimeout(t);
    this.timers = {};
    this.negotiation = null;
    this.probing = false;
    const { socket } = this;
    this.socket = null;
    if (socket) socket.destroy();
    for (const p of this.pending.slice()) p.done(false);
  }

  // Trying 3.3: a connection proves nothing, only an answer that can be decrypted does.
  probe33() {
    this.probing = true;
    this.query();
    this.timers.probe = setTimeout(() => {
      this.log('no 3.3 reply, trying another version');
      this.socket.destroy();
    }, 4000);
  }

  onReady() {
    this.probing = false;
    clearTimeout(this.timers.probe);
    this.backoff = 2000;
    if (!this.version) {
      this.version = this.usableVersion;
      this.emit('version', this.version);
    }
    this.setState('connected');
    this.query();
    this.timers.heartbeat = setInterval(() => {
      if (Date.now() - this.lastHeard > DEAD_MS) this.restart('no reply from device');
      else this.sendCommand(CMD.HEART_BEAT, { gwId: this.id, devId: this.id });
    }, HEARTBEAT_MS);
  }

  // ------------------------------------------------------------ session key (3.4 and 3.5)

  negotiate() {
    this.negotiation = crypto.randomBytes(16);
    this.write(CMD.SESS_KEY_NEG_START, this.negotiation, this.key);
    this.timers.negotiate = setTimeout(() => {
      this.log(`no answer to key negotiation (v${this.usableVersion})`);
      if (this.version) this.emit('authError', 'no answer (wrong key?)');
      if (this.socket) this.socket.destroy();
    }, 5000);
  }

  onNegotiationReply(frame) {
    const v35 = this.usableVersion === '3.5', nonce = this.negotiation;
    const reply = P.unpackFrame(frame, { key: this.key, hmac: !v35, withRetcode: false });
    if (!reply.ok) return this.negotiationFailed('the reply failed its check');
    let body = reply.payload;
    if (!v35) {
      if (body.length % 16 === 4) body = body.subarray(4); // a return code comes first
      try { body = P.ecbDecrypt(this.key, body); } catch (_) { return this.negotiationFailed('the reply did not decrypt'); }
    }
    const expected = P.hmacSha256(this.key, nonce);
    const at = [0, 4].find((i) => body.subarray(i + 16, i + 48).equals(expected));
    if (at === undefined) return this.negotiationFailed('wrong key or version');
    clearTimeout(this.timers.negotiate);
    const theirs = body.subarray(at, at + 16);
    this.write(CMD.SESS_KEY_NEG_FINISH, P.hmacSha256(this.key, theirs), this.key);
    const mixed = nonce.map((b, i) => b ^ theirs[i]);
    this.sessionKey = v35 ? P.gcmEncrypt(this.key, nonce.subarray(0, 12), mixed).enc : P.ecbEncrypt(this.key, mixed, false);
    this.negotiation = null;
    this.onReady();
  }

  negotiationFailed(why) {
    this.log(`key negotiation failed (v${this.usableVersion}): ${why}`);
    this.emit('authError', why);
    if (this.socket) this.socket.destroy();
  }

  // ------------------------------------------------------------ sending

  write(cmd, payload, key) {
    if (!this.socket) return false;
    const v = this.usableVersion, seq = this.seq++;
    this.socket.write(v === '3.5' ? P.packFrame(seq, cmd, payload, { gcmKey: key })
      : v === '3.4' ? P.packFrame(seq, cmd, P.ecbEncrypt(key, payload), { hmacKey: key })
        : P.packFrame(seq, cmd, payload));
    return true;
  }

  sendCommand(cmd, json) {
    const v = this.usableVersion, header = P.NO_HEADER.has(cmd) ? [] : [P.versionHeader(v)];
    const payload = Buffer.from(JSON.stringify(json));
    if (v === '3.3') return this.write(cmd, Buffer.concat([...header, P.ecbEncrypt(this.key, payload)]));
    return !!this.sessionKey && this.write(cmd, Buffer.concat([...header, payload]), this.sessionKey);
  }

  /** Ask for the whole state. */
  query() {
    const { id } = this, t = String(Math.floor(Date.now() / 1000));
    if (this.usableVersion !== '3.3') return this.sendCommand(CMD.DP_QUERY_NEW, {});
    if (!this.device22) return this.sendCommand(CMD.DP_QUERY, { gwId: id, devId: id, uid: id, t });
    const known = Object.keys(this.dps);
    return this.sendCommand(CMD.CONTROL_NEW, { devId: id, uid: id, t, dps: Object.fromEntries((known.length ? known : ['1']).map((k) => [k, null])) });
  }

  /** Ask for a fresh value of one data point, such as the power. */
  requestDp(dp) {
    if (this.state === 'connected') this.sendCommand(CMD.UPDATEDPS, { dpId: [Number(dp)] });
  }

  get controlCmd() {
    return this.usableVersion === '3.3' ? CMD.CONTROL : CMD.CONTROL_NEW;
  }

  /** Change data points, e.g. { 1: true }. Resolves to true when the device did it. */
  set(dps) {
    const { id } = this, t = Math.floor(Date.now() / 1000);
    const request = this.usableVersion === '3.3' ? { devId: id, uid: id, t: String(t), dps } : { protocol: 5, t, data: { dps } };
    if (this.state !== 'connected' || !this.sendCommand(this.controlCmd, request)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const command = {
        dps,
        done: (ok) => {
          clearTimeout(timer);
          this.pending = this.pending.filter((p) => p !== command);
          resolve(ok);
        },
      };
      const timer = setTimeout(command.done, 4000, false);
      this.pending.push(command);
    });
  }

  // ------------------------------------------------------------ receiving

  onData(chunk) {
    this.lastHeard = Date.now();
    const { frames, rest } = P.splitFrames(Buffer.concat([this.buffer, chunk]));
    this.buffer = rest;
    for (const f of frames) this.onFrame(f);
  }

  onFrame(frame) {
    const { cmd } = frame, v = this.usableVersion;
    if (this.negotiation) {
      if (cmd === CMD.SESS_KEY_NEG_RESP) this.onNegotiationReply(frame);
      return;
    }
    const msg = P.unpackFrame(frame, v === '3.3' ? {} : { key: this.sessionKey, hmac: v === '3.4' });
    if (!msg.ok) return this.log(`dropped a frame that failed its check (cmd ${cmd})`);
    if (cmd === CMD.HEART_BEAT) return;

    const json = this.decode(msg.payload);
    if (this.probing) {
      if (!json || json.text) return;
      this.onReady();
    }
    if (cmd === this.controlCmd && this.pending.length) this.pending[0].done(!msg.retcode);
    if (!json) return;
    if (json.text) {
      if (/data unvalid/i.test(json.text) && v === '3.3' && !this.device22) {
        this.log('switching to device22 mode');
        this.device22 = true;
        this.query();
      }
      return;
    }
    const dps = json.dps || (json.data && json.data.dps);
    if (!dps) return;
    Object.assign(this.dps, dps);
    // Some devices don't answer a command and only report the new value. Other reports say nothing about it.
    if (cmd === CMD.STATUS) {
      for (const p of this.pending.slice()) {
        if (Object.entries(p.dps).some(([k, value]) => k in dps && (typeof value !== 'boolean' || dps[k] === value))) p.done(true);
      }
    }
    this.emit('dps', dps);
  }

  /** The JSON in a payload, { text } if it is something else, null if it can't be decrypted. */
  decode(payload) {
    const v = this.usableVersion;
    let data = payload;
    const whole = (b) => b.subarray(0, b.length - (b.length % 16));
    try {
      if (v === '3.4') data = P.ecbDecrypt(this.sessionKey, whole(data));
      if (data.length >= 15 && data.subarray(0, 3).equals(Buffer.from(v))) data = data.subarray(15);
      if (v === '3.3' && data[0] !== 0x7b && (data.length % 16 === 0 || !/^[\x20-\x7e]+$/.test(data.toString('latin1')))) data = P.ecbDecrypt(this.key, whole(data));
    } catch (_) {
      return null;
    }
    const text = data.toString();
    try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch (_) {} // not JSON
    const readable = text.replace(/[^\x20-\x7e]/g, '');
    return readable ? { text: readable } : null;
  }
}

module.exports = { TuyaDevice };

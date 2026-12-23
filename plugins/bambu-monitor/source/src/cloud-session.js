"use strict";
var { EventEmitter } = require("events");
var mqtt = require("mqtt");
var crypto = require("crypto");
var cloud = require("./bambu-cloud");
var { createState, applyReport, externalDebug } = require("./printer-state");
var PUSHALL_MIN_INTERVAL_MS = 60 * 1e3;
var DEVICE_POLL_MS = 5 * 60 * 1e3;
var COMMAND_TIMEOUT_MS = 8e3;
var WD = Number(process.env.BAMBU_DOCK_TEST_WATCHDOG) > 0 ? Number(process.env.BAMBU_DOCK_TEST_WATCHDOG) : 1;
var QUIET_PRINTING_MS = 45 * 1e3 * WD;
var QUIET_IDLE_MS = 5 * 60 * 1e3 * WD;
var WATCHDOG_TICK_MS = Math.max(200, 10 * 1e3 * WD);
var KEEP_FRESH_MS = 5 * 60 * 1e3 * WD;
var CloudSession = class extends EventEmitter {
  constructor(log) {
    super();
    this.log = log;
    this.auth = null;
    this.client = null;
    this.status = "signedOut";
    this.statusMessage = "";
    this.devices = [];
    this.printers = /* @__PURE__ */ new Map();
    this.wanted = /* @__PURE__ */ new Set();
    this.subscribed = /* @__PURE__ */ new Set();
    this.lastPushall = /* @__PURE__ */ new Map();
    this.pending = /* @__PURE__ */ new Map();
    this.seq = Math.floor(Math.random() * 1e3) + 1e3;
    this.devicePoll = null;
    this.refreshingMqtt = false;
    this.mqttAuthRetried = false;
    this.lastDiag = /* @__PURE__ */ new Map();
    this.lastHeard = /* @__PURE__ */ new Map();
    this.recovery = /* @__PURE__ */ new Map();
    this.watchdog = null;
  }
  printer(serial) {
    if (!this.printers.has(serial)) {
      const st = createState(serial);
      const d = this.devices.find((x) => x.id === serial);
      if (d) {
        st.name = d.name;
        st.model = d.model;
        st.cloudOnline = d.online;
      }
      this.printers.set(serial, st);
    }
    return this.printers.get(serial);
  }
  setStatus(status, message = "") {
    if (this.status === status && this.statusMessage === message) return;
    this.status = status;
    this.statusMessage = message;
    this.log.info(`[cloud] ${status} ${message}`);
    this.emit("status", status, message);
  }
  /** auth: { region, token, refreshToken? }. Resolves once devices are listed; MQTT connects in the background. */
  async start(auth) {
    this.stop();
    const own = this.auth = { ...auth };
    this.mqttAuthRetried = false;
    this.setStatus("connecting", "Signing in\u2026");
    try {
      await this.withRefresh(async () => {
        own.username = own.username || await cloud.getMqttUsername(own.region, own.token);
        if (this.auth === own) await this.refreshDevices();
      });
      if (this.auth !== own) throw new Error("superseded");
    } catch (e) {
      // Signed out or restarted while we were waiting: the newer call owns the session now.
      if (this.auth !== own) throw Object.assign(new Error("superseded"), { code: "superseded" });
      this.setStatus("error", e.message);
      throw e;
    }
    this.connectMqtt();
    this.devicePoll = setInterval(() => this.refreshDevices().catch((e) => this.log.warn("[cloud] device poll", e.message)), DEVICE_POLL_MS);
    this.watchdog = setInterval(() => this.checkFeeds(), WATCHDOG_TICK_MS);
    this.watchdog.unref?.();
  }
  /** Wake up printers that have gone quiet (see the watchdog note at the top). */
  checkFeeds(now = Date.now()) {
    if (!this.client?.connected) return;
    for (const serial of this.wanted) {
      if (!this.subscribed.has(serial)) continue;
      const st = this.printer(serial);
      const printing = ["RUNNING", "PREPARE", "PAUSE", "SLICING"].includes(st.gcodeState);
      const failed = st.gcodeState === "FAILED" || !!st.printError;
      const limit = printing ? QUIET_PRINTING_MS : QUIET_IDLE_MS;
      const rec = this.recovery.get(serial);
      const heard = this.lastHeard.get(serial) || 0;
      const quiet = now - Math.max(heard, rec ? rec.at : 0);
      // Printers don't always announce that an error was cleared, so keep asking while one is showing.
      if (failed && !rec && st.cloudOnline !== false && now - (this.lastPushall.get(serial) || 0) > PUSHALL_MIN_INTERVAL_MS * WD) this.pushall(serial, true);
      if (printing && !rec && now - (this.lastPushall.get(serial) || 0) > KEEP_FRESH_MS) this.pushall(serial, true);
      if (quiet < limit) continue;
      if (!printing && st.cloudOnline === false) continue;
      const step = rec ? rec.step : 0;
      const name = st.name || serial.slice(-4);
      const secs = Math.round((now - heard) / 1e3);
      this.recovery.set(serial, { step: step + 1, at: now });
      if (step === 0) {
        this.log.info(`[feed] no updates from ${name} for ${secs}s, asking for a full status`);
        this.pushall(serial, true);
      } else if (step === 1) {
        this.log.info(`[feed] still nothing from ${name}, re-subscribing to its feed`);
        this.client.unsubscribe(`device/${serial}/report`);
        this.subscribed.delete(serial);
        this.subscribe(serial);
      } else {
        this.log.info(`[feed] still nothing from ${name} after ${secs}s, reconnecting`);
        this.closeClient();
        this.connectMqtt();
        return;
      }
    }
  }
  stop() {
    clearInterval(this.devicePoll);
    this.devicePoll = null;
    clearInterval(this.watchdog);
    this.watchdog = null;
    this.recovery.clear();
    this.closeClient();
    this.subscribed.clear();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, reason: "Disconnected" });
    }
    this.pending.clear();
    this.auth = null;
    this.setStatus("signedOut");
  }
  closeClient() {
    if (!this.client) return;
    this.client.removeAllListeners();
    this.client.on("error", () => {
    });
    this.client.end(true);
    this.client = null;
  }
  /** Swap in refreshed tokens and tell the plugin to persist them. */
  applyTokens(t) {
    this.auth.token = t.accessToken;
    this.auth.refreshToken = t.refreshToken;
    if (this.client) this.client.options.password = t.accessToken;
    this.emit("tokens", { token: t.accessToken, refreshToken: t.refreshToken });
  }
  /** Renew the sign-in. Callers that overlap share one request, and a sign-out meanwhile wins. */
  async renewTokens() {
    const old = this.auth.refreshToken;
    if (this.renewing?.old !== old) {
      const job = { old, promise: cloud.refresh(this.auth.region, old) };
      this.renewing = job;
      const done = () => {
        if (this.renewing === job) this.renewing = null;
      };
      job.promise.then(done, done);
    }
    const t = await this.renewing.promise;
    if (this.auth?.refreshToken === old && this.auth.token !== t.accessToken) this.applyTokens(t);
  }
  async withRefresh(fn) {
    const own = this.auth;
    try {
      return await fn();
    } catch (e) {
      if (e.code !== "unauthorized" || !own?.refreshToken || this.auth !== own) throw e;
      this.log.info("[cloud] token rejected, refreshing");
      await this.renewTokens();
      if (this.auth !== own) throw e;
      return fn();
    }
  }
  async refreshDevices() {
    const own = this.auth;
    if (!own) return this.devices;
    const devices = await this.withRefresh(() => cloud.getDevices(own.region, own.token));
    if (this.auth !== own) return this.devices;
    this.devices = devices;
    for (const d of devices) {
      const st = this.printer(d.id);
      st.name = d.name;
      st.model = d.model;
      st.cloudOnline = d.online;
    }
    this.emit("devices", devices);
    for (const d of devices) this.emit("update", d.id);
    return devices;
  }
  connectMqtt() {
    const host = cloud.region(this.auth.region).mqtt;
    this.setStatus("connecting", "Connecting to printer feed\u2026");
    const client = mqtt.connect(cloud.testOverride(process.env.BAMBU_DOCK_TEST_MQTT) ? process.env.BAMBU_DOCK_TEST_MQTT : `mqtts://${host}:8883`, {
      clientId: `bambu-dock-${crypto.randomBytes(6).toString("hex")}`,
      username: this.auth.username,
      password: this.auth.token,
      keepalive: 30,
      reconnectPeriod: 1e4,
      reconnectOnConnackError: true, // otherwise a refused connection is never tried again
      connectTimeout: 15e3,
      clean: true
    });
    this.client = client;
    client.on("connect", () => {
      this.mqttAuthRetried = false;
      this.setStatus("connected", "");
      this.subscribed.clear();
      for (const s of this.wanted) this.subscribe(s);
    });
    client.on("reconnect", () => this.setStatus("connecting", "Reconnecting\u2026"));
    client.on("offline", () => this.setStatus("connecting", "Offline, retrying\u2026"));
    client.on("error", (err) => {
      this.log.warn("[mqtt] error", err.message, err.code);
      if (err.code === 5 || err.code === 4 || /not authori[sz]ed|bad user/i.test(err.message)) {
        this.handleMqttAuthFailure();
      } else {
        this.setStatus("connecting", err.message);
      }
    });
    client.on("message", (topic, buf) => this.onMessage(topic, buf));
  }
  async handleMqttAuthFailure() {
    if (this.refreshingMqtt) return;
    this.refreshingMqtt = true;
    const own = this.auth;
    this.closeClient();
    try {
      if (!own?.refreshToken) throw Object.assign(new Error("no refresh token"), { code: "unauthorized" });
      // A brand-new token was refused as well: stop renewing in a loop.
      if (this.mqttAuthRetried) throw Object.assign(new Error("new token refused"), { code: "unauthorized" });
      this.mqttAuthRetried = true;
      await this.renewTokens();
      if (this.auth === own) this.connectMqtt();
    } catch (e) {
      if (this.auth !== own) return;
      this.log.warn("[mqtt] could not renew the sign-in:", e.message);
      if (e.code === "unauthorized") this.setStatus("error", "Bambu rejected the sign-in. Please sign in again.");
      else {
        this.setStatus("error", e.message);
        this.emit("retry");
      }
    } finally {
      this.refreshingMqtt = false;
    }
  }
  /** Called whenever the set of serials shown on keys changes. */
  setWanted(serials) {
    const next = new Set([...serials].filter(Boolean));
    for (const s of this.subscribed) {
      if (!next.has(s) && this.client?.connected) {
        this.client.unsubscribe(`device/${s}/report`);
        this.subscribed.delete(s);
      }
    }
    this.wanted = next;
    for (const s of next) this.subscribe(s);
  }
  subscribe(serial) {
    if (!this.client?.connected || this.subscribed.has(serial)) return;
    this.subscribed.add(serial);
    this.client.subscribe(`device/${serial}/report`, { qos: 0 }, (err) => {
      if (err) {
        this.subscribed.delete(serial);
        this.log.warn("[mqtt] subscribe failed", serial, err.message);
        return;
      }
      this.pushall(serial, true);
    });
  }
  pushall(serial, force = false) {
    const last = this.lastPushall.get(serial) || 0;
    if (!force && Date.now() - last < PUSHALL_MIN_INTERVAL_MS) return false;
    this.lastPushall.set(serial, Date.now());
    this.publish(serial, { pushing: { sequence_id: String(this.nextSeq()), command: "pushall", version: 1, push_target: 1 } });
    return true;
  }
  nextSeq() {
    this.seq = (this.seq + 1) % 1e6;
    return this.seq;
  }
  publish(serial, payload) {
    if (!this.client?.connected) return false;
    this.client.publish(`device/${serial}/request`, JSON.stringify(payload), { qos: 0 });
    return true;
  }
  /**
   * Send a print/system command and wait for the printer's echo.
   * Resolves { ok: true } | { ok: false, reason } | { ok: null } (no reply; may still have worked).
   */
  command(serial, section, body) {
    return new Promise((resolve) => {
      const seq = String(this.nextSeq());
      const payload = { [section]: { sequence_id: seq, ...body } };
      if (!this.publish(serial, payload)) {
        resolve({ ok: false, reason: "Not connected" });
        return;
      }
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        resolve({ ok: null });
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(seq, { resolve, timer });
    });
  }
  onMessage(topic, buf) {
    const m = topic.match(/^device\/([^/]+)\/report$/);
    if (!m) return;
    const serial = m[1];
    let msg;
    try {
      msg = JSON.parse(buf.toString("utf8"));
    } catch {
      return;
    }
    for (const section of ["print", "system"]) {
      const s = msg[section];
      if (s && s.sequence_id !== void 0 && this.pending.has(String(s.sequence_id)) && s.command && s.command !== "push_status") {
        const p = this.pending.get(String(s.sequence_id));
        this.pending.delete(String(s.sequence_id));
        clearTimeout(p.timer);
        const failed = s.result && String(s.result).toLowerCase() !== "success";
        const errCode = s.err_code ?? s.errno;
        p.resolve(failed ? { ok: false, reason: s.reason || (errCode ? `Error ${errCode}` : "Rejected"), errCode } : { ok: true });
      }
    }
    const slots = externalDebug(msg);
    if (slots) this.logOnChange("slots", serial, slots);
    if (Array.isArray(msg.print?.hms)) this.logOnChange("hms", serial, { hms: msg.print.hms, err: msg.print.print_error });
    this.lastHeard.set(serial, Date.now());
    const rec = this.recovery.get(serial);
    if (rec) {
      this.recovery.delete(serial);
      this.log.info(`[feed] updates from ${this.printer(serial).name || serial.slice(-4)} are back`);
    }
    const st = this.printer(serial);
    const wasOnline = st.cloudOnline;
    st.cloudOnline = true;
    st.heardAt = Date.now();
    if (applyReport(st, msg) || wasOnline !== true) this.emit("update", serial);
  }
  logOnChange(tag, serial, value) {
    const key = `${tag}:${serial}`;
    // Reports arrive in pieces, so compare field by field rather than with the previous piece.
    const known = this.lastDiag.get(key) || {};
    const changed = Object.fromEntries(Object.entries(value).filter(([f, v]) => v !== void 0 && known[f] !== JSON.stringify(v)));
    if (!Object.keys(changed).length) return;
    for (const [f, v] of Object.entries(changed)) known[f] = JSON.stringify(v);
    this.lastDiag.set(key, known);
    this.log.info(`[${tag}] ${serial.slice(-4)} ${JSON.stringify(changed)}`);
  }
};
module.exports = { CloudSession };

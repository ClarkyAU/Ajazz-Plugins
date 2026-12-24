"use strict";
var path = require("path");
var fs = require("fs");
var { StreamDock } = require("./streamdock");
var { CloudSession } = require("./cloud-session");
var cloud = require("./bambu-cloud");
var R = require("./render");
var S = require("./svg");
var schema = require("./schema");
var { realPosition, buildGroups } = require("./layout");
var { SPEEDS, alertState, sampleHistory, HISTORY_STEP_MS } = require("./printer-state");
var { createLogger } = require("./log");
var { Updater } = require("../updater/update");
var PREFIX = "com.clarkyau.bambumonitor.";
var PLUGIN_DIR = path.resolve(__dirname, "..");
var log = createLogger(PLUGIN_DIR);
var updater = new Updater({ config: require("../updater/plugin.json"), current: require("../package.json").version, pluginDir: PLUGIN_DIR, scriptDir: __dirname, log: (m) => log.info("Update: " + m) });
updater.on("change", () => sendPiState());
process.on("uncaughtException", (e) => log.error("Uncaught", e));
process.on("unhandledRejection", (e) => log.error("Unhandled rejection", e));
var dock = new StreamDock(process.argv, log);
var session = new CloudSession(log);
var globals = {};
var globalsLoaded = false;
var keys = /* @__PURE__ */ new Map();
var roleOf = /* @__PURE__ */ new Map();
var pendingLogin = null;
var authMessage = "";
var pi = null;
var blinkOn = false;
var BLINK_MS = 700;
var ackedAlerts = /* @__PURE__ */ new Map();
var alertSeen = /* @__PURE__ */ new Map();
var PROFILES_DIR = process.env.BAMBU_DOCK_TEST_PROFILES || path.resolve(PLUGIN_DIR, "..", "..", "profiles");
var PAGES_DIR = path.join(PLUGIN_DIR, "pages");
var CODE_HELP = 'If your account uses Google or Apple sign-in and this keeps failing, add a password in the Bambu Handy app (Profile \u2192 Account Security \u2192 Change Password; Google sign-in keeps working), then use "Sign in with password".';
var idOf = (action) => String(action || "").startsWith(PREFIX) ? String(action).slice(PREFIX.length) : String(action || "").split(".").pop();
var signedIn = () => !!globals.token;
var hasSetupKey = () => [...keys.values()].some((k) => k.kind === "setup");
function serialFor(k) {
  const want = k.settings.printer;
  // A chosen printer is never swapped for another one: Stop must not reach a printer you didn't pick.
  if (want) return !session.devices.length || session.devices.some((d) => d.id === want) ? want : null;
  return session.devices[0]?.id || null;
}
function updateWanted() {
  session.setWanted(new Set([...keys.values()].filter((k) => k.kind !== "setup").map(serialFor).filter(Boolean)));
}
function shortError(msg) {
  const m = String(msg || "");
  if (/sign in again|expired|unauthor|rejected/i.test(m)) return "Sign in again";
  if (/reach|network|ENOTFOUND|ECONN|timed out/i.test(m)) return "No connection";
  if (/cloudflare/i.test(m)) return "Blocked by Bambu";
  return m.slice(0, 40) || "Not connected";
}
function setupStatus() {
  if (pendingLogin) return { level: "busy", word: pendingLogin.tfaKey ? "Enter 2FA code" : "Enter code", name: pendingLogin.account, detail: "In key settings" };
  if (!signedIn()) return { level: "off", word: "Sign in", name: "Not signed in", detail: "In key settings" };
  if (session.status === "error") return { level: "bad", word: "Error", name: shortError(session.statusMessage), detail: "Press to retry" };
  if (session.status === "connecting" || session.status === "signedOut") return { level: "busy", word: "Connecting", name: globals.account || "", detail: "" };
  const n = session.devices.length;
  if (!n) return { level: "warn", word: "No printers", name: globals.account || "", detail: "On this account" };
  const online = session.devices.filter((d) => d.online).length;
  return {
    level: "ok",
    word: "Connected",
    name: n === 1 ? session.devices[0].name : `${n} printers`,
    detail: n === 1 ? session.devices[0].model || (online ? "Online" : "Offline") : `${online} online`
  };
}
function gate() {
  if (!signedIn()) {
    return { icon: "sliders", color: S.C.amber, title: hasSetupKey() ? "Finish the Setup key" : "Add the Setup key" };
  }
  if (session.status === "error") return { icon: "warn", color: S.C.red, title: shortError(session.statusMessage), detail: "See Setup key" };
  if (!session.devices.length) {
    if (session.status === "connected") return { icon: "printer", color: S.C.muted, title: "No printers", detail: "On this account" };
    return { icon: "refresh", color: S.C.blue, title: "Connecting\u2026" };
  }
  return null;
}
function activeAlert(k, st) {
  if (k.kind !== "print") return null;
  const o = schema.resolve("print", k.settings);
  if (!schema.isOn(o.flashOnAlert)) return null;
  // Forget whatever has cleared, so it flashes again if it comes back.
  const all = alertState(st, "any")?.parts || [];
  const acked = (ackedAlerts.get(st.serial) || []).filter((p) => all.includes(p));
  ackedAlerts.set(st.serial, acked);
  const seen = alertSeen.get(st.serial);
  const isNew = all.some((p) => !seen?.parts.includes(p));
  alertSeen.set(st.serial, { parts: all, since: isNew ? Date.now() : seen?.since || 0 });
  const a = alertState(st, o.alertLevel);
  if (!a || a.parts.every((p) => acked.includes(p))) return null;
  const limitMin = Number(o.flashFor) || 0;
  if (limitMin && Date.now() - alertSeen.get(st.serial).since > limitMin * 6e4) return null;
  return a;
}
function checkAtTarget(context, k, st) {
  const role = roleOf.get(context);
  if (!["nozzle", "nozzle2", "bed", "chamber"].includes(role)) return;
  const o = schema.resolve("temp", k.settings);
  const t = st[role] || {};
  const at = t.target > 0 && t.cur !== null && Math.abs(t.cur - t.target) <= 2;
  if (schema.isOn(o.flashAtTarget) && at && k.atTarget === false) {
    dock.showOk(context);
    flash(context, "ok", "At temperature", 5e3);
  }
  k.atTarget = t.target > 0 ? at : null;
}
var pageCache = { at: 0, list: [] };
var PAGE_ID = /^[A-Za-z0-9-]+\.sdProfile$/;
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
}
function readPages() {
  if (Date.now() - pageCache.at < 5e3) return pageCache.list;
  const list = [];
  try {
    for (const dir of fs.readdirSync(PROFILES_DIR)) {
      if (!PAGE_ID.test(dir)) continue;
      let m;
      try {
        m = readJson(path.join(PROFILES_DIR, dir, "manifest.json"));
      } catch {
        continue;
      }
      const pages = m?.Pages?.Pages;
      if (!m?.DeviceSerialNumber || !Array.isArray(pages) || !pages.length) continue;
      pages.forEach((id, i) => {
        if (typeof id !== "string" || !PAGE_ID.test(id)) return;
        const nested = path.join(PROFILES_DIR, dir, "profiles", id);
        const folder = id === dir ? path.join(PROFILES_DIR, dir) : fs.existsSync(nested) ? nested : path.join(PROFILES_DIR, id);
        list.push({
          id,
          folder,
          label: pages.length > 1 ? `${m.Name || "Page"} \u2013 page ${i + 1}` : String(m.Name || "Page"),
          devices: [m.DeviceUUID, m.DeviceSerialNumber].filter(Boolean)
        });
      });
    }
  } catch (e) {
    log.warn("Could not read the Ajazz pages:", e.message);
  }
  list.sort((a, b) => a.label.localeCompare(b.label, void 0, { numeric: true }));
  pageCache = { at: Date.now(), list };
  return list;
}
function devicePages(device) {
  const list = readPages();
  const mine = list.filter((p) => p.devices.some((d) => d === device || device && String(device).includes(d)));
  return mine.length ? mine : list;
}
function listPages(device) {
  return devicePages(device).map(({ id, label }) => ({ id, label }));
}
function ensurePageSetting(context, k) {
  const want = k.settings.press === "page" && k.settings.pageTarget ? `pages/${k.settings.pageTarget}` : void 0;
  if (k.settings.ProfileUUID === want) return false;
  const s = { ...k.settings };
  if (want) s.ProfileUUID = want;
  else delete s.ProfileUUID;
  k.settings = s;
  dock.setSettings(context, s);
  return true;
}
var loggedDevice = false;
function goToPage(context, k) {
  if (!loggedDevice) {
    loggedDevice = true;
    log.info(`Go to page: this deck is "${k.device}"`);
  }
  const target = k.settings.pageTarget;
  if (!target || !PAGE_ID.test(target)) {
    flash(context, "warn", "Pick a page in key settings");
    return;
  }
  pageCache.at = 0;
  const page = devicePages(k.device).find((p) => p.id === target);
  if (!page || !fs.existsSync(path.join(page.folder, "manifest.json"))) {
    flash(context, "warn", "Page not found");
    log.warn("Go to page: not found", target);
    return;
  }
  try {
    const dest = path.join(PAGES_DIR, target);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(PAGES_DIR, { recursive: true });
    fs.cpSync(page.folder, dest, {
      recursive: true,
      filter: (src) => {
        const rel = path.relative(page.folder, src);
        return !/^profiles([\\/]|$)/.test(rel) && !/\.(bak|before-rename)$/.test(rel);
      }
    });
  } catch (e) {
    log.warn("Go to page: copy failed", e.message);
    flash(context, "err", "Could not open page");
    return;
  }
  const changed = ensurePageSetting(context, k);
  setTimeout(() => {
    dock.send({ event: "onSwitchToFolderProfile", action: `${PREFIX}pagejump`, context, device: k.device, payload: { settings: {} } });
    log.info(`Go to page: opened ${page.label} (${target}) as a folder`);
  }, changed ? 150 : 0);
}
var renderTimer = null;
function scheduleRender(soon = true) {
  if (renderTimer) {
    if (!soon) return;
    clearTimeout(renderTimer);
  }
  renderTimer = setTimeout(() => {
    renderTimer = null;
    renderAll();
  }, soon ? 40 : 250);
}
function setKey(context, svg) {
  const k = keys.get(context);
  if (!k || !svg) return;
  let img = k.cache.get(svg);
  if (!img) {
    img = S.dataUrl(svg);
    k.cache.set(svg, img);
    if (k.cache.size > 3) k.cache.delete(k.cache.keys().next().value);
  }
  if (img !== k.lastImage) {
    k.lastImage = img;
    dock.setImage(context, img);
    live.images++;
    live.keysChanged.add(context);
  }
}
var live = { updates: 0, renders: 0, images: 0, keysChanged: /* @__PURE__ */ new Set() };
function printerSummary(st) {
  const t = (x) => x && x.cur !== null && x.cur !== void 0 ? `${x.cur}/${x.target ?? "-"}` : "-";
  const parts = [
    st.gcodeState || "?",
    st.percent !== null ? `${st.percent}pct` : "",
    st.remainingMin !== null ? `${st.remainingMin}min left` : "",
    `nozzle ${t(st.nozzle)}`,
    st.nozzle2.cur !== null ? `nozzle2 ${t(st.nozzle2)}` : "",
    `bed ${t(st.bed)}`
  ];
  return parts.filter(Boolean).join(" ");
}
setInterval(() => {
  const shown = [...keys.values()].filter((k) => k.kind !== "setup").length;
  if (!shown && !live.updates) return;
  const printers = [...session.printers.values()].filter((st) => st.gotReport).map((st) => `${st.name || st.serial.slice(-4)}: ${printerSummary(st)}`).join(" | ");
  log.info(`[live] last 10 min: ${live.updates} printer updates, ${live.renders} redraws, ${live.images} key pictures sent to ${live.keysChanged.size} of ${shown} keys | ${printers}`);
  live.updates = 0;
  live.renders = 0;
  live.images = 0;
  live.keysChanged.clear();
}, 6e5).unref?.();
function renderAll() {
  live.renders++;
  const now = /* @__PURE__ */ new Date();
  const list = [];
  for (const [context, k] of keys) {
    const serial = k.kind === "setup" ? "" : serialFor(k) || "";
    const solo = k.kind === "setup" || k.multi || k.settings.join === false || k.settings.join === "false";
    list.push({ context, device: k.device, col: k.col, row: k.row, joinKey: `${k.kind}|${serial}`, solo, kind: k.kind, serial });
  }
  const byCtx = new Map(list.map((x) => [x.context, x]));
  const g = gate();
  for (const grp of buildGroups(list)) {
    const first = byCtx.get(grp.anchor);
    const kind = first.kind;
    try {
      const st = first.serial ? session.printer(first.serial) : null;
      const cells = grp.keys.map((gk) => {
        const k = keys.get(gk.context);
        if (k.pending && (k.pending.until < Date.now() || st && st.gcodeState !== k.pending.from)) k.pending = null;
        return {
          context: gk.context,
          dx: gk.dx,
          dy: gk.dy,
          o: schema.resolve(kind, k.settings),
          acc: S.C.accent,
          flash: k.flash && k.flash.until > Date.now() ? k.flash : null,
          armed: k.armedUntil > Date.now(),
          pending: k.pending,
          alertBlink: !!(st && blinkOn && activeAlert(k, st))
        };
      });
      let gateMsg = kind === "setup" ? null : g;
      if (!gateMsg && kind !== "setup" && !st) gateMsg = { icon: "printer", color: S.C.amber, title: "Printer not found", detail: "Pick in settings" };
      const stale = st && (!st.gotReport || Date.now() - st.heardAt > 12e4);
      if (!gateMsg && kind !== "setup" && stale && session.status !== "connected") gateMsg = { icon: "refresh", color: S.C.blue, title: "Connecting\u2026" };
      const images = R.renderGroup(kind, grp, cells, st, { now, gate: gateMsg, setup: setupStatus() });
      const roles = kind === "setup" || gateMsg ? null : R.assignRoles(kind, grp, cells, st);
      for (const cell of cells) {
        roleOf.set(cell.context, kind === "setup" ? "setup" : roles ? roles.find((r) => r.context === cell.context).role : "");
        setKey(cell.context, images.get(cell.context));
      }
    } catch (e) {
      log.error(`Render failed (${kind})`, e);
    }
  }
  logLayout();
}
var lastLayout = "";
function logLayout() {
  const human = [...keys.entries()].sort((a, b) => a[1].row - b[1].row || a[1].col - b[1].col).map(([c, k]) => `${k.kind}@${k.col + 1},${k.row + 1}=${roleOf.get(c) || "-"}`).join(" ");
  if (human === lastLayout) return;
  lastLayout = human;
  log.info(`Layout: ${human}`);
}
function flash(context, kind, textValue, ms = 2500) {
  const k = keys.get(context);
  if (!k) return;
  k.flash = { kind, text: textValue, until: Date.now() + ms };
  scheduleRender();
  setTimeout(() => scheduleRender(), ms + 50);
}
setInterval(() => {
  blinkOn = !blinkOn;
  let any = false;
  for (const k of keys.values()) {
    const serial = signedIn() && k.kind === "print" ? serialFor(k) : null;
    const flashing = !!(serial && activeAlert(k, session.printer(serial)));
    if (flashing || k.wasFlashing) any = true;
    k.wasFlashing = flashing;
  }
  if (any) renderAll();
}, BLINK_MS).unref?.();
setInterval(() => {
  for (const st of session.printers.values()) sampleHistory(st);
  scheduleRender(false);
}, HISTORY_STEP_MS).unref?.();
setInterval(() => scheduleRender(false), 3e4).unref?.();
function saveGlobals(patch) {
  globals = { ...globals, ...patch };
  for (const key of Object.keys(globals)) if (globals[key] === void 0) delete globals[key];
  dock.setGlobalSettings(globals);
}
var RETRY_MS = [5e3, 1e4, 3e4, 6e4, 12e4, 3e5];
var retryTimer = null;
var retryCount = 0;
/** Bambu or the network was unreachable: try again on our own, less often each time. */
function retryLater() {
  clearTimeout(retryTimer);
  const wait = RETRY_MS[Math.min(retryCount++, RETRY_MS.length - 1)];
  log.info(`Trying again in ${wait / 1e3}s`);
  retryTimer = setTimeout(startSession, wait);
}
session.on("retry", retryLater);
async function startSession() {
  clearTimeout(retryTimer);
  if (!signedIn()) {
    session.stop();
    scheduleRender();
    sendPiState();
    return;
  }
  try {
    await session.start({ region: globals.region || "global", token: globals.token, refreshToken: globals.refreshToken, username: globals.username });
    if (session.auth?.username && session.auth.username !== globals.username) saveGlobals({ username: session.auth.username });
    authMessage = "";
  } catch (e) {
    if (e.code === "superseded") return;
    log.warn("Session start failed:", e.message);
    authMessage = e.message;
    if (e.code === "unauthorized") {
      saveGlobals({ token: void 0, refreshToken: void 0, username: void 0 });
      session.stop();
      authMessage = "Your Bambu sign-in expired. Please sign in again.";
    } else {
      if (e.code === "cloudflare") retryCount = RETRY_MS.length - 1; // blocked: don't hammer it
      retryLater();
    }
  }
  updateWanted();
  scheduleRender();
  sendPiState();
}
session.on("update", (serial) => {
  live.updates++;
  const st = session.printer(serial);
  sampleHistory(st);
  for (const [c, k] of keys) if (k.kind === "temp" && serialFor(k) === serial) checkAtTarget(c, k, st);
  scheduleRender(false);
});
session.on("status", (status) => {
  if (status === "connected") retryCount = 0;
  scheduleRender();
  sendPiState();
});
session.on("devices", () => {
  updateWanted();
  scheduleRender();
  sendPiState();
});
session.on("tokens", (t) => saveGlobals({ token: t.token, refreshToken: t.refreshToken }));
async function finishLogin(tokens, region) {
  pendingLogin = null;
  saveGlobals({ region, account: globals.account, token: tokens.accessToken, refreshToken: tokens.refreshToken, username: void 0 });
  authMessage = "";
  log.info("Signed in to Bambu cloud");
  await startSession();
}
function authState() {
  if (pendingLogin?.tfaKey) return "needTfa";
  if (pendingLogin) return "needCode";
  return signedIn() ? "signedIn" : "signedOut";
}
function sendPiState() {
  if (!pi) return;
  const k = keys.get(pi.context);
  if (!k) return;
  dock.sendToPropertyInspector(pi.context, pi.action, {
    type: "state",
    kind: k.kind,
    role: roleOf.get(pi.context) || "",
    settings: k.settings,
    auth: authState(),
    hasSetupKey: hasSetupKey(),
    account: globals.account || pendingLogin?.account || "",
    region: globals.region || "global",
    connection: session.status,
    message: authMessage,
    setup: setupStatus(),
    devices: session.devices.map((d) => ({ id: d.id, name: d.name, model: d.model, online: d.online })),
    printer: serialFor(k),
    pages: k.kind === "setup" ? [] : listPages(k.device),
    update: updater.view()
  });
}
async function onPiMessage(context, action, p) {
  pi = { context, action };
  if (updater.onPanel(p.type)) return;
  const k = keys.get(context);
  try {
    switch (p.type) {
      case "hello":
        break;
      case "settings":
        if (k && p.settings && typeof p.settings === "object") {
          k.settings = p.settings;
          ensurePageSetting(context, k);
          updateWanted();
        }
        break;
      case "login": {
        const region = p.region === "china" ? "china" : "global";
        const account = String(p.account || "").trim();
        if (!account || !p.password) {
          authMessage = "Enter your Bambu account email and password.";
          break;
        }
        globals.account = account;
        authMessage = "Signing in\u2026";
        sendPiState();
        const r = await cloud.login(region, account, String(p.password));
        if (r.kind === "token") {
          await finishLogin(r, region);
          break;
        }
        pendingLogin = { region, account, tfaKey: r.kind === "tfa" ? r.tfaKey : null };
        authMessage = r.kind === "tfa" ? "Enter the code from your authenticator app." : `Bambu sent a verification code to ${account}.`;
        break;
      }
      case "emailCode": {
        const region = p.region === "china" ? "china" : "global";
        const account = String(p.account || "").trim();
        if (!account) {
          authMessage = "Enter the email address on your Bambu account.";
          break;
        }
        globals.account = account;
        authMessage = "Sending code\u2026";
        sendPiState();
        try {
          await cloud.requestCode(region, account);
        } catch (e) {
          authMessage = `${e.message}. ${CODE_HELP}`;
          break;
        }
        pendingLogin = { region, account, tfaKey: null, viaCode: true };
        authMessage = `Code sent to ${account}. Check your inbox (and spam folder).`;
        break;
      }
      case "code": {
        if (!pendingLogin) break;
        authMessage = "Checking code\u2026";
        sendPiState();
        let t;
        try {
          t = pendingLogin.tfaKey ? await cloud.loginWithTfa(pendingLogin.region, pendingLogin.tfaKey, String(p.code || "").trim()) : await cloud.loginWithCode(pendingLogin.region, pendingLogin.account, String(p.code || "").trim());
        } catch (e) {
          if (e.code === "code_incorrect" || e.code === "code_expired" || e.code === "network") throw e;
          if (pendingLogin.viaCode) {
            pendingLogin = null;
            throw new Error(`${e.message}. ${CODE_HELP}`);
          }
          throw e;
        }
        await finishLogin(t, pendingLogin.region);
        break;
      }
      case "resendCode":
        if (pendingLogin && !pendingLogin.tfaKey) {
          await cloud.requestCode(pendingLogin.region, pendingLogin.account);
          authMessage = "A new code has been sent.";
        }
        break;
      case "cancelLogin":
        pendingLogin = null;
        authMessage = "";
        break;
      case "token": {
        const token = String(p.token || "").trim().replace(/^Bearer\s+/i, "");
        if (!token) {
          authMessage = "Paste a token first.";
          break;
        }
        globals.account = String(p.account || globals.account || "").trim();
        await finishLogin({ accessToken: token }, p.region === "china" ? "china" : "global");
        break;
      }
      case "logout":
        pendingLogin = null;
        authMessage = "";
        clearTimeout(retryTimer);
        session.stop();
        saveGlobals({ token: void 0, refreshToken: void 0, username: void 0 });
        log.info("Signed out");
        break;
      case "refreshDevices":
        if (signedIn()) {
          if (session.status === "error" || session.status === "signedOut") await startSession();
          else await session.refreshDevices();
        }
        break;
      case "openUrl":
        if (/^https:\/\/(www\.)?bambulab\.(com|cn)\//.test(p.url || "")) dock.openUrl(p.url);
        break;
      default:
        break;
    }
  } catch (e) {
    log.warn("Settings action failed:", p.type, e.message);
    authMessage = e.message;
  }
  scheduleRender();
  sendPiState();
}
async function onKeyUp(context) {
  const k = keys.get(context);
  if (!k) return;
  if (k.kind === "setup") return pressSetup(context);
  if (!signedIn()) {
    dock.showAlert(context);
    return;
  }
  const serial = serialFor(k);
  if (!serial) {
    dock.showAlert(context);
    return;
  }
  const st = session.printer(serial);
  const flashingHere = [...keys.values()].some((x) => x.kind === "print" && serialFor(x) === serial && activeAlert(x, st));
  if (flashingHere) {
    ackedAlerts.set(serial, alertState(st, "any").parts);
    dock.showOk(context);
    renderAll();
    return;
  }
  const o = schema.resolve(k.kind, k.settings);
  if (k.kind !== "controls") {
    if (o.press === "none") return;
    if (o.press === "page") {
      goToPage(context, k);
      return;
    }
    if (o.press === "studio") {
      dock.openUrl("bambustudio://open");
      return;
    }
    if (o.press === "url") {
      if (/^https?:\/\//i.test(o.pressUrl || "")) dock.openUrl(o.pressUrl);
      else flash(context, "warn", "Set a web page in key settings");
      return;
    }
    if (session.pushall(serial)) dock.showOk(context);
    else scheduleRender();
    return;
  }
  const role = roleOf.get(context) || "pause";
  switch (role) {
    case "pause": {
      const resume = st.gcodeState === "PAUSE";
      if (!resume && st.gcodeState !== "RUNNING" && st.gcodeState !== "PREPARE") {
        dock.showAlert(context);
        return;
      }
      k.pending = { verb: resume ? "Resuming" : "Pausing", from: st.gcodeState, until: Date.now() + 2e4 };
      scheduleRender();
      setTimeout(() => scheduleRender(), 20050);
      return runCommand(context, serial, "print", { command: resume ? "resume" : "pause" });
    }
    case "stop": {
      if (!R.isActive(st)) {
        dock.showAlert(context);
        return;
      }
      if (k.armedUntil > Date.now()) {
        k.armedUntil = 0;
        return runCommand(context, serial, "print", { command: "stop" }, "Stopping");
      }
      k.armedUntil = Date.now() + 3e3;
      scheduleRender();
      setTimeout(() => scheduleRender(), 3050);
      return;
    }
    case "light": {
      const node = o.lightNode || "chamber_light";
      const mode = st.lights[node] ? "off" : "on";
      const timing = node === "heatbed_light" ? { led_on_time: 0, led_off_time: 0 } : { led_on_time: 500, led_off_time: 500 };
      return runCommand(context, serial, "system", { command: "ledctrl", led_node: node, led_mode: mode, ...timing, loop_times: 0, interval_time: 0 });
    }
    case "speed": {
      if (!R.isActive(st)) {
        flash(context, "warn", "Only while printing");
        dock.showAlert(context);
        return;
      }
      const cur = st.speedLevel || 2;
      const next = o.speedPress === "set" ? Number(o.speedLevel) : o.speedPress === "down" ? (cur + 2) % 4 + 1 : cur % 4 + 1;
      return runCommand(context, serial, "print", { command: "print_speed", param: String(next) }, SPEEDS[next] || "Speed");
    }
    default:
      return void 0;
  }
}
function pressSetup(context) {
  if (!signedIn()) {
    dock.openUrl("https://bambulab.com/en/sign-in");
    return;
  }
  if (session.status === "error" || session.status === "signedOut") {
    startSession();
    dock.showOk(context);
    return;
  }
  session.refreshDevices().catch((e) => log.warn("Refresh failed:", e.message));
  for (const s of session.wanted) session.pushall(s, true);
  dock.showOk(context);
}
async function runCommand(context, serial, section, body, pendingText) {
  if (session.status !== "connected") {
    flash(context, "err", "Not connected");
    dock.showAlert(context);
    return;
  }
  if (pendingText) flash(context, "ok", pendingText, 8e3);
  const res = await session.command(serial, section, body);
  log.info("Command", body.command, JSON.stringify(res));
  const k = keys.get(context);
  if (res.ok === true) {
    if (k) k.flash = null;
    dock.showOk(context);
    scheduleRender();
    session.pushall(serial, true);
  } else if (res.ok === false) {
    if (k) k.pending = null;
    const blocked = res.errCode === 84033543 || /auth|verify|sign|permission|denied/i.test(res.reason || "");
    flash(context, "err", blocked ? "Blocked by printer" : res.reason || "Rejected", 4e3);
    dock.showAlert(context);
  } else {
    if (!k?.pending) flash(context, "warn", "Sent", 1500);
    setTimeout(() => session.pushall(serial, true), 2500);
  }
}
dock.on("connected", () => {
  log.info("Registered with Stream Dock");
  dock.getGlobalSettings();
});
dock.on("didReceiveGlobalSettings", (m) => {
  const incoming = m.payload?.settings || {};
  const tokenChanged = incoming.token !== globals.token;
  globals = { ...incoming };
  const first = !globalsLoaded;
  globalsLoaded = true;
  if (first) for (const [c, k] of keys) migrateKey(c, k);
  if (first || tokenChanged) startSession();
  else {
    scheduleRender();
    sendPiState();
  }
});
function migrateKey(context, k) {
  if (!k.legacy || k.migrated || !globalsLoaded) return;
  const s = { ...k.settings };
  if (k.kind === "temp" && !s.unit && globals.units) s.unit = globals.units;
  if (k.kind === "print" && !s.clock && globals.clock) s.clock = globals.clock;
  k.settings = s;
  k.migrated = true;
  dock.setSettings(context, s);
}
dock.on("willAppear", (m) => {
  const id = idOf(m.action);
  const norm = schema.normalise(id, m.payload?.settings || {});
  if (!norm.kind) {
    log.warn("Unknown action", m.action);
    return;
  }
  const pos = realPosition(m.payload?.coordinates);
  const k = {
    id,
    kind: norm.kind,
    legacy: norm.legacy,
    device: m.device || "",
    col: pos.col,
    row: pos.row,
    multi: !!m.payload?.isInMultiAction,
    settings: norm.settings,
    flash: null,
    armedUntil: 0,
    pending: null,
    lastImage: null,
    cache: /* @__PURE__ */ new Map(),
    wasFlashing: false,
    atTarget: null
  };
  keys.set(m.context, k);
  log.info(`Key added: ${norm.kind}${norm.legacy ? ` (from v1 ${id})` : ""} at column ${pos.col + 1}, row ${pos.row + 1} (reported ${JSON.stringify(m.payload?.coordinates || {})})`);
  dock.setTitle(m.context, "");
  migrateKey(m.context, k);
  updateWanted();
  scheduleRender();
});
dock.on("willDisappear", (m) => {
  keys.delete(m.context);
  roleOf.delete(m.context);
  if (pi?.context === m.context) pi = null;
  updateWanted();
  scheduleRender();
});
dock.on("didReceiveSettings", (m) => {
  const k = keys.get(m.context);
  if (!k) return;
  k.settings = schema.normalise(k.id, m.payload?.settings || {}).settings;
  ensurePageSetting(m.context, k);
  updateWanted();
  scheduleRender();
  if (pi?.context === m.context) sendPiState();
});
dock.on("keyUp", (m) => onKeyUp(m.context).catch((e) => log.error("keyUp", e)));
dock.on("propertyInspectorDidAppear", (m) => {
  pi = { context: m.context, action: m.action };
  sendPiState();
});
dock.on("propertyInspectorDidDisappear", (m) => {
  if (pi?.context === m.context) pi = null;
});
dock.on("sendToPlugin", (m) => onPiMessage(m.context, m.action, m.payload || {}));
dock.on("systemDidWakeUp", () => {
  if (signedIn()) startSession();
});
setInterval(() => {
  if (pi) sendPiState();
}, 3e3).unref?.();
log.info(`Starting. Plugin folder: ${PLUGIN_DIR}. Node ${process.version}`);
updater.start();
dock.connect();

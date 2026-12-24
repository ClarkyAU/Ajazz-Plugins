"use strict";
// System Vitals: load, temperatures and speeds of this PC on the keys of an Ajazz / Stream Dock deck.
const WebSocket = require("ws");
const log = require("./log");
const openWithWindows = require("./open");
const { realPosition, buildGroups } = require("./layout");
const { NvidiaSmi } = require("./nvidia");
const { Store, sourceName } = require("./store");
const { Lhm, sensor } = require("./lhm");
const { renderGroup, statusKey } = require("./render");
const { keyImage } = require("./svg");
const { Updater } = require("../updater/update");

const VERSION = require("../package.json").version;
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const pluginUUID = arg("-pluginUUID");
const fin = Number.isFinite;

// ------------------------------------------------------------------ state
const keys = new Map(); // context -> { action, device, col, row, settings, solo, role, image }
let panel = null; // the open settings panel: { context, action, kind, told }
let globals = { source: "auto", lhmPort: 8085, lhmMode: "web" }; // set on the Setup key, for all keys
let globalsReceived = false;

const store = new Store();
const helper = require("./helper")(onHelper, onHelperStatus);
const nvidia = (store.nvidia = new NvidiaSmi());
const lhm = new Lhm((list) => store.addSensors(list), changed);
const updater = new Updater({ config: require("../updater/plugin.json"), current: VERSION, pluginDir: log.dir, scriptDir: __dirname, log: (m) => log.info("Update: " + m) });
updater.on("change", tellPanel);

function onHelper(msg) {
  if (msg.type === "sample") {
    store.add(msg);
    changed();
  } else if (msg.type === "info") {
    store.setInfo(msg);
    log.info(`PC: ${msg.cpu.name} (${msg.cpu.threads} threads), ${msg.gpus.map((g) => g.name).join(", ") || "no graphics card found"}`);
  } else if (msg.type === "drives") store.cur.vols = msg.list;
  else if (msg.type === "adapters") store.adapters = msg.list;
  else if (msg.type === "sensors") store.sensorList = msg.list.map((s) => (s.kind ? sensor(s.id, s.hw, s.name, s.kind) : s));
}
function onHelperStatus() {
  changed();
  setTimeout(changed, 15100); // by then the last readings are too old to show
}

function setGlobals(s) {
  const now = {
    source: ["lhm", "hwinfo", "none"].includes(s.source) ? s.source : "auto",
    lhmPort: s.lhmPort > 0 && s.lhmPort < 65536 ? Math.round(s.lhmPort) : 8085,
    lhmMode: s.lhmMode === "log" ? "log" : "web",
  };
  if (globalsReceived && JSON.stringify(now) === JSON.stringify(globals)) return; // the panel and the software both tell
  globals = now;
  globalsReceived = true;
  store.setSource(globals.source);
  log.info(`Sensors from: ${globals.source}, LibreHardwareMonitor through its ${globals.lhmMode === "log" ? "log file" : "web server on port " + globals.lhmPort}`);
  changed();
}

// ------------------------------------------------------------------ what has to be read
const always = { gpu: false, sensors: false }; // goes on when no key shows it any more, so that its graph has no gap

function updateNeeds() {
  const shown = new Set(panel ? [panel.kind] : []);
  for (const k of keys.values()) shown.add(k.action).add(`${k.action} ${k.role}`);
  const has = (...what) => what.some((w) => shown.has(w));
  if (has("gpu", "system")) always.gpu = true;
  if (has("cpu graph", "sensor graph")) always.sensors = true;

  const sensors = always.sensors || has("cpu", "sensor", "setup");
  const from = (app) => sensors && (globals.source === "auto" || globals.source === app);
  lhm.configure({ port: globals.lhmPort, mode: globals.lhmMode, wanted: from("lhm"), running: !!store.apps.lhm });
  const searching = from("lhm") && !lhm.connected; // older versions share their readings through Windows (WMI)
  helper.need(Object.entries({
    gpu: always.gpu,
    cores: has("cpu cores"),
    procs: has("system procs"),
    top: has("cpu top", "memory top"),
    drives: has("disk space", "disk free") || !!panel && panel.kind === "disk",
    sensors,
    hwinfo: from("hwinfo"),
    wmi: searching,
    apps: searching || has("setup"),
  }).filter(([, on]) => on).map(([name]) => name));
  // vitals.exe could not use the NVIDIA driver
  nvidia.setWanted(always.gpu && !!store.info && store.info.nvml === "missing" && store.info.gpus.some((g) => g.vendor === "nvidia"));
}

// ------------------------------------------------------------------ drawing
let timer = null;
let lastError = "";
function changed() {
  if (!timer) timer = setTimeout(draw, 30); // several changes at once are drawn once
}

function draw() {
  clearTimeout(timer);
  timer = null;
  const failed = helper.status === "error";
  const ready = store.samples > 0 && !(failed && Date.now() - store.cur.at > 15000);
  let setup = null;
  const ctx = { store, loading: !globalsReceived || store.samples < 3, setup: () => setup || (setup = setupStatus()) };
  const list = [...keys].map(([context, k]) => ({ context, ...k, joinKey: k.action, solo: k.solo || k.settings.join === false || k.action === "setup" }));
  for (const group of buildGroups(list)) {
    const { action } = group.keys[0];
    try {
      const cells = ready || action === "setup" ? renderGroup(action, group, ctx) : group.keys.map((k, i) => ({ context: k.context, role: "", content: statusKey(!i, failed, failed ? helper.statusText : "Starting…", failed ? "See plugin log" : "") }));
      for (const { context, role, content } of cells) {
        const k = keys.get(context);
        const image = keyImage(content);
        k.role = role;
        if (k.image !== image) send({ event: "setImage", context, payload: { image, target: 0 } });
        k.image = image;
      }
    } catch (e) {
      if (e.stack !== lastError) log.error(`Drawing ${action} failed:`, e);
      lastError = e.stack;
    }
  }
  updateNeeds();
  tellPanel();
}

// ------------------------------------------------------------------ Setup key
// What the Setup key shows, and what a press on it does.
function setupStatus() {
  const { source } = globals;
  const { apps } = store;
  const { installing } = lhm;
  const count = (from) => store.countFrom(from + ":");
  const sensors = (n) => `${n} sensor${n === 1 ? "" : "s"}`;
  const hasKey = [...keys.values()].some((k) => k.action === "setup");
  const is = (level, word, name = "", detail = "", press) => ({ source, hasKey, level, word, name, detail, press });
  if (installing && !installing.done) return is("busy", installing.apply ? "Applying" : "Installing", "LibreHWM", installing.step);
  if (installing && installing.error && Date.now() - installing.at < 60000) return is("bad", installing.apply ? "Not applied" : "Install failed", "LibreHWM", installing.error);
  if (!globalsReceived || !store.samples) return is("busy", "Starting…");
  if (source === "none") return count("amd") ? is("ok", "Built-in", "AMD driver", "No apps used") : is("off", "Built-in", "No apps used", "No CPU temp");
  if (source !== "hwinfo" && (lhm.connected || count("lhm")))
    return is("ok", "Connected", "LibreHWM", !lhm.connected ? "via Windows" : lhm.mode === "log" ? "via log file" : sensors(count("lhm")), lhm.connected && lhm.mode === "web" ? "open" : undefined);
  if (source !== "lhm" && count("hwi")) return is("ok", "Connected", "HWiNFO", sensors(count("hwi")));
  if (source === "auto" && count("ohm")) return is("ok", "Connected", "OpenHWM", sensors(count("ohm")));
  if (source !== "hwinfo") {
    if (apps.lhm) return is("warn", lhm.mode === "log" ? "Not logging" : "No web server", "LibreHWM", "See settings");
    if (lhm.installed) return is("warn", "Not running", "LibreHWM", "Press to start", "start");
  }
  if (source !== "lhm" && apps.hwinfo) return is("warn", "Not sharing", "HWiNFO", "See settings");
  if (source === "hwinfo") return is("warn", "Not running", "HWiNFO", "Start HWiNFO");
  return source === "lhm" ? is("warn", "Not set up", "LibreHWM", "See settings") : is("off", "Not set up", "No sensor app", "See settings");
}

// ------------------------------------------------------------------ key presses
const PRESS = { taskmgr: ["taskmgr.exe"], resmon: ["resmon.exe"], netsettings: ["ms-settings:network-status"] };

function onPress({ action, role, settings }) {
  if (action === "setup") {
    const { press } = setupStatus();
    if (press === "open") send({ event: "openUrl", payload: { url: `http://127.0.0.1:${lhm.port}/` } });
    else if (press === "start") lhm.start();
    else lhm.pollIn(0);
    return;
  }
  const press = settings.press || (action === "sensor" ? "none" : "taskmgr");
  if (PRESS[press]) openWithWindows(...PRESS[press]);
  else if (press === "power") openWithWindows(role === "battery" ? "ms-settings:batterysaver" : "ms-settings:powersleep");
  else if (press === "drive") {
    const id = store.driveId(settings.drive);
    openWithWindows("explorer.exe", id === "*" ? "shell:MyComputerFolder" : id + "\\");
  }
}

// ------------------------------------------------------------------ settings panel
// What it needs to fill its lists and to say where readings come from.
function tellPanel() {
  if (!panel) return;
  const { kind, context, action } = panel;
  const payload = { type: "state", status: helper.status, statusText: helper.statusText, global: globals, update: updater.view() };
  if (kind === "setup") {
    const { installed, connected, error, installing } = lhm;
    payload.lhm = { installed, connected, error, installing, running: !!store.apps.lhm, count: store.countFrom("lhm:"), config: installed ? lhm.config : null };
    payload.hwinfo = { running: !!store.apps.hwinfo, count: store.countFrom("hwi:") };
  } else if (kind === "cpu") Object.assign(payload, { cpu: store.info && store.info.cpu, cpuTemp: store.cpuTemp && store.cpuTemp.src });
  else if (kind === "gpu") payload.gpus = store.gpus.map(({ id, name, integrated, temp, src }) => ({ id, name, integrated, temp: fin(temp) ? src || "driver" : "" }));
  else if (kind === "disk") Object.assign(payload, { drives: store.cur.vols.map(({ id, label, total }) => ({ id, label, total })), systemDrive: store.driveId() });
  else if (kind === "network") payload.adapters = store.adapters.map(({ id, name, desc, up }) => ({ id, name, desc, up }));
  else if (kind === "system") payload.battery = !!store.cur.bat;
  else if (kind === "sensor") payload.sensors = store.usableSensors().map(({ id, hw, name, unit }) => ({ id, hw, name, unit, src: sourceName(id) }));
  const told = JSON.stringify(payload);
  if (told === panel.told) return;
  panel.told = told;
  send({ event: "sendToPropertyInspector", action, context, payload });
}

function openPanel(context, action) {
  panel = { context, action, kind: action.split(".").pop() };
  changed();
}

// ------------------------------------------------------------------ messages from the Ajazz software
const socket = new WebSocket(`ws://127.0.0.1:${arg("-port")}`);
function send(msg) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function onMessage(raw) {
  const { event, action, context, device, payload: p = {} } = JSON.parse(raw);
  const key = keys.get(context);
  switch (event) {
    case "didReceiveGlobalSettings":
      return setGlobals(p.settings || {});
    case "willAppear":
      keys.set(context, { action: action.split(".").pop(), device, ...realPosition(p.coordinates), settings: p.settings || {}, solo: !!p.isInMultiAction });
      send({ event: "setTitle", context, payload: { title: "", target: 0 } });
      return changed();
    case "willDisappear":
      keys.delete(context);
      return changed();
    case "didReceiveSettings":
      if (key) key.settings = p.settings || {};
      return changed();
    case "keyUp":
      return key && onPress(key);
    case "propertyInspectorDidAppear":
      return openPanel(context, action);
    case "propertyInspectorDidDisappear":
      if (panel && panel.context === context) panel = null;
      return changed();
    case "sendToPlugin":
      if (updater.onPanel(p.type)) return;
      if (p.type === "hello") openPanel(context, action);
      else if (p.type === "global") setGlobals(p.settings);
      else if (p.type === "lhm-install") lhm.install(false);
      else if (p.type === "lhm-apply") lhm.install(true);
      else if (p.type === "lhm-start") lhm.start();
      else if (p.type === "settings" && key) {
        key.settings = p.settings;
        changed();
      }
  }
}

// ------------------------------------------------------------------ go
process.on("uncaughtException", (e) => log.error("Uncaught:", e));
let host = "?";
try { host = JSON.parse(arg("-info")).application.version; } catch (_) {} // only for the log
log.info(`Starting System Vitals ${VERSION}. Node ${process.version}, Ajazz software ${host}`);
socket.on("open", () => {
  send({ event: arg("-registerEvent"), uuid: pluginUUID });
  send({ event: "getGlobalSettings", context: pluginUUID });
  helper.start();
});
socket.on("message", onMessage);
socket.on("error", (e) => log.error("Connection to the Ajazz software:", e));
socket.on("close", () => {
  log.info("The Ajazz software closed the connection");
  helper.stop();
  nvidia.setWanted(false);
  process.exit(0);
});
updater.start();

// Mouse Info — battery and details for your wireless mouse on the Ajazz AKP153E.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { MiceState } = require('./mice');
const { readCore, profileFor } = require('./core');
const { realPosition, computeLayout } = require('./layout');
const R = require('./render');
const { Updater } = require('../updater/update');

const VERSION = require('../package.json').version;
const ROOT = path.join(__dirname, '..');
const LOG = path.join(ROOT, 'plugin.log');
const DATA_DIR = path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'mice.json');
const ID = 'com.clarkyau.mouseinfo';
const A_SETUP = ID + '.setup', A_MOUSE = ID + '.mouse';

// ---------------------------------------------------------------- log
let logSize = 0;
try { logSize = fs.statSync(LOG).size; } catch (e) { }
function log(level, msg) {
  const line = new Date().toISOString() + ' [' + level + '] ' + msg + '\n';
  try {
    if (logSize > 512 * 1024) { fs.renameSync(LOG, LOG + '.old'); logSize = 0; }
    fs.appendFileSync(LOG, line);
    logSize += Buffer.byteLength(line);
  } catch (e) { }
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) if (/^-/.test(argv[i])) o[argv[i].replace(/^-+/, '')] = argv[i + 1];
  return o;
}

// ---------------------------------------------------------------- state
function loadSaved() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { return null; }
}
const mice = new MiceState(loadSaved());
let globals = { source: 'auto', mouseId: 'auto' };
const keys = new Map(); // context -> {context, action, device, pos, settings, image}
let layout = new Map();
let ws = null;
let helperStatus = 'starting'; // starting | ok | error
let searchingUntil = 0;
const unknown = new Set(); // starts of messages that mean nothing to us, each logged once

function readGlobals(g) {
  g = g || {};
  globals = {
    source: ['auto', 'glorious', 'bluetooth'].includes(g.source) ? g.source : 'auto',
    mouseId: typeof g.mouseId === 'string' && g.mouseId ? g.mouseId : 'auto',
  };
}
function selectedMouse() { return mice.selected(globals.source, globals.mouseId); }
let core = null;
// Glorious Core's files are only of interest to a Profile key.
let coreTimer = null;
function watchCore() {
  const wanted = [...layout.values()].some(l => l.role === 'profile');
  if (wanted === !!coreTimer) return;
  clearInterval(coreTimer);
  coreTimer = wanted ? setInterval(() => { if (refreshCore()) changed(); }, 3000) : null;
  if (wanted) refreshCore();
}
function refreshCore() {
  let c = null;
  try { c = readCore(); } catch (e) { log('WARN', 'Could not read Glorious Core profiles: ' + e.message); }
  if (c === core) return false;
  core = c;
  log('INFO', 'Glorious Core profiles: ' + (core ? [...core].map(([id, v]) => id + ' current ' + v.current + ' of ' + v.profiles.length).join(', ') : 'not found'));
  return true;
}

function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(mice.toJSON()));
    fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
  } catch (e) { log('WARN', 'Could not save the last level: ' + e.message); }
}

// ---------------------------------------------------------------- drawing
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function imageFor(k) {
  const m = selectedMouse();
  if (k.action === A_SETUP) return R.setupKey(m, Date.now() < searchingUntil ? 'searching' : helperStatus);
  switch (layout.get(k.context).role) {
    case 'connection': return R.connectionKey(m);
    case 'profile': return R.profileKey(m, profileFor(m, core), k.settings);
    default: return R.batteryKey(m, k.settings);
  }
}

function relayout() {
  layout = computeLayout([...keys.values()].filter(k => k.action === A_MOUSE));
  watchCore();
}
function paintAll() {
  for (const k of keys.values()) {
    const image = R.dataUrl(imageFor(k));
    if (image === k.image) continue;
    k.image = image;
    send({ event: 'setImage', context: k.context, payload: { image, target: 0 } });
  }
}
function changed() { paintAll(); updatePanels(); }

// ---------------------------------------------------------------- settings panel
function panelState() {
  const m = selectedMouse();
  return {
    type: 'state',
    update: updater.view(),
    global: globals,
    helper: helperStatus,
    selected: m ? m.id : null,
    core: !!core,
    profile: profileFor(m, core),
    mice: mice.list().map(x => ({
      id: x.id, name: x.name, conn: x.conn, present: x.present,
      level: x.level, charging: x.charging, ageMin: x.levelAt ? Math.round((Date.now() - x.levelAt) / 60e3) : null,
    })),
  };
}
const openPanels = new Map(); // context -> action
const updater = new Updater({ config: require('../updater/plugin.json'), current: VERSION, pluginDir: ROOT, scriptDir: __dirname, log: m => log('INFO', 'Update: ' + m) });
updater.on('change', updatePanels);
function updatePanels() {
  if (!openPanels.size) return;
  const st = panelState();
  for (const [ctx, action] of openPanels) {
    const L = layout.get(ctx);
    send({ event: 'sendToPropertyInspector', action, context: ctx, payload: Object.assign({}, st, { role: L ? L.role : null, groupSize: L ? L.group.length : 1 }) });
  }
}

// ---------------------------------------------------------------- mouse.exe
let helper = null, helperStarted = 0, helperRestarts = 0, helperTimer = null;
function startHelper() {
  if (helper) return;
  const fake = process.env.MOUSEINFO_FAKE_LISTENER;
  helperStarted = Date.now();
  let p;
  try { p = helper = fake ? spawn(process.execPath, [fake]) : spawn(path.join(__dirname, 'mouse.exe'), { windowsHide: true }); }
  catch (e) { return onHelperExit(e.message); }
  let rest = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', d => {
    const lines = (rest + d).split('\n');
    rest = lines.pop();
    for (const line of lines) onHelperLine(line);
  });
  p.stdin.on('error', () => { }); // it has stopped: see exit
  p.stderr.on('data', d => log('WARN', 'mouse.exe: ' + String(d).trim().slice(0, 500)));
  p.on('error', e => { if (helper === p) onHelperExit(e.message); });
  p.on('exit', code => { if (helper === p) onHelperExit('exit code ' + code); });
}
function onHelperExit(why) {
  helper = null;
  helperStatus = 'error';
  log('WARN', 'mouse.exe stopped (' + why + ')');
  changed();
  if (Date.now() - helperStarted > 60e3) helperRestarts = 0;
  helperTimer = setTimeout(startHelper, Math.min(60e3, 2e3 * 2 ** helperRestarts++));
}
function searchAgain() {
  searchingUntil = Date.now() + 2500;
  if (helper) helper.stdin.write('rescan\n');
  else { clearTimeout(helperTimer); helperRestarts = 0; startHelper(); }
  paintAll(); setTimeout(paintAll, 2600);
}

function onHelperLine(line) {
  let ev; try { ev = JSON.parse(line); } catch (e) { log('WARN', 'mouse.exe said: ' + line.slice(0, 300)); return; }
  const t = Date.now();
  switch (ev.type) {
    case 'log': return log(ev.level.toUpperCase(), 'mouse.exe: ' + ev.msg);
    case 'ready': helperStatus = 'ok'; log('INFO', 'Listening for mice'); break;
    case 'devices':
      log('INFO', 'Glorious mice found: ' + (ev.list.map(d => d.model + ' ' + d.conn + ' ' + d.pid).join(', ') || 'none'));
      mice.setGloriousDevices(ev.list, t);
      break;
    case 'report': {
      const r = mice.gloriousReport(ev, t), from = ev.model + ' (' + ev.conn + '): ', kind = ev.hex.slice(0, 4);
      if (!r) {
        if (!unknown.has(kind) && unknown.size < 50) { unknown.add(kind); log('INFO', 'Message from ' + from + ev.hex); }
        return;
      }
      if (mice.dirty) log('INFO', r.level != null ? 'Battery ' + from + r.level + (r.charging ? ' charging' : '') : 'Profile switched on ' + from + r.profile);
      break;
    }
    case 'bt':
      mice.setBluetooth(ev.list, t);
      if (ev.list.length) log('INFO', 'Bluetooth batteries: ' + ev.list.map(d => d.name + ' ' + d.level).join(', '));
      break;
  }
  if (mice.dirty) { mice.dirty = false; save(); }
  changed();
}

// ---------------------------------------------------------------- Ajazz events
function onMessage(raw) {
  let m; try { m = JSON.parse(raw); } catch (e) { return; }
  const p = m.payload || {};
  switch (m.event) {
    case 'willAppear': {
      if (m.action !== A_SETUP && m.action !== A_MOUSE) return;
      keys.set(m.context, { context: m.context, action: m.action, device: m.device, pos: realPosition(p.coordinates), settings: p.settings || {}, image: null });
      relayout(); paintAll();
      break;
    }
    case 'willDisappear':
      keys.delete(m.context); openPanels.delete(m.context);
      relayout(); paintAll();
      break;
    case 'didReceiveSettings': {
      const k = keys.get(m.context);
      if (k) { k.settings = p.settings || {}; relayout(); changed(); }
      break;
    }
    case 'didReceiveGlobalSettings':
      readGlobals(p.settings); changed();
      break;
    case 'keyDown':
      if (m.action === A_SETUP) searchAgain();
      break;
    case 'propertyInspectorDidAppear':
      openPanels.set(m.context, m.action); updatePanels();
      break;
    case 'propertyInspectorDidDisappear':
      openPanels.delete(m.context);
      break;
    case 'sendToPlugin': {
      const k = keys.get(m.context);
      if (updater.onPanel(p.type)) break;
      if (p.type === 'hello') { openPanels.set(m.context, m.action); updatePanels(); }
      else if (p.type === 'settings' && k) { k.settings = p.settings || {}; relayout(); changed(); }
      else if (p.type === 'global') { readGlobals(p.settings); log('INFO', 'Setup: ' + JSON.stringify(globals)); changed(); }
      else if (p.type === 'rescan') searchAgain();
      break;
    }
  }
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  let host = '?';
  try { host = JSON.parse(a.info).application.version; } catch (e) { }
  log('INFO', 'Starting Mouse Info ' + VERSION + '. Node ' + process.version + ', Ajazz software ' + host);
  ws = new WebSocket('ws://127.0.0.1:' + a.port);
  ws.on('open', () => {
    send({ event: a.registerEvent, uuid: a.pluginUUID });
    send({ event: 'getGlobalSettings', context: a.pluginUUID });
  });
  ws.on('message', onMessage);
  // mouse.exe stops by itself when this process is gone.
  ws.on('close', () => { log('INFO', 'The Ajazz software closed the connection'); if (mice.list().length) save(); process.exit(0); });
  ws.on('error', e => log('ERROR', 'WebSocket: ' + e.message));
  startHelper();
  updater.start();
}

process.on('uncaughtException', e => log('ERROR', 'Uncaught: ' + (e && e.stack || e)));
main();

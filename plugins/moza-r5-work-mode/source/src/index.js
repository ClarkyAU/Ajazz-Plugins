'use strict';
// Moza Base plugin for the Ajazz Stream Dock software.
// One key shows the base's Work/Standby mode and toggles it. Optionally follows the cockpit smart plug:
// plug on -> base to Work, Pit House started; plug off -> Pit House closed, base to Standby.
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const keys = require('./keys');
const serial = require('./serial');
const { Watcher } = require('./cockpit');
const { Updater } = require('../updater/update');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const LOG_FILE = path.join(PLUGIN_DIR, 'plugin.log');
const SETTINGS_FILE = path.join(PLUGIN_DIR, 'settings.json');
const LAST_FILE = path.join(PLUGIN_DIR, 'serial-last.json');
const VERSION = require('../package.json').version;

let logSize = 0;
try { logSize = fs.statSync(LOG_FILE).size; } catch (_) { /* first run */ }
function writeLog(level, args) {
  const line = `${new Date().toISOString()} [${level}] ${args.map((a) => (a instanceof Error ? a.stack : a)).join(' ')}\n`;
  try {
    if (logSize > 512 * 1024) { fs.renameSync(LOG_FILE, LOG_FILE + '.old'); logSize = 0; }
    fs.appendFileSync(LOG_FILE, line);
    logSize += Buffer.byteLength(line);
  } catch (_) { /* ignore */ }
}
const log = { info: (...a) => writeLog('INFO', a), warn: (...a) => writeLog('WARN', a), error: (...a) => writeLog('ERROR', a) };
process.on('uncaughtException', (e) => log.error('Uncaught:', e));
process.on('unhandledRejection', (e) => log.error('Unhandled rejection:', e));

function arg(name) { const i = process.argv.indexOf('-' + name); return i >= 0 ? process.argv[i + 1] : undefined; }
const port = arg('port');
const pluginUUID = arg('pluginUUID');
const registerEvent = arg('registerEvent') || 'registerPlugin';
let hostInfo = {};
try { hostInfo = JSON.parse(arg('info') || '{}'); } catch (_) { /* ignore */ }
log.info(`Moza Base ${VERSION} starting. Host: ${(hostInfo.application && hostInfo.application.version) || '?'} Node ${process.version}`);

// ---- settings (saved by the settings panel, applied live) ----
const DEFAULTS = { follow: true, plugName: 'Cockpit' };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch (_) { /* first run */ }
function saveSettings() { try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch (e) { log.warn('Could not save settings', e.message); } }

// ---- state ----
const contexts = new Map(); // key -> the picture it shows
let piContext = null;
let piAction = null;
let mode = 'unknown'; // 'work' | 'standby' | 'unknown'
try { const j = JSON.parse(fs.readFileSync(LAST_FILE, 'utf8')); if (j.ok && j.after === 1) mode = 'standby'; else if (j.ok && j.after === 0) mode = 'work'; } catch (_) { /* none */ }
let busy = false;
let error = null;
let lastAction = '';
let pending = null; // latest wanted target while busy: 0 work, 1 standby
let plug = { state: 'unknown' };
const updater = new Updater({ config: require('../updater/plugin.json'), current: VERSION, pluginDir: PLUGIN_DIR, scriptDir: __dirname, log: (m) => log.info('Update: ' + m) });
updater.on('change', () => sendPi());

const sd = new WebSocket(`ws://127.0.0.1:${port}`);
function send(obj) { if (sd.readyState === WebSocket.OPEN) sd.send(JSON.stringify(obj)); }
function setKey(context) {
  const url = keys.toDataUrl(keys.render(busy ? 'busy' : error ? 'error' : mode));
  if (contexts.get(context) === url) return;
  contexts.set(context, url);
  send({ event: 'setImage', context, payload: { image: url, target: 0 } });
}
function sendPi() {
  if (!piContext) return;
  send({ event: 'sendToPropertyInspector', action: piAction, context: piContext, payload: { type: 'state', update: updater.view(), mode, busy, error, lastAction, plug, settings } });
}
function renderAll() { for (const c of contexts.keys()) setKey(c); sendPi(); }

// ---- changing the mode ----
// target: null = flip whatever the base is in; 0 = Work; 1 = Standby. relaunch: start Pit House afterwards.
async function changeMode({ target, relaunch, why }) {
  if (busy) { if (target !== null) pending = { target, relaunch, why }; return; }
  busy = true; error = null; renderAll();
  log.info(`[mode] ${why}: closing Pit House, ${target === null ? 'toggling' : target === 1 ? 'setting Standby' : 'setting Work'}${relaunch ? ', then starting Pit House' : ', leaving it closed'}`);
  const r = await serial.run({ target, relaunch });
  log.info(`[mode] result: ${JSON.stringify(r)}`);
  try { fs.writeFileSync(LAST_FILE, JSON.stringify(r, null, 2)); } catch (_) { /* ignore */ }
  busy = false;
  if (r.ok) { mode = r.after === 1 ? 'standby' : 'work'; lastAction = `${why}: ${r.after === 1 ? 'Standby' : 'Work'}`; } else error = r.error;
  const next = pending;
  pending = null;
  // The plug changed while this ran. Nothing to do if it is like this already.
  if (next && !(r.ok && next.target === r.after && next.relaunch === relaunch)) return changeMode(next);
  renderAll();
}

// ---- cockpit plug ----
const watcher = new Watcher({
  pluginDir: PLUGIN_DIR,
  getName: () => settings.plugName,
  log,
  port: process.env.MOZA_TEST_PLUG_PORT ? Number(process.env.MOZA_TEST_PLUG_PORT) : undefined,
  intervalMs: process.env.MOZA_TEST_POLL_MS ? Number(process.env.MOZA_TEST_POLL_MS) : 3000,
  onStatus: (s) => { plug = s; sendPi(); },
  onChange: (cur) => {
    if (!settings.follow) return;
    if (cur === 'on') changeMode({ target: 0, relaunch: true, why: 'Cockpit on' });
    else changeMode({ target: 1, relaunch: false, why: 'Cockpit off' });
  },
});

// The plug is read only to follow it, or to show it in the open panel.
const watch = () => watcher.want(settings.follow || !!piContext);

sd.on('open', () => { send({ event: registerEvent, uuid: pluginUUID }); log.info('Registered with Stream Dock'); watch(); updater.start(); });
sd.on('close', () => { log.info('Stream Dock closed the connection; exiting'); process.exit(0); });
sd.on('error', (e) => log.error('Stream Dock connection error', e.message));
sd.on('message', (buf) => {
  let msg; try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
  try { handle(msg); } catch (e) { log.error('Event failed', msg.event, e); }
});

function handle(msg) {
  switch (msg.event) {
    case 'willAppear': contexts.set(msg.context, null); setKey(msg.context); break;
    case 'willDisappear': contexts.delete(msg.context); break;
    case 'keyDown': changeMode({ target: null, relaunch: true, why: 'Key press' }); break;
    case 'propertyInspectorDidAppear': piContext = msg.context; piAction = msg.action; watch(); sendPi(); break;
    case 'propertyInspectorDidDisappear': if (piContext === msg.context) piContext = null; watch(); break;
    case 'sendToPlugin': {
      const p = msg.payload || {};
      piContext = msg.context; piAction = msg.action;
      if (updater.onPanel(p.type)) break;
      if (p.cmd === 'settings') {
        const name = String(p.plugName || '').trim() || settings.plugName;
        // Only a change from now on counts, not what the plug did before.
        if (name !== settings.plugName || (p.follow && !settings.follow)) watcher.reset();
        settings = { follow: !!p.follow, plugName: name };
        saveSettings();
        log.info(`[settings] follow=${settings.follow} plug="${settings.plugName}"`);
      }
      watch();
      sendPi();
      break;
    }
    default: break;
  }
}

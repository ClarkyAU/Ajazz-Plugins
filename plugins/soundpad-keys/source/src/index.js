// Soundpad Keys: plays Soundpad's sounds from the Ajazz AKP153E.
'use strict';
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const { talk, parse, find } = require('./soundpad');
const { Moving } = require('./move');
const { Updater } = require('../updater/update');

const VERSION = require('../package.json').version;
const ROOT = path.join(__dirname, '..');
const LOG = path.join(ROOT, 'plugin.log');

// ---------------------------------------------------------------- log
let logSize = 0;
try { logSize = fs.statSync(LOG).size; } catch (_) { /* no log yet */ }
function log(level, text) {
  const line = `${new Date().toISOString()} [${level}] ${text}\n`;
  try {
    if (logSize > 512 * 1024) { fs.renameSync(LOG, LOG + '.old'); logSize = 0; }
    fs.appendFileSync(LOG, line);
    logSize += Buffer.byteLength(line);
  } catch (_) { /* no room, or no access */ }
}

// ---------------------------------------------------------------- state
const keys = new Map(); // context -> { context, does, settings }. The settings have the old plugin's names, so keys can move both ways.
const panels = new Map(); // context -> action, of the settings panels that are open
let list = { categories: [], sounds: [] }; // as it was when we last asked Soundpad
let problem = ''; // why there is no list
let moved = null; // see Moving.view
let ws;
const moving = new Moving(ROOT);
const updater = new Updater({ config: require('../updater/plugin.json'), current: VERSION, pluginDir: ROOT, scriptDir: __dirname, log: (m) => log('INFO', 'Update: ' + m) });

const send = (message) => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
const setState = (k, state) => send({ event: 'setState', context: k.context, payload: { state } });
const getList = async (ask) => { list = parse(await ask('GetCategories(true, false)')); };

// ---------------------------------------------------------------- keys
async function ok(answer) {
  const text = await answer;
  if (!text.startsWith('R-200')) throw new Error('Soundpad answered ' + text.slice(0, 60));
}

const DO = {
  async play(ask, k) {
    // Usually the sound is still where it was. Asking for that one place is much less work than the whole list.
    let sound = find(list.sounds, k.settings);
    if (sound) {
      const [now] = parse(await ask(`GetSoundlist(${sound.index}, ${sound.index})`)).sounds;
      if (!now || now.file !== sound.file || now.title !== sound.title) sound = null;
    }
    if (!sound) {
      await getList(ask);
      sound = find(list.sounds, k.settings);
    }
    if (!sound) throw new Error(k.settings.SoundSelect ? `"${k.settings.SoundSelect}" is not in Soundpad` : 'no sound was chosen for this key');
    await ok(ask(`DoPlaySound(${sound.index})`));
    if (k.settings.PTPModeCheck) setState(k, 1);
    if (k.settings.File !== sound.file || k.settings.SoundSelect !== sound.title) {
      k.settings = { ...k.settings, SoundSelect: sound.title, CategorySelect: sound.category, File: sound.file };
      send({ event: 'setSettings', context: k.context, payload: k.settings });
      title(k);
    }
  },
  async random(ask, k) {
    const name = k.settings.CategorySelect;
    if (!name) return ok(ask('DoPlayRandomSound(true, true)'));
    const category = parse(await ask('GetCategories(false, false)')).categories.find((c) => c.name === name);
    if (!category) throw new Error(`the category "${name}" is not in Soundpad`);
    return ok(ask(`DoPlayRandomSoundFromCategory(${category.index}, true, true)`));
  },
  pause: (ask) => ask('DoTogglePause()'),
  stop: (ask) => ask('DoStopSound()'),
  async record(ask, k) { await ok(ask('DoStartRecording()')); setState(k, 1); },
};
const LET_GO = { play: DO.stop, record: (ask) => ask('DoStopRecording()') };

function press(k, act) {
  talk((ask) => act(ask, k)).catch((e) => {
    log('WARN', `${k.does}: ${e.message}`);
    send({ event: 'showAlert', context: k.context });
  });
}
function letGo(k) {
  if (!LET_GO[k.does] || (k.does === 'play' && !k.settings.PTPModeCheck)) return;
  press(k, LET_GO[k.does]);
  setState(k, 0);
}

// The sound's name on the key. A title typed in the Ajazz software goes before it.
function title(k) {
  const text = k.does === 'play' && k.settings.ShowTitleCheck ? k.settings.SoundSelect || '' : '';
  if (text === (k.title || '')) return;
  k.title = text;
  send({ event: 'setTitle', context: k.context, payload: { title: text, target: 0 } });
}

// ---------------------------------------------------------------- settings panel
function showPanels() {
  for (const [context, action] of panels) {
    const k = keys.get(context), sound = k && find(list.sounds, k.settings);
    send({ event: 'sendToPropertyInspector', action, context, payload: { type: 'state', update: updater.view(), problem, ...list, sound: sound ? sound.index : 0, moved } });
  }
}
async function readList() {
  try { await talk(getList); problem = ''; } catch (e) { problem = e.message; }
  showPanels();
}
async function openPanel(context, action) {
  if (panels.has(context)) return;
  panels.set(context, action);
  readList();
  moved = await moving.view();
  showPanels();
}
async function move(back) {
  if (moved && moved.busy) return;
  moved = { ...moved, busy: true };
  showPanels();
  let failed;
  try {
    await moving.start(back);
    // This plugin is stopped within seconds. If not, move.exe has written why.
    await new Promise((r) => setTimeout(r, 30000));
  } catch (e) { failed = { ok: false, message: e.message }; }
  moved = await moving.view();
  if (failed) moved.last = failed;
  showPanels();
}
updater.on('change', showPanels);

// ---------------------------------------------------------------- Ajazz software
function onMessage(raw) {
  let m;
  try { m = JSON.parse(raw); } catch (_) { return; }
  const p = m.payload || {};
  // In a multi-action a key is pressed without appearing first.
  const k = keys.get(m.context) || { context: m.context, does: String(m.action).split('.').pop(), settings: p.settings || {} };
  switch (m.event) {
    case 'willAppear': {
      keys.set(m.context, k);
      k.settings = p.settings || {};
      title(k);
      if (p.state) setState(k, 0); // it went out of sight while it was held
      break;
    }
    case 'willDisappear': keys.delete(m.context); panels.delete(m.context); break;
    case 'didReceiveSettings': k.settings = p.settings || {}; title(k); break;
    case 'keyDown': press(k, DO[k.does]); break;
    case 'keyUp': letGo(k); break;
    case 'propertyInspectorDidAppear': openPanel(m.context, m.action); break;
    case 'propertyInspectorDidDisappear': panels.delete(m.context); break;
    case 'sendToPlugin':
      if (updater.onPanel(p.type)) break;
      if (p.type === 'hello') { openPanel(m.context, m.action); showPanels(); }
      else if (p.type === 'settings') { k.settings = p.settings || {}; title(k); showPanels(); }
      else if (p.type === 'reload') readList();
      else if (p.type === 'move') move(!!p.back);
      break;
  }
}

function main() {
  const arg = (name) => process.argv[process.argv.indexOf('-' + name) + 1];
  let host = '?';
  try { host = JSON.parse(arg('info')).application.version; } catch (_) { /* only for the log */ }
  log('INFO', `Starting Soundpad Keys ${VERSION}. Node ${process.version}, Ajazz software ${host}`);
  ws = new WebSocket('ws://127.0.0.1:' + arg('port'));
  ws.on('open', () => send({ event: arg('registerEvent'), uuid: arg('pluginUUID') }));
  ws.on('message', onMessage);
  ws.on('close', () => { log('INFO', 'The Ajazz software closed the connection'); process.exit(0); });
  ws.on('error', (e) => log('ERROR', 'WebSocket: ' + e.message));
  updater.start();
}

process.on('uncaughtException', (e) => log('ERROR', 'Uncaught: ' + (e && e.stack || e)));
main();

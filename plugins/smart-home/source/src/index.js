'use strict';
// Smart Home: Tuya-based Wi-Fi devices (Smart Life, Arlec Grid Connect and similar brands) on the keys of an Ajazz /
// Stream Dock deck, over the home network, with the Tuya cloud as a fallback. The account is set on the Setup key.
const WebSocket = require('ws');
const { log, dir } = require('./log');
const raster = require('./raster');
const { SHOWS, cleanSettings, realPosition, switchDp, layout, draw } = require('./deck');
const model = require('./tuya/model');
const { Hub } = require('./tuya/hub');
const { REGIONS } = require('./tuya/cloud');
const { Updater } = require('../updater/update');

const VERSION = require('../package.json').version;
const TUYA_SITE = 'https://iot.tuya.com/';
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const pluginUUID = arg('-pluginUUID');

// ------------------------------------------------------------------ state

const keys = new Map(); // context -> { action, device, at, settings, col, row, place, picture (SVG), image (PNG), pressedUntil }
const decks = new Map(); // what the software says about them
let panel = null; // the open settings panel: { context, action, told }
let globals = {}; // the account and the key layout, set on the Setup key

const hub = new Hub();
hub.on('change', changed);
hub.on('failed', (e) => { e.failedUntil = Date.now() + 1600; changed(); setTimeout(changed, 1650); });
const updater = new Updater({ config: require('../updater/plugin.json'), current: VERSION, pluginDir: dir, scriptDir: __dirname, log: (m) => log(`update: ${m}`) });
updater.on('change', tellPanel);

const hasCreds = () => !!(globals.accessId && globals.accessSecret);
const setupVisible = () => [...keys.values()].some((k) => k.action === 'setup');

function setGlobals(s) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const now = {
    accessId: text(s.accessId),
    accessSecret: text(s.accessSecret),
    region: s.region in REGIONS ? s.region : 'auto',
    keyLayout: ['akp153', 'standard'].includes(s.keyLayout) ? s.keyLayout : 'auto',
  };
  if (JSON.stringify(now) === JSON.stringify(globals)) return; // the panel and the software both tell
  globals = now;
  log(`account details: ${hasCreds() ? 'saved' : 'not set'}, data centre ${globals.region}`);
  hub.setCredentials(globals);
  changed();
}

// ------------------------------------------------------------------ drawing

let timer = null;
function changed() {
  if (!timer) timer = setTimeout(update, 30); // several changes at once are drawn once
}

function update() {
  timer = null;
  const wanted = new Map(); // devices on the deck; plugs and switches can have a power meter
  for (const { action, settings: { deviceId } } of keys.values()) {
    if (deviceId && action !== 'setup') wanted.set(deviceId, wanted.get(deviceId) || action === 'power' || action === 'switch');
  }
  hub.setWanted(wanted);
  tellPanel();

  for (const k of keys.values()) Object.assign(k, realPosition(k.at, decks.get(k.device), globals.keyLayout));
  const displays = layout(keys.values(), hub.devices);
  if (!keys.size || !raster.start(changed)) return;
  const ctx = { devices: hub.devices, account: hub.account, hasCreds: hasCreds(), setupVisible: setupVisible(), now: Date.now() };
  for (const display of displays) {
    draw(display, ctx).forEach((picture, i) => {
      const k = display.keys[i];
      if (k.picture === picture) return;
      k.picture = picture;
      const image = raster.toDataUrl(picture);
      if (k.image === image) return; // half of a graph that only changed in the other half
      k.image = image;
      const payload = { image, target: 0 };
      if (process.env.SMARTHOME_TEST_SVG) payload.svg = picture; // tests check the drawing
      send({ event: 'setImage', context: k.context, payload });
    });
  }
}

function drawAgain() {
  for (const k of keys.values()) k.picture = k.image = '';
  changed();
}

// ------------------------------------------------------------------ key presses

function onPress(k) {
  k.pressedUntil = Date.now() + 180;
  changed();
  setTimeout(changed, 190);

  if (k.action === 'setup') return hasCreds() ? hub.refresh() : send({ event: 'openUrl', payload: { url: TUYA_SITE } });
  const e = hub.devices.get(k.settings.deviceId), { show, i, n } = k.place || {};
  if (!e || (k.action === 'power' && k.settings.press !== 'toggle')) return;
  if (k.action !== 'brightness' || show === 'name') {
    const dp = switchDp(k, e);
    return hub.set(e, { [dp]: e.dps[dp] !== true });
  }
  const light = model.lightState(e.info, e.dps);
  if (!light) return;
  let target;
  if (show === 'slider') target = Math.round(((i + 1) / n) * 100);
  else if (light.on) target = [25, 50, 75, 100].find((step) => step > (light.pct || 0) + 3) || 25;
  else if (e.info.light.switchDp) return hub.set(e, { [e.info.light.switchDp]: true });
  const dps = model.brightnessDps(e.info, e.dps, target || light.pct || 50);
  if (Object.keys(dps).length) hub.set(e, dps);
}

/** Switch a device over for a moment, to see which one it is. */
async function flash(e) {
  const dp = (e.info.light && e.info.light.switchDp) || e.info.switches[0].dp, was = e.dps[dp] === true;
  await hub.set(e, { [dp]: !was });
  setTimeout(() => hub.set(e, { [dp]: was }), 1200);
}

// ------------------------------------------------------------------ settings panel

function tellPanel() {
  if (!panel) return;
  const { context, action } = panel, { state, message } = hub.account;
  const payload = { type: 'state', account: { state, message }, hasCreds: hasCreds(), setupVisible: setupVisible(), devices: hub.list(), update: updater.view() };
  const told = JSON.stringify(payload);
  if (told === panel.told) return;
  panel.told = told;
  send({ event: 'sendToPropertyInspector', action, context, payload });
}

function onPanel(p, context, action) {
  if (updater.onPanel(p.type)) return;
  const e = hub.devices.get(p.deviceId);
  if (p.type === 'hello') openPanel(context, action);
  else if (p.type === 'globals') setGlobals(p.settings);
  else if (p.type === 'refresh') hub.refresh();
  else if (p.type === 'openTuya') send({ event: 'openUrl', payload: { url: TUYA_SITE } });
  else if (p.type === 'identify' && e) flash(e);
}

function openPanel(context, action) {
  panel = { context, action };
  tellPanel();
}

// ------------------------------------------------------------------ messages from the Ajazz software

const socket = new WebSocket(`ws://127.0.0.1:${arg('-port')}`);
function send(msg) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function onMessage(raw) {
  const { event, action = '', context, device, deviceInfo, payload: p = {} } = JSON.parse(raw);
  const key = keys.get(context), kind = action.split('.').pop();
  switch (event) {
    case 'didReceiveGlobalSettings':
      return setGlobals(p.settings || {});
    case 'willAppear':
      if (kind in SHOWS) keys.set(context, { context, action: kind, device, at: p.coordinates, settings: cleanSettings(kind, p.settings || {}) });
      return changed();
    case 'willDisappear':
      keys.delete(context);
      return changed();
    case 'didReceiveSettings':
      if (key) key.settings = cleanSettings(key.action, p.settings || {});
      return changed();
    case 'keyDown':
      return key && onPress(key);
    case 'propertyInspectorDidAppear':
      return openPanel(context, action);
    case 'propertyInspectorDidDisappear':
      if (panel && panel.context === context) panel = null;
      return;
    case 'sendToPlugin':
      return onPanel(p, context, action);
    case 'deviceDidConnect':
      if (deviceInfo || p.deviceInfo) decks.set(device, { id: device, ...(deviceInfo || p.deviceInfo) });
      return drawAgain();
    case 'systemDidWakeUp':
      for (const { conn } of hub.devices.values()) if (conn) conn.restart('computer woke up');
      return drawAgain();
  }
}

// ------------------------------------------------------------------ go

process.on('uncaughtException', (e) => log(`error: ${e.stack || e}`));
try {
  for (const d of JSON.parse(arg('-info')).devices) decks.set(d.id, d);
} catch (_) {} // then the layout is worked out without it
log(`Starting Smart Home ${VERSION}. Node ${process.version}, decks: ${[...decks.values()].map((d) => d.name).join(', ')}`);
hub.load();
socket.on('open', () => {
  send({ event: arg('-registerEvent'), uuid: pluginUUID });
  send({ event: 'getGlobalSettings', context: pluginUUID });
});
socket.on('message', onMessage);
socket.on('error', (e) => log(`connection to the Ajazz software: ${e.message}`));
socket.on('close', () => {
  log('The Ajazz software closed the connection');
  process.exit(0);
});
updater.start();

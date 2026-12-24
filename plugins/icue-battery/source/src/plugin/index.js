'use strict';
// iCUE Battery: battery, microphone and connection of Corsair wireless devices on the Ajazz Stream Dock.
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const log = require('./log');
const { realPosition, groupKeys } = require('./layout');
const render = require('./render');
const { Updater } = require('../../updater/update');

const VERSION = require('../../package.json').version;
const HEADSET = 8;             // CorsairDeviceType
const CONNECTED = 6;           // CorsairSessionState
const WAIT = 3000;             // how long a value must be gone before that means something
const ID = 'com.clarkyau.icuebattery';
const A_SETUP = ID + '.setup';

function arg(name) { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; }
const pluginUUID = arg('-pluginUUID');
let ws = null;
function send(msg) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); }

// ---- state ----------------------------------------------------------------------------------
const keys = new Map();        // context -> key
const panels = new Map();      // context of an open settings panel -> what it was last told
let groups = new Map();
let globals = { device: 'auto', setupSeen: false, poll: 10 };
let globalsLoaded = false;     // known, or given up waiting: keys may be drawn
let globalsReceived = false;   // really received: only then may we save, or defaults would replace the user's choices
const icue = { heard: false, stopped: false, session: 0, version: '', since: Date.now() }; // since: when the connection was lost
let receiver = { ok: false, pid: '', note: 'starting' };
let receiverSaidCharging = false;
const live = new Map();        // the devices iCUE has now: id -> { id, model, kind, props, connected, icon, noBattery, iconGone }
const known = new Map();       // the last values of every device: id -> { id, model, kind, props }

const lastFile = path.join(log.dir, 'data', 'last.json');
let saved = '';
try {
  saved = fs.readFileSync(lastFile, 'utf8');
  JSON.parse(saved).devices.forEach((d) => known.set(d.id, d));
} catch (e) { /* first run */ }
function save() {
  const text = JSON.stringify({ devices: [...known.values()] });
  if (text === saved) return;
  saved = text;
  try { fs.mkdirSync(path.dirname(lastFile), { recursive: true }); fs.writeFileSync(lastFile, text); }
  catch (e) { log.warn('Could not save the last readings: ' + e.message); }
}

// Some things change because time passes: past() tells whether a moment has come, and if not has everything drawn again then.
let wake = Infinity, timer = null;
function past(time) {
  if (Date.now() >= time) return true;
  wake = Math.min(wake, time);
  return false;
}

// ---- devices --------------------------------------------------------------------------------
// iCUE's icon near the clock says "<model> Battery Status <High, Medium, Low or Charging>", and at once when the cable goes in
// or out (the receiver needs up to 40 s more). While that changes the text can hold both, the new one last.
function iconText(model, texts) {
  const text = texts.find((t) => t.toLowerCase().includes(model.toLowerCase()));
  return text && text.slice(text.toLowerCase().lastIndexOf('battery status') + 'battery status'.length).trim();
}

function onState(msg) {
  const now = Date.now(), was = new Map(live);
  if (msg.session !== icue.session) log.info('iCUE ' + (msg.icue || '') + ' session state ' + msg.session);
  if (icue.session === CONNECTED && msg.session !== CONNECTED) icue.since = now;
  Object.assign(icue, { heard: true, stopped: false, session: msg.session, version: msg.icue });

  if (msg.hid.note !== receiver.note) log.info('Receiver ' + msg.hid.pid + ': ' + msg.hid.note);
  if (msg.hid.charging !== receiver.charging && msg.hid.charging != null) log.info('Receiver: ' + (msg.hid.charging ? 'charging' : 'on battery') + ', ' + msg.hid.battery + ' percent');
  receiver = msg.hid;
  if (!receiver.ok) receiverSaidCharging = false;
  else if (receiver.charging != null) receiverSaidCharging = receiver.charging;

  live.clear();
  for (const { id, model, kind, props, connected } of msg.devices) {
    const old = was.get(id), hasBattery = props.battery != null, icon = iconText(model, msg.tray);
    if (!old) log.info('Found ' + model + ' (type ' + kind + '): ' + JSON.stringify(props));
    live.set(id, {
      id, model, kind, props, connected, icon,
      iconSeen: icon != null || !!(old && old.iconSeen),
      noBattery: hasBattery ? 0 : (old && old.noBattery) || now,
      // The icon goes away when the headset is switched off, but it is only there when switched on in iCUE.
      iconGone: icon != null || hasBattery || !(old && old.iconSeen) ? 0 : old.iconGone || now,
    });
    // A battery value that comes or goes is the first sign of the cable going in or out, or of the headset going on or off.
    if (kind === HEADSET && hasBattery !== !!(old && !old.noBattery)) helper.tell('now');
    if (Object.keys(props).length) known.set(id, { id, model, kind, props: { ...(known.get(id) || {}).props, ...props } }); // it has no battery value while charging
  }
  for (const [id, d] of was) if (!live.has(id)) log.info('Gone: ' + d.model);
  save();
  changed();
}

// What to show for a device, or null when nothing is known about it.
function look(id) {
  const d = live.get(id), last = known.get(id);
  // iCUE does not always say that a headset is connected again, so a battery value counts for more.
  const off = !d || (d.connected === false && d.noBattery) || (d.iconGone && past(d.iconGone + WAIT));
  if (off) return last ? { model: last.model, kind: last.kind, props: last.props, level: last.props.battery, present: false, charging: false } : null;
  const read = d.kind === HEADSET && receiver.ok ? receiver : null, { battery } = d.props, before = last && last.props.battery;
  let charging;
  if (d.icon != null) charging = /^charging/i.test(d.icon);
  else if (read) charging = read.charging != null ? read.charging : receiverSaidCharging && battery == null;
  // Only on a PC without a receiver may a missing battery value mean charging: it is also missing when the headset is off.
  else charging = receiver.note === 'receiver not found' && d.noBattery > 0 && before != null && past(d.noBattery + WAIT);
  const level = charging ? (read ? read.battery : before) : battery != null ? battery : read ? read.battery : undefined;
  return { model: d.model, kind: d.kind, props: d.props, level, present: true, charging };
}

function autoDevice() {
  const now = [...live.values()], before = [...known.values()];
  const has = (d) => d.props.battery != null, headset = (d) => d.kind === HEADSET;
  const d = now.filter(has).find(headset) || now.find(has) || now.find(headset) || before.filter(has).find(headset) || before.find(has);
  return d && d.id;
}
function deviceFor(key) {
  const own = key.settings.device;
  const id = own && own !== 'default' ? own : globals.device;
  return look(id === 'auto' ? autoDevice() : id);
}

// ---- status shown on the Setup key ------------------------------------------------------------
function setupStatus() {
  if (!icue.heard) return { status: icue.stopped ? 'helper' : 'connecting' };
  if (icue.session !== CONNECTED) return { status: past(icue.since + 6000) ? 'sdk' : 'connecting' };
  const d = look(autoDevice());
  return d && d.present ? { status: 'ok', model: d.model, kind: d.kind } : { status: 'nodevice' };
}
const STATUS_TEXT = {
  ok: 'Connected to iCUE',
  nodevice: 'Connected to iCUE, but no device found. Turn your headset on.',
  sdk: 'Cannot reach iCUE. Open iCUE and turn on Settings > Software and Games > Enable SDK.',
  connecting: 'Connecting to iCUE…',
  helper: 'The program that talks to iCUE is not running. Press the Setup key to try again.',
};

// ---- drawing --------------------------------------------------------------------------------
function hasSetupKey() { return [...keys.values()].some((k) => k.action === A_SETUP); }

function roleFor(key, dev) {
  const { shows } = key.settings;
  if (shows && shows !== 'auto') return shows;
  const roles = dev && dev.props.mic != null ? ['battery', 'mic', 'connection'] : ['battery', 'connection'];
  return roles[groups.get(key.context).index] || 'blank';
}

function lowLevel(key) {
  const { low } = key.settings;
  return low === 'off' ? 0 : parseInt(low, 10) || 20;
}

function svgFor(key) {
  if (key.action === A_SETUP) return render.setupKey(setupStatus());
  if (!globalsLoaded) return null; // wait for the saved settings so we never flash a wrong message
  if (!globals.setupSeen && !hasSetupKey()) return render.noticeKey(['Add the', 'Setup key']);
  if (icue.session !== CONNECTED) return render.noticeKey(['Finish the', 'Setup key']);
  const dev = deviceFor(key) || { model: '', kind: HEADSET, props: {}, present: false };
  const role = roleFor(key, dev), low = lowLevel(key), frame = Math.floor(Date.now() / 500);
  if (role === 'battery' && dev.present && (dev.charging || dev.level <= low)) past((frame + 1) * 500); // it moves
  return render.roleKey(role, { ...dev, frame, low, blink: frame % 4 > 1 });
}

function changed() {
  wake = Infinity;
  for (const key of keys.values()) {
    const svg = svgFor(key);
    if (!svg || svg === key.svg) continue;
    key.svg = svg;
    send({ event: 'setImage', context: key.context, payload: { image: render.toDataUrl(svg), target: 0, state: 0 } });
  }
  for (const context of panels.keys()) tellPanel(keys.get(context));
  clearTimeout(timer);
  if (wake < Infinity) timer = setTimeout(changed, wake - Date.now());
}

function keysChanged() {
  groups = groupKeys([...keys.values()].filter((k) => k.action !== A_SETUP).map((k) => ({ ...k, join: k.settings.join })));
  helper.set('seen', keys.size || panels.size ? 1 : 0);
  changed();
}

// ---- settings panel -------------------------------------------------------------------------
function tellPanel(key) {
  if (!key) return;
  const dev = deviceFor(key), { status } = setupStatus();
  const payload = {
    type: 'state', global: globals, status, statusText: STATUS_TEXT[status], icue: icue.version, receiver,
    role: key.action === A_SETUP ? null : roleFor(key, dev), groupSize: (groups.get(key.context) || { size: 1 }).size,
    current: dev && { name: dev.model, charging: dev.charging, battery: dev.level },
    devices: [...new Map([...known, ...live]).values()].map((d) => ({ id: d.id, name: d.model, kind: d.kind, battery: d.props.battery, present: live.has(d.id) })),
    update: updater.view(),
  };
  const text = JSON.stringify(payload);
  if (text === panels.get(key.context)) return;
  panels.set(key.context, text);
  send({ event: 'sendToPropertyInspector', action: key.action, context: key.context, payload });
}
const updater = new Updater({ config: require('../../updater/plugin.json'), current: VERSION, pluginDir: log.dir, scriptDir: __dirname, log: (m) => log.info('Update: ' + m) });
updater.on('change', changed);

const helper = require('./helper')(onState, () => {
  Object.assign(icue, { heard: false, stopped: true, session: 0 });
  live.clear();
  changed();
});
function searchAgain() { icue.since = Date.now(); helper.rescan(); changed(); }

// ---- messages from the Ajazz software ---------------------------------------------------------
function setGlobals(g) {
  globals = { device: g.device || 'auto', setupSeen: !!g.setupSeen, poll: [5, 10, 30, 60].includes(g.poll) ? g.poll : 10 };
  helper.set('poll', globals.poll);
}

// Remembers that the Setup key has been added, once the saved settings are here.
function noteSetupKey() {
  if (!globalsReceived || globals.setupSeen || !hasSetupKey()) return;
  globals.setupSeen = true;
  send({ event: 'setGlobalSettings', context: pluginUUID, payload: globals });
}

function onMessage(raw) {
  const { event, action, context, device, payload: p = {} } = JSON.parse(raw), key = keys.get(context);
  switch (event) {
    case 'willAppear':
      keys.set(context, { context, action, device, ...realPosition(p.coordinates), settings: p.settings || {}, svg: null });
      noteSetupKey();
      return keysChanged();
    case 'willDisappear':
      keys.delete(context);
      panels.delete(context);
      return keysChanged();
    case 'didReceiveSettings':
      if (key) { key.settings = p.settings || {}; keysChanged(); }
      return;
    case 'didReceiveGlobalSettings':
      setGlobals(p.settings || {});
      globalsLoaded = globalsReceived = true;
      noteSetupKey();
      return changed();
    case 'keyDown':
      if (action === A_SETUP) searchAgain();
      return;
    case 'propertyInspectorDidDisappear':
      return void panels.delete(context);
    case 'sendToPlugin':
      if (!key || updater.onPanel(p.type)) return;
      if (p.type === 'hello') { panels.set(context, ''); changed(); }
      else if (p.type === 'settings') { key.settings = p.settings || {}; keysChanged(); }
      else if (p.type === 'global') { setGlobals({ ...p.settings, setupSeen: true }); changed(); }
      else if (p.type === 'rescan') searchAgain();
  }
}

// ---- go -------------------------------------------------------------------------------------
process.on('uncaughtException', (e) => log.error('Uncaught: ' + e.stack));
let host = '?';
try { host = JSON.parse(arg('-info')).application.version; } catch (e) { /* only for the log */ }
log.info('Starting iCUE Battery ' + VERSION + '. Node ' + process.version + ', Ajazz software ' + host);
ws = new WebSocket('ws://127.0.0.1:' + arg('-port'));
ws.on('open', () => {
  send({ event: arg('-registerEvent'), uuid: pluginUUID });
  send({ event: 'getGlobalSettings', context: pluginUUID });
  setTimeout(() => { if (!globalsLoaded) { globalsLoaded = true; log.warn('The saved settings did not arrive, using defaults'); changed(); } }, 2500);
});
ws.on('message', onMessage);
ws.on('close', () => { log.info('The Ajazz software closed the connection'); process.exit(0); });
ws.on('error', (e) => log.error('WebSocket: ' + e.message));
helper.start();
updater.start();

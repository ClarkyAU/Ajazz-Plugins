'use strict';
// Bambu Monitor: Bambu Lab printers on the keys of an Ajazz / Stream Dock deck, through your Bambu account. You sign in on
// the Setup key. Neighbouring keys of the same kind and printer join into one display.
const WebSocket = require('ws');
const cloud = require('./cloud');
const pages = require('./pages');
const schema = require('./schema');
const { log, dir } = require('./log');
const { Session } = require('./session');
const { realPosition, buildGroups } = require('./layout');
const { drawGroup, isActive } = require('./render');
const { alertState, sampleHistory, HISTORY_STEP_MS, SPEEDS } = require('./printer-state');
const { C } = require('./svg');
const { Updater } = require('../updater/update');

const PREFIX = 'com.clarkyau.bambumonitor.';
const VERSION = require('../package.json').version;
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const pluginUUID = arg('-pluginUUID');

// ------------------------------------------------------------------ state

// context -> { context, id, kind, old, device, col, row, alone, settings (as saved), o (with defaults), role: what it shows, picture,
//   flash: { kind, text, until }, armedUntil, pending: { verb, from, until }, atTarget }
const keys = new Map();
let account = {}; // saved by the software: { region, account, token, refreshToken, username }
let loaded = false;
let login = null; // waiting for a code: { region, account, tfaKey, byCode }
let message = ''; // for the settings panel
let panel = null; // the open settings panel: { context, action, told }

const session = new Session();
session.on('change', changed);
session.on('tokens', save);
session.on('expired', () => {
  save({ token: undefined, refreshToken: undefined, username: undefined });
  say('Your Bambu sign-in expired. Please sign in again.');
});
const updater = new Updater({ config: require('../updater/plugin.json'), current: VERSION, pluginDir: dir, scriptDir: __dirname, log: (m) => log(`Update: ${m}`) });
updater.on('change', tellPanel);

function save(patch) {
  account = JSON.parse(JSON.stringify({ ...account, ...patch })); // drops what is undefined
  send({ event: 'setGlobalSettings', context: pluginUUID, payload: account });
}
const start = () => session.start({ region: account.region, token: account.token, refreshToken: account.refreshToken, username: account.username });
const hasSetupKey = () => [...keys.values()].some((k) => k.kind === 'setup');

/** The printer of a key. A chosen one is never swapped for another: Stop must not reach a printer you didn't pick. */
function serialFor({ kind, settings: { printer } }) {
  const { devices } = session;
  if (kind === 'setup') return '';
  if (printer) return !devices.length || devices.some((d) => d.id === printer) ? printer : '';
  return devices.length ? devices[0].id : '';
}
function use(k, settings) {
  k.settings = settings;
  k.o = schema.resolve(k.kind, settings);
}

// ------------------------------------------------------------------ words for the keys

function problem() {
  const m = session.message;
  if (/sign in again|expired|rejected/i.test(m)) return 'Sign in again';
  if (/reach/i.test(m)) return 'No connection';
  return /cloudflare/i.test(m) ? 'Blocked by Bambu' : m.slice(0, 40);
}

/** What the Setup key and its settings panel show. */
function setupStatus() {
  const { status, devices } = session, n = devices.length, online = devices.filter((d) => d.online).length, name = account.account || '';
  if (login) return { level: 'busy', word: 'Enter code', name: login.account, detail: 'In key settings' };
  if (!account.token) return { level: 'off', word: 'Sign in', name: 'Not signed in', detail: 'In key settings' };
  if (status === 'error') return { level: 'bad', word: 'Error', name: problem(), detail: 'Press to retry' };
  if (status !== 'connected') return { level: 'busy', word: 'Connecting', name, detail: '' };
  if (!n) return { level: 'warn', word: 'No printers', name, detail: 'In this account' };
  if (n > 1) return { level: 'ok', word: 'Connected', name: `${n} printers`, detail: `${online} online` };
  return { level: 'ok', word: 'Connected', name: devices[0].name, detail: devices[0].model || (online ? 'Online' : 'Offline') };
}

/** What all other keys show instead of a printer: [icon, colour, text, second line] */
function notice() {
  if (!account.token) return ['sliders', C.amber, hasSetupKey() ? 'Finish the Setup key' : 'Add the Setup key'];
  if (session.status === 'error') return ['warn', C.red, problem(), 'See Setup key'];
  if (session.devices.length) return null;
  return session.status === 'connected' ? ['printer', C.muted, 'No printers', 'In this account'] : CONNECTING;
}
const CONNECTING = ['refresh', C.blue, 'Connecting…'], NOT_FOUND = ['printer', C.amber, 'Printer not found', 'See settings'];

// ------------------------------------------------------------------ alerts

const alerts = new Map(); // serial -> { parts: what is wrong, since: the newest of it, silenced: parts }

/** Whether a Print key flashes. Pressing it silences what is wrong now; anything new flashes again. */
function isAlerting(k, st, now) {
  if (k.kind !== 'print') return false;
  const { flashOnAlert, alertLevel, flashFor } = k.o;
  if (!flashOnAlert) return false;
  const known = alerts.get(st.serial) || { parts: [], silenced: [] }, all = alertState(st, 'any'), parts = all ? all.parts : [];
  const a = { parts, since: parts.some((p) => !known.parts.includes(p)) ? now : known.since, silenced: known.silenced.filter((p) => parts.includes(p)) };
  alerts.set(st.serial, a);
  const mine = alertState(st, alertLevel), minutes = Number(flashFor);
  return !!mine && mine.parts.some((p) => !a.silenced.includes(p)) && !(minutes && now - a.since > minutes * 60000);
}

// ------------------------------------------------------------------ drawing

let timer = null, blink = null, blinkOn = false;
function changed() {
  if (!timer) timer = setTimeout(update, 30); // several changes at once are drawn once
}

function update() {
  timer = null;
  const now = Date.now(), stop = notice(), setup = setupStatus();
  const list = [...keys.values()].map((k) => ({ k, device: k.device, col: k.col, row: k.row, serial: serialFor(k) }));
  for (const cell of list) if (cell.k.kind !== 'setup' && !cell.k.alone && cell.k.o.join) cell.join = `${cell.k.kind}|${cell.serial}`;
  session.setWanted(new Set(list.map((cell) => cell.serial).filter(Boolean)));

  let alerting = false;
  for (const group of buildGroups(list)) {
    const { k: { kind }, serial } = group.keys[0], st = serial && session.printer(serial);
    let instead = kind === 'setup' ? null : stop || (st ? null : NOT_FOUND);
    if (st && !instead && session.status !== 'connected' && now - st.heardAt > 120000) instead = CONNECTING;
    for (const cell of group.keys) {
      const { k } = cell, alert = !!st && !stop && isAlerting(k, st, now);
      if (alert) alerting = true;
      if (k.pending && (now > k.pending.until || (st && st.gcodeState !== k.pending.from))) k.pending = null;
      if (k.flash && now > k.flash.until) k.flash = null;
      Object.assign(cell, { o: k.o, flash: k.flash, armed: now < k.armedUntil, pending: k.pending, alert: alert && blinkOn });
    }
    drawGroup(kind, group, { st, now, notice: instead, setup }).forEach((picture, i) => {
      const { k, role } = group.keys[i];
      k.role = role;
      if (k.picture === picture) return;
      k.picture = picture;
      send({ event: 'setImage', context: k.context, payload: { image: `data:image/svg+xml;charset=utf8,${picture}`, target: 0 } });
    });
    if (kind === 'temp' && st) for (const { k } of group.keys) checkTarget(k, st);
  }
  if (alerting && !blink) blink = setTimeout(() => { blink = null; blinkOn = !blinkOn; changed(); }, 700);
  tellPanel();
}

/** "Flash when target reached" */
function checkTarget(k, st) {
  const { cur, target } = st[k.role] || {}, at = target > 0 && cur !== null ? Math.abs(cur - target) <= 2 : null;
  if (at && k.atTarget === false && k.o.flashAtTarget) {
    showOk(k);
    flash(k, 'ok', 'At temperature', 5000);
  }
  k.atTarget = at;
}

/** A few words over the key for a moment. kind: ok, warn or err */
function flash(k, kind, text, ms = 2500) {
  k.flash = { kind, text, until: Date.now() + ms };
  changed();
  setTimeout(changed, ms + 20);
}
const showOk = ({ context }) => send({ event: 'showOk', context });
const showAlert = ({ context }) => send({ event: 'showAlert', context });
const openUrl = (url) => send({ event: 'openUrl', payload: { url } });

// The temperature graph needs a value every 15 seconds; clocks move on as well.
setInterval(() => {
  for (const st of session.printers.values()) sampleHistory(st);
  if (keys.size) changed();
}, HISTORY_STEP_MS);

// ------------------------------------------------------------------ key presses

function onPress(k) {
  if (k.kind === 'setup') return pressSetup(k);
  const serial = account.token && serialFor(k);
  if (!serial) return showAlert(k);
  const st = session.printer(serial), now = Date.now();
  if ([...keys.values()].some((other) => serialFor(other) === serial && isAlerting(other, st, now))) {
    const a = alerts.get(serial);
    a.silenced = a.parts;
    showOk(k);
    return changed();
  }
  const { o } = k;
  if (k.kind === 'controls') return PRESS[k.role] ? PRESS[k.role](k, st, o) : showAlert(k);
  switch (o.press) {
    case 'none': return;
    case 'page': return goToPage(k);
    case 'studio': return openUrl('bambustudio://open');
    case 'url': return /^https?:\/\//i.test(o.pressUrl) ? openUrl(o.pressUrl) : flash(k, 'warn', 'No web page set');
    default: if (session.askSometimes(serial)) showOk(k);
  }
}

function pressSetup(k) {
  if (!account.token) return openUrl('https://bambulab.com/en/sign-in');
  if (session.status === 'error' || session.status === 'signedOut') start();
  else {
    session.listDevices().catch((e) => log(`Refresh failed: ${e.message}`));
    for (const serial of session.feeds.keys()) session.ask(serial);
  }
  showOk(k);
}

const PRESS = {
  pause(k, st) {
    const resume = st.gcodeState === 'PAUSE';
    if (!resume && st.gcodeState !== 'RUNNING' && st.gcodeState !== 'PREPARE') return showAlert(k);
    k.pending = { verb: resume ? 'Resuming' : 'Pausing', from: st.gcodeState, until: Date.now() + 20000 };
    changed();
    setTimeout(changed, 20050);
    return command(k, st, 'print', { command: resume ? 'resume' : 'pause' });
  },
  stop(k, st) {
    if (!isActive(st)) return showAlert(k);
    if (Date.now() < k.armedUntil) {
      k.armedUntil = 0;
      return command(k, st, 'print', { command: 'stop' }, 'Stopping');
    }
    k.armedUntil = Date.now() + 3000;
    changed();
    setTimeout(changed, 3020);
  },
  light(k, st, { lightNode }) {
    const ms = lightNode === 'heatbed_light' ? 0 : 500;
    return command(k, st, 'system', { command: 'ledctrl', led_node: lightNode, led_mode: st.lights[lightNode] ? 'off' : 'on', led_on_time: ms, led_off_time: ms, loop_times: 0, interval_time: 0 });
  },
  speed(k, st, { speedPress, speedLevel }) {
    if (!isActive(st)) {
      showAlert(k);
      return flash(k, 'warn', 'Only while printing');
    }
    const level = st.speedLevel || 2, next = speedPress === 'set' ? Number(speedLevel) : speedPress === 'down' ? (level + 2) % 4 + 1 : level % 4 + 1;
    return command(k, st, 'print', { command: 'print_speed', param: String(next) }, SPEEDS[next]);
  },
};

async function command(k, { serial }, section, body, text) {
  if (text && session.connected) flash(k, 'ok', text, 8000);
  const { ok, reason, code } = await session.command(serial, section, body);
  log(`Command ${body.command}: ${ok ? 'done' : ok === false ? `${reason} ${code || ''}` : 'no answer'}`);
  if (ok) {
    k.flash = null;
    showOk(k);
    changed();
    session.ask(serial);
  } else if (ok === false) {
    k.pending = null;
    showAlert(k);
    flash(k, 'err', code === 0x05024007 || /auth|verify|sign|permission|denied/i.test(reason) ? 'Blocked by printer' : reason, 4000);
  } else {
    if (!k.pending) flash(k, 'warn', 'Sent', 1500);
    setTimeout(() => session.ask(serial), 2500);
  }
}

// "Go to a page": the software opens the folder that a key's saved ProfileUUID names.
function goToPage(k) {
  const wrong = pages.copy(k.o.pageTarget, k.device);
  if (wrong) return flash(k, 'warn', wrong);
  setTimeout(() => send({ event: 'onSwitchToFolderProfile', action: `${PREFIX}pagejump`, context: k.context, device: k.device, payload: { settings: {} } }), savePage(k) ? 150 : 0);
}
function savePage(k) {
  const { press, pageTarget, ProfileUUID, ...rest } = k.settings, wanted = press === 'page' && pageTarget ? `pages/${pageTarget}` : undefined;
  if (ProfileUUID === wanted) return false;
  saveSettings(k, { ...rest, press, pageTarget, ProfileUUID: wanted });
  return true;
}
function saveSettings(k, settings) {
  use(k, settings);
  send({ event: 'setSettings', context: k.context, payload: settings });
}

// ------------------------------------------------------------------ settings panel

function tellPanel() {
  const k = panel && keys.get(panel.context);
  if (!k) return;
  const { press } = k.settings;
  if (press === 'page' && !panel.pages) panel.pages = pages.list(k.device).map(({ id, label }) => ({ id, label }));
  const payload = {
    type: 'state',
    kind: k.kind,
    role: k.role,
    settings: k.settings,
    auth: login ? (login.tfaKey ? 'needTfa' : 'needCode') : account.token ? 'signedIn' : 'signedOut',
    hasSetupKey: hasSetupKey(),
    account: login ? login.account : account.account || '',
    region: account.region || 'global',
    connected: session.status === 'connected',
    message: message || (session.status === 'error' ? session.message : ''),
    setup: setupStatus(),
    devices: session.devices,
    pages: panel.pages,
    update: updater.view(),
  };
  const told = JSON.stringify(payload);
  if (told === panel.told) return;
  panel.told = told;
  send({ event: 'sendToPropertyInspector', context: panel.context, action: panel.action, payload });
}

function openPanel(context, action) {
  panel = { context, action };
  tellPanel();
}

function say(text) {
  message = text;
  tellPanel();
}

const CODE_HELP = 'If your account uses Google or Apple sign-in and this keeps failing, add a password in the Bambu Handy app (Profile → Account Security → Change Password; Google sign-in keeps working), then use "Sign in with password".';
const regionOf = (p) => (p.region === 'china' ? 'china' : 'global');

async function signedIn({ token, refreshToken }, region, name) {
  login = null;
  save({ region, account: name, token, refreshToken, username: undefined });
  say('');
  log('Signed in to Bambu cloud');
  await start();
}

// What the settings panel can ask for
const PANEL = {
  settings({ settings }, k) {
    if (!k) return;
    use(k, settings);
    savePage(k);
  },
  async login(p) {
    const region = regionOf(p), name = p.account.trim();
    if (!name || !p.password) return say('Enter your Bambu account email and password.');
    say('Signing in…');
    const result = await cloud.login(region, name, p.password);
    if (result.token) return signedIn(result, region, name);
    login = { region, account: name, tfaKey: result.tfaKey };
    say(result.tfaKey ? 'Enter the code from your authenticator app.' : `Bambu sent a verification code to ${name}.`);
  },
  async emailCode(p) {
    const region = regionOf(p), name = p.account.trim();
    if (!name) return say('Enter the email address on your Bambu account.');
    say('Sending code…');
    await cloud.requestCode(region, name).catch((e) => { throw new Error(`${e.message}. ${CODE_HELP}`); });
    login = { region, account: name, byCode: true };
    say(`Code sent to ${name}. Check your inbox (and spam folder).`);
  },
  async code({ code }) {
    if (!login) return;
    const { region, account: name, tfaKey, byCode } = login;
    say('Checking code…');
    try {
      await signedIn(await (tfaKey ? cloud.loginWithTfa(region, tfaKey, code.trim()) : cloud.loginWithCode(region, name, code.trim())), region, name);
    } catch (e) {
      if (!byCode || e.code === 'code' || e.code === 'network') throw e;
      login = null;
      throw new Error(`${e.message}. ${CODE_HELP}`);
    }
  },
  async resendCode() {
    if (!login) return;
    await cloud.requestCode(login.region, login.account);
    say('A new code has been sent.');
  },
  cancelLogin() {
    login = null;
    say('');
  },
  async token(p) {
    const token = p.token.trim().replace(/^Bearer\s+/i, '');
    if (!token) return say('Paste a token first.');
    await signedIn({ token }, regionOf(p), p.account.trim() || account.account);
  },
  logout() {
    login = null;
    say('');
    session.stop();
    save({ token: undefined, refreshToken: undefined, username: undefined });
    log('Signed out');
  },
  refreshDevices: () => (session.status === 'error' ? start() : session.listDevices()),
  openSite: (p) => openUrl(regionOf(p) === 'china' ? 'https://bambulab.cn/zh/sign-in' : 'https://bambulab.com/en/sign-in'),
};

async function onPanel(p, context, action) {
  if (updater.onPanel(p.type)) return;
  if (p.type === 'hello') return openPanel(context, action);
  try {
    if (PANEL[p.type]) await PANEL[p.type](p, keys.get(context));
  } catch (e) {
    log(`Settings, ${p.type}: ${e.message}`);
    say(e.message);
  }
  if (panel) panel.told = ''; // so that the panel always gets an answer
  changed();
}

// ------------------------------------------------------------------ messages from the Ajazz software

const socket = new WebSocket(`ws://127.0.0.1:${arg('-port')}`);
function send(msg) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function addKey(context, action, device, { coordinates, settings: saved = {}, isInMultiAction }) {
  const id = action.split('.').pop(), { kind, settings, old } = schema.normalise(id, saved);
  if (!kind) return;
  const k = { context, id, kind, old, device, alone: !!isInMultiAction, saved, role: '', picture: '', flash: null, armedUntil: 0, pending: null, atTarget: null, ...realPosition(coordinates) };
  use(k, settings);
  keys.set(context, k);
  send({ event: 'setTitle', context, payload: { title: '', target: 0 } });
  if (loaded) translate(k);
}
/** Save the settings of a key from version 1 in the new form; units and clock were for all keys then. */
function translate(k) {
  if (!k.old) return;
  const settings = { ...k.settings };
  if (k.kind === 'temp' && !settings.unit && account.units) settings.unit = account.units;
  if (k.kind === 'print' && !settings.clock && account.clock) settings.clock = account.clock;
  if (JSON.stringify(settings) !== JSON.stringify(k.saved)) saveSettings(k, settings);
}

function onGlobals({ settings = {} }) {
  if (loaded && settings.token === account.token) return;
  account = settings;
  loaded = true;
  for (const k of keys.values()) translate(k);
  start();
}

function onMessage(raw) {
  const { event, action = '', context, device = '', payload: p = {} } = JSON.parse(raw), k = keys.get(context);
  switch (event) {
    case 'didReceiveGlobalSettings':
      onGlobals(p);
      break;
    case 'willAppear':
      addKey(context, action, device, p);
      break;
    case 'willDisappear':
      keys.delete(context);
      break;
    case 'didReceiveSettings':
      if (!k) return;
      use(k, schema.normalise(k.id, p.settings || {}).settings);
      savePage(k);
      break;
    case 'keyUp':
      return k && onPress(k);
    case 'propertyInspectorDidAppear':
      return openPanel(context, action);
    case 'propertyInspectorDidDisappear':
      if (panel && panel.context === context) panel = null;
      return;
    case 'sendToPlugin':
      return onPanel(p, context, action);
    case 'systemDidWakeUp':
      if (account.token) start();
      // falls through
    case 'deviceDidConnect':
      for (const key of keys.values()) key.picture = '';
      break;
    default:
      return;
  }
  changed();
}

// ------------------------------------------------------------------ go

process.on('uncaughtException', (e) => log(`error: ${e.stack || e}`)); // also for rejected promises
log(`Starting Bambu Monitor ${VERSION}. Node ${process.version}`);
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

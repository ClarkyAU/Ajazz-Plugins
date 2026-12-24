'use strict';
// What every key shows. Neighbouring keys of the same device on one row join into one display: Automatic picks what each
// one shows from its place, and neighbours that show the name, the slider or the graph share it.
const render = require('./render');
const model = require('./tuya/model');

const SHOWS = {
  setup: ['status', 'devices'],
  switch: ['button', 'icon', 'name', 'state', 'watts'],
  light: ['button', 'icon', 'name', 'state', 'level'],
  brightness: ['slider', 'level', 'name'],
  power: ['watts', 'graph', 'name', 'state'],
};
const ICONS = ['power', 'plug', 'switch', 'bulb', 'fan'];

function parseColor(v) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v);
  return m && m.slice(1).map((x) => parseInt(x, 16));
}

function cleanSettings(action, s) {
  const text = (v) => (typeof v === 'string' ? v : '');
  return {
    deviceId: text(s.deviceId),
    dp: text(s.dp),
    show: SHOWS[action].includes(s.show) ? s.show : 'auto',
    join: s.join !== false,
    label: text(s.label).slice(0, 60),
    icon: ICONS.includes(s.icon) ? s.icon : 'auto',
    color: parseColor(s.color),
    style: s.style === 'flat' ? 'flat' : 'glow',
    press: s.press === 'toggle' ? 'toggle' : 'none',
  };
}

// The AKP153 family reports the main keys in hardware order; the side screen (column 5) is reported normally.
// deck: what the software said about it. keyLayout: the choice on the Setup key.
function realPosition({ column = 0, row = 0 } = {}, deck, keyLayout) {
  const { name = '', type = '', model: kind = '', size = {} } = deck || {};
  const hardwareOrder = keyLayout === 'akp153' || (keyLayout !== 'standard'
    && (!deck || /153|293|HSV/i.test(`${name} ${type} ${kind} ${deck.id}`) || ((size.columns === 5 || size.columns === 6) && size.rows === 3)));
  if (!hardwareOrder || column > 4 || row > 2) return { col: column, row };
  const index = row * 5 + column;
  return { col: 4 - Math.floor(index / 3), row: index % 3 };
}

/** The data point a key switches. */
function switchDp({ action, settings }, { info }) {
  if (info.switches.some((s) => s.dp === settings.dp)) return settings.dp;
  if ((action === 'light' || action === 'brightness') && info.light && info.light.switchDp) return info.light.switchDp;
  return info.switches[0].dp;
}

/** What key i of n shows when set to Automatic. */
function autoShow(action, i, n, info) {
  const last = n >= 3 && i === n - 1;
  switch (action) {
    case 'setup': return i ? 'devices' : 'status';
    case 'brightness': return i ? 'slider' : 'level';
    case 'power': return i ? 'graph' : 'watts';
    case 'light': return !i ? 'button' : last && info && model.dimmable(info) ? 'level' : 'name';
    default: return !i ? 'button' : last && info && info.power ? 'watts' : 'name';
  }
}

/** Something the device can't show becomes something it can. */
function possible(action, show, info) {
  if ((show === 'watts' || show === 'graph') && !(info && info.power)) return action === 'power' ? 'none' : 'state';
  if ((show === 'level' || show === 'slider') && !(info && model.dimmable(info))) return action === 'light' ? 'state' : 'none';
  return show;
}

/**
 * The displays on the deck: [{ show, e, keys }], with the keys that share one, from left to right.
 * Every key gets `place`: { show, i, n, named }. named: another key of its group already shows the name.
 */
function layout(keys, devices) {
  const rows = new Map();
  for (const k of keys) {
    const e = devices.get(k.settings.deviceId);
    const what = k.action === 'setup' ? '' : `${k.settings.deviceId}|${e && k.action !== 'brightness' ? switchDp(k, e) : ''}`;
    const id = `${k.device}|${k.row}|${k.col >= 5}|${k.action}|${what}`;
    if (!rows.has(id)) rows.set(id, []);
    rows.get(id).push(k);
  }
  const displays = [];
  for (const row of rows.values()) {
    row.sort((a, b) => a.col - b.col);
    const joins = (a, b) => b.col === a.col + 1 && a.settings.join && b.settings.join && (b.action === 'setup' || b.settings.deviceId);
    for (let start = 0, end; start < row.length; start = end) {
      for (end = start + 1; end < row.length && joins(row[end - 1], row[end]); ) end++;
      const group = row.slice(start, end), { action, settings: { deviceId } } = group[0], e = action === 'setup' ? undefined : devices.get(deviceId);
      const shown = [];
      let display = {};
      group.forEach((k, i) => {
        let show = k.settings.show === 'auto' ? autoShow(action, i, group.length, e && e.info) : k.settings.show;
        if (action !== 'setup') show = possible(action, show, e && e.info);
        if (show !== display.show || !['name', 'slider', 'graph'].includes(show)) shown.push((display = { show, e, keys: [] }));
        k.place = { show, i: display.keys.push(k) - 1 };
      });
      const named = group.some((k) => k.place.show === 'name');
      for (const d of shown) for (const k of d.keys) Object.assign(k.place, { n: d.keys.length, named });
      displays.push(...shown);
    }
  }
  return displays;
}

// ------------------------------------------------------------------ drawing

function iconFor({ action, settings }, { info }) {
  if (settings.icon !== 'auto') return settings.icon;
  return action === 'light' || info.kind === 'light' ? 'bulb' : info.kind; // plug, fan or switch
}

/** The state of a device as key k shows it. */
function look(k, e, now) {
  const { action, settings } = k, icon = iconFor(k, e);
  const light = model.lightState(e.info, e.dps), asLight = light && (action === 'light' || action === 'brightness');
  return {
    icon,
    name: settings.label || e.info.name,
    status: e.link,
    style: settings.style,
    color: settings.color || (asLight || (light && icon === 'bulb') ? light.rgb : render.AMBER),
    on: asLight ? light.on : e.dps[switchDp(k, e)] === true,
    pct: light && light.pct,
    ring: e.failedUntil > now ? 'failed' : k.pressedUntil > now && 'pressed',
  };
}

function missing(k, { devices, account, hasCreds, setupVisible }) {
  if (devices.size) return k.settings.deviceId ? ['Device gone', 'Pick another'] : ['Pick a device', 'in key settings'];
  if (!hasCreds) return [setupVisible ? 'Finish the' : 'Add the', 'Setup key'];
  if (account.state === 'working') return ['Connecting', 'to Tuya'];
  return account.state === 'error' || account.state === 'expired' ? ['Check the', 'Setup key'] : ['No devices', 'Check Setup key'];
}

const PROBLEMS = { auth: 'Wrong details', network: 'No internet', permission: 'No permission', region: 'Wrong region' };
/** [line 1, line 2, colour] */
function accountStatus({ account, hasCreds }, n) {
  if (!hasCreds) return n ? ['Saved list', 'Press: sign in', render.AMBER] : ['Set up', 'Press: open Tuya', render.MUTED];
  switch (account.state) {
    case 'working': return ['Connecting', 'Tuya cloud', render.AMBER];
    case 'ok': return ['Connected', `${n} device${n === 1 ? '' : 's'}`, render.GREEN];
    case 'expired': return ['Trial ended', n ? 'Keys still work' : 'Extend at Tuya', render.RED];
    case 'error': return [PROBLEMS[account.kind] || 'Cloud error', 'Press to retry', render.RED];
    default: return [n ? 'Saved list' : 'Set up', 'Press to connect', render.MUTED];
  }
}

function drawSetup(k, show, ctx) {
  const n = ctx.devices.size, pressed = k.pressedUntil > ctx.now && 'pressed';
  if (show === 'devices') {
    const local = [...ctx.devices.values()].filter((e) => e.link === 'local').length;
    return render.drawDevices(n, n ? `${local} on Wi-Fi` : 'none yet', pressed);
  }
  const [line1, line2, color] = accountStatus(ctx, n);
  return render.drawStatus({ line1, line2, color, style: k.settings.style, ring: pressed });
}

/** The pictures of one display, one for each of its keys. ctx: { devices, account, hasCreds, setupVisible, now } */
function draw({ show, e, keys }, ctx) {
  const k = keys[0], { now } = ctx;
  if (k.action === 'setup') return [drawSetup(k, show, ctx)];
  if (!e) return keys.map(() => render.drawMessage(...missing(k, ctx)));
  if (show === 'none') return [render.drawMessage(...(k.action === 'power' ? ['No power', 'meter'] : ['Not dimmable', 'Pick another']))];
  const d = look(k, e, now);
  if (['name', 'slider', 'graph'].includes(show)) {
    const rings = keys.map((x) => look(x, e, now).ring);
    if (show === 'name') return render.drawNames(d, rings);
    return show === 'slider' ? render.drawSlider(d, rings) : render.drawGraph(d, rings, e.history, now);
  }
  if (k.place.named) d.name = show === 'button' ? (d.on ? 'On' : 'Off') : '';
  return [render.drawKey(show, { ...d, watts: model.powerWatts(e.info, e.dps) })];
}

module.exports = { SHOWS, cleanSettings, realPosition, switchDp, layout, draw };

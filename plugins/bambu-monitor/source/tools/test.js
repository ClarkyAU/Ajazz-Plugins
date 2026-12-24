'use strict';
// Checks the parts one by one, then the built plugin (npm run build first) in many situations, several at a time.
// Takes about 20 seconds. One situation alone: node tools/test.js "part of its name"
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { launch, sleep, until } = require('./fake');
const { createState, applyReport, activeSlot, sampleHistory } = require('../src/printer-state');
const { stateInfo, drawGroup } = require('../src/render');
const { buildGroups, realPosition } = require('../src/layout');
const { resolve, normalise, KINDS } = require('../src/schema');
const { reader, packet, text } = require('../src/mqtt');
const errors = require('../src/errors');

const only = process.argv[2] || '';
let failed = 0;
async function test(name, run) {
  try {
    await run();
    console.log('PASS', name);
  } catch (e) {
    failed++;
    console.log('FAIL', name, '-', e.code === 'ERR_ASSERTION' ? `${e.message}\n${e.stack.split('\n').find((l) => /tools.test\.js/.test(l)) || ''}` : e.stack);
  }
}

// ------------------------------------------------------------------ parts

const { hms: HMS, err: ERR } = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, '../src/assets/hms_en.json.gz'))));
const hmsOf = (code) => ({ attr: parseInt(code.slice(0, 8), 16), code: parseInt(code.slice(8), 16) });
const state = (...reports) => {
  const s = createState('x');
  for (const print of reports) applyReport(s, { print });
  return s;
};
/** The pictures of a deck of keys: rows of settings (null: no key). */
function draw(kind, st, rows, now = Date.now()) {
  const keys = rows.flatMap((row, y) => row.map((settings, x) => settings && { device: 'd', col: x, row: y, join: 'x', o: resolve(kind, settings) }).filter(Boolean));
  return buildGroups(keys).flatMap((group) => drawGroup(kind, group, { st, now }));
}
const PRINTING = { gcode_state: 'RUNNING', mc_percent: 40, mc_remaining_time: 95, layer_num: 3, total_layer_num: 90 };

const PARTS = {
  'an AMS slot reported with only its id becomes empty'() {
    const s = createState('x'), tray = (t) => { applyReport(s, { print: { ams: { ams: [{ id: '0', tray: [t] }] } } }); return s.ams[0].trays[0]; };
    tray({ id: '0', tray_type: 'PLA', tray_color: 'FF0000FF', remain: 50 });
    assert(tray({ id: '0', remain: 49 }).present);
    assert(!tray({ id: '0' }).present);
  },
  'FAILED only counts while the printer still has an error'() {
    const run = (...reports) => state(...reports).gcodeState;
    const F = { gcode_state: 'FAILED' }, err = { print_error: 0x07008010 }, ok = { print_error: 0, hms: [] }, running = { gcode_state: 'RUNNING', ...ok };
    assert.strictEqual(run({ ...F, ...err }), 'FAILED');
    assert.strictEqual(run({ ...F, ...err }, ok), 'IDLE');
    assert.strictEqual(run({ ...F, ...err }, ok, F), 'IDLE'); // still says FAILED afterwards
    assert.strictEqual(run({ ...F, ...ok }), 'IDLE'); // cleared before the plugin started
    assert.strictEqual(run(F), 'FAILED'); // error code not known yet
    assert.strictEqual(run(running, F), 'FAILED'); // fresh failure, code still to come
    assert.strictEqual(run(running, F, err, ok), 'IDLE');
    assert.strictEqual(run(running, F, err, ok, running, F), 'FAILED'); // next failure counts again
  },
  'a quiet offline printer shows Offline in the middle of a print'() {
    const word = (cloudOnline, quietMs) => stateInfo(Object.assign(state(PRINTING), { cloudOnline, heardAt: Date.now() - quietMs }))[0];
    assert.deepStrictEqual([word(true, 0), word(false, 5e3), word(false, 3e5)], ['Printing', 'Printing', 'Offline']);
  },
  'a report says whether it changed anything'() {
    const s = state(PRINTING);
    assert(!applyReport(s, { print: { ...PRINTING, wifi_signal: '-40dBm' } }));
    assert(applyReport(s, { print: { mc_percent: 41 } }));
    assert(!applyReport(s, { print: { mc_percent: 41 } }));
    assert(!applyReport(s, { info: {} }));
  },
  'the second external spool of a printer with two nozzles can be reported alone'() {
    const s = state({ device: { extruder: { state: 2, info: [{ id: 0, temp: 25, snow: 0xff00 }, { id: 1, temp: 25, snow: 0xfe00 }] } }, vir_slot: [{ id: '254', tray_type: 'PLA' }, { id: '255', tray_type: 'ABS' }] });
    applyReport(s, { print: { vir_slot: [{ id: '254', tray_type: 'TPU' }] } });
    assert.deepStrictEqual(s.externals.map((e) => e.type), ['ABS', 'TPU']);
    assert.deepStrictEqual(activeSlot(s), { unit: 'ext', tray: 0 });
    assert.strictEqual(state({ vir_slot: [{ id: '254', tray_type: 'TPU' }] }).externals[0].type, 'TPU'); // one nozzle
  },
  'odd reports are harmless'() {
    for (const print of [null, 5, {}, { hms: [null, {}], lights_report: [null], ams: { ams: [null, { id: 'x' }, { id: '0', tray: [null, { id: '9' }] }] }, vir_slot: [null], vt_tray: null, device: { extruder: null, bed: null } }, { ams: null, device: null }]) state(print);
  },
  'every error text of Bambu is found'() {
    const texts = Object.keys(HMS).filter((c) => HMS[c]);
    assert.deepStrictEqual(errors.describe(texts.map(hmsOf)), texts.map((code) => ({ code, text: HMS[code] })));
    assert(Object.keys(ERR).every((c) => errors.isPrintError(parseInt(c, 16)) === (!!ERR[c] && c !== '0300400C')));
    assert.deepStrictEqual(errors.describe([hmsOf('0300010000010001'), { attr: 1, code: 2 }, { attr: 0x03000100, code: 0x00040001 }]).length, 1); // unknown; only information
    assert(!errors.isPrintError(0) && !errors.isPrintError(1));
  },
  'MQTT packets arrive whole, however they are cut'() {
    const big = 'x'.repeat(200000), sent = [packet(0x30, text('a/b'), Buffer.from('1')), packet(0xd0), packet(0x30, text('ü'), Buffer.from(big)), packet(0x30, text('c'), Buffer.alloc(127)), packet(0x30, text('d'), Buffer.alloc(125))];
    for (const size of [1, 2, 3, 7, 1000, 65536, 1e6]) {
      const got = [], read = reader((type, content) => got.push([type, content.length])), all = Buffer.concat(sent);
      if (size < 7 && all.length > 1e5) for (let i = 0; i < 400; i += size) read(all.subarray(i, i + size)); // the first ones, byte by byte
      else for (let i = 0; i < all.length; i += size) read(all.subarray(i, i + size));
      const expected = [[0x30, 6], [0xd0, 0], [0x30, 200004], [0x30, 130], [0x30, 128]];
      assert.deepStrictEqual(got, size < 7 ? expected.slice(0, 2) : expected);
    }
  },
  'keys are where the deck has them, and join into the biggest blocks'() {
    assert.deepStrictEqual([{ column: 0, row: 0 }, { column: 3, row: 0 }, { column: 4, row: 2 }, { column: 5, row: 1 }].map(realPosition), [{ col: 4, row: 0 }, { col: 3, row: 0 }, { col: 0, row: 2 }, { col: 5, row: 1 }]);
    const at = (list) => list.map(([col, row, join = 'a']) => ({ device: 'd', col, row, join })), shape = (l) => buildGroups(at(l)).map((g) => `${g.w}x${g.h}`).join(' ');
    assert.strictEqual(shape([[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]]), '2x2 1x1');
    assert.strictEqual(shape([[0, 0], [1, 0], [2, 0], [0, 1]]), '3x1 1x1');
    assert.strictEqual(shape([[4, 0], [5, 0]]), '1x1 1x1'); // the side screen
    assert.strictEqual(shape([[0, 0], [1, 0, 'b']]), '1x1 1x1');
  },
  'every key of a joined picture gets only its own part'() {
    const s = state({ ...PRINTING, nozzle_temper: 200, nozzle_target_temper: 220, bed_temper: 60, bed_target_temper: 60 }), now = Date.now();
    for (let i = 240; i >= 0; i--) s.history.push({ t: now - i * 15000, nozzle: 180 + i % 40, nozzle2: null, bed: 60, chamber: null });
    const graph = draw('temp', s, Array(3).fill(Array(5).fill({ show: 'graph', graphTime: '60' })), now), largest = Math.max(...graph.map((p) => p.length));
    assert(graph.length === 15 && largest < 3000, `${largest} characters`);
    const bars = draw('print', s, [[{}, {}, {}, {}, {}], [{}, {}, {}, {}, {}]]);
    assert.deepStrictEqual(bars.slice(5).map((p) => (p.match(/<text/g) || []).length > 0), [true, false, false, false, true]); // 40 %, …, time left
  },
  'pictures only have what the Ajazz software can draw'() {
    const s = state({ ...PRINTING, subtask_name: '50% #1 <b>&"x"', ams: { ams: [{ id: '0', humidity_raw: '45', tray: [{ id: '0', tray_type: 'PLA', tray_sub_brands: '#1 100%', tray_color: 'FF0000FF', remain: 5 }] }], tray_now: '0' } });
    for (const kind of ['print', 'temp', 'filament', 'controls']) {
      for (const [show] of KINDS[kind].shows) for (const p of draw(kind, s, [[{ show, brand: true }]])) assert(!/[#%]|undefined|NaN|null/.test(p), `${kind} ${show}: ${p}`);
    }
  },
  'the AMS HT with one slot has the same name everywhere'() {
    const s = state({ ...PRINTING, ams: { ams: [{ id: '128', tray: [{ id: '0', tray_type: 'PLA', tray_color: 'FF0000FF' }] }], tray_now: '128' } });
    for (const show of ['inuse', '']) assert(draw('filament', s, [[{ show }, { show }]])[0].includes('>HT1<'));
  },
  'old keys become the new kinds once'() {
    const now = normalise('temp', { sensor: 'bed', units: 'F' });
    assert.deepStrictEqual([now.kind, now.settings.show, now.settings.unit, now.settings.v], ['temp', 'bed', 'F', 2]);
    assert.strictEqual(normalise('temp', now.settings).settings, now.settings);
    assert.deepStrictEqual(normalise('infoboard', { show: 'temps' }).kind, 'temp');
    assert.strictEqual(normalise('nothing', {}).kind, undefined);
  },
  'the temperature graph keeps an hour'() {
    const s = state(PRINTING), start = Date.now(), { now } = Date;
    try {
      for (let i = 0; i < 400; i++) { Date.now = () => start + i * 15000; sampleHistory(s); }
    } finally { Date.now = now; }
    assert(s.history.length > 240 && s.history.length < 265, String(s.history.length));
  },
};

// ------------------------------------------------------------------ the plugin

const BROKEN = Object.keys(HMS).filter((c) => HMS[c] && c.slice(8, 12) === '0002').map(hmsOf);
const stop = async (t, settings) => { // press Stop twice
  t.add('s', 'controls', { show: 'stop', ...settings });
  await t.logged('[cloud] connected');
  await sleep(400);
  t.press('s');
  await sleep(200);
  t.press('s');
  await sleep(500);
  return t.commands.map((c) => `${c.to} ${c.command}`);
};

const SITUATIONS = {
  'a chosen printer that is gone: Stop does nothing': [{}, async (t) => assert.deepStrictEqual(await stop(t, { printer: 'GONE' }), [])],
  'Stop reaches the chosen printer': [{}, async (t) => assert.deepStrictEqual(await stop(t, { printer: 'B' }), ['B stop'])],
  'no internet at first: connects later by itself': [{ cloudUp: false, second: 0.1 }, async (t) => {
    t.add('p', 'print');
    assert(await t.shows('p', 'No connection'));
    await t.startCloud();
    assert(await t.shows('p', '5'), t.log());
    assert(t.account.token);
  }],
  "a sign-in that can't be renewed for a moment is kept": [{ account: { token: 'OLD', refreshToken: 'R' }, second: 0.2, api: { refreshtoken: (reply) => reply(503, {}) } }, async (t) => {
    assert(await t.logged('Trying again'));
    assert(t.account.token === 'OLD');
    t.api = {};
    assert(await t.logged('[cloud] connected'), t.log());
    assert(t.account.token === 'OK' && t.account.refreshToken === 'R1' && t.account.username === 'u_1');
  }],
  'an expired sign-in signs out': [{ account: { token: 'OLD', refreshToken: 'R' }, api: { refreshtoken: (reply) => reply(400, {}) } }, async (t) => {
    t.add('x', 'setup');
    t.panel('x', { type: 'hello' });
    assert(await until(() => t.state && t.state.auth === 'signedOut'));
    assert(await until(() => /expired/.test(t.state.message)));
    assert(!t.account.token && t.count('setGlobalSettings') === 1);
    assert(await t.shows('x', 'Sign in'));
  }],
  'the cloud accepts the sign-in but the feed does not: renewed once': [{ account: { token: 'HALF', refreshToken: 'R', username: 'u_1' }, good: 'HALF', feedToken: 'OK', api: { refreshtoken: (reply) => reply(200, { accessToken: 'OK' }) } }, async (t) => {
    assert(await t.logged('[cloud] connected'));
    assert.strictEqual(t.log().split('sign-in refused').length, 2);
    assert.deepStrictEqual([t.account.token, t.account.refreshToken], ['OK', 'R']);
  }],
  'a new sign-in is refused as well: gives up': [{ refuse: 5, second: 0.05 }, async (t) => {
    t.add('p', 'print');
    assert(await t.shows('p', 'Sign in again'));
    await sleep(1500);
    assert.strictEqual(t.refreshes, 1);
  }],
  'a busy feed is tried again': [{ refuse: 3, second: 0.1 }, async (t) => {
    assert(await t.logged('server unavailable'));
    t.refuse = 0;
    assert(await t.logged('[cloud] connected'));
  }],
  'waking up four times leaves one connection': [{}, async (t) => {
    t.add('p', 'print');
    await t.logged('[cloud] connected');
    for (let i = 0; i < 4; i++) t.tell({ event: 'systemDidWakeUp' });
    await sleep(1500);
    assert.strictEqual(t.broker.connectedClients, 1);
    assert(await t.shows('p', '5'));
  }],
  'signing out while it connects': [{ api: { bind: (reply) => setTimeout(reply, 700, 200, { devices: [] }) } }, async (t) => {
    t.add('x', 'setup');
    await t.logged('Signing in');
    t.panel('x', { type: 'logout' });
    await sleep(1500);
    assert(!t.account.token && t.broker.connectedClients === 0);
    assert(await t.shows('x', 'Sign in'));
  }],
  "Bambu's protection against bots: waits long before the next try": [{ api: { '*': (reply) => reply(403, 'Attention Required! | Cloudflare') } }, async (t) => {
    t.add('p', 'print');
    assert(await t.shows('p', 'Blocked by Bambu') && await t.logged('Trying again in 300s'));
    assert(t.account.token);
  }],
  'says who it is, and nothing about being Bambu software': [{}, async (t) => {
    await t.logged('[cloud] connected');
    for (const { headers } of t.requests) assert(/^BambuMonitor-StreamDock\/\d/.test(headers['user-agent']) && !/bambu_network|orca/i.test(JSON.stringify(headers)));
  }],

  'a cleared error is noticed though the printer never says so': [{ second: 0.03 }, async (t) => {
    t.printers.A = { gcode_state: 'FAILED', print_error: parseInt(Object.keys(ERR).find((c) => c !== '0300400C'), 16) };
    t.add('p', 'print', { flashOnAlert: true, printer: 'A', show: 'status' });
    assert(await t.shows('p', 'Failed') && await t.blinks('p'));
    t.printers.A = { gcode_state: 'FAILED', print_error: 0, hms: [] };
    assert(await t.shows('p', 'Idle') && !await t.blinks('p'));
  }],
  'alerts flash until pressed, and again for anything new': [{}, async (t) => {
    t.add('p', 'print', { flashOnAlert: true, printer: 'A', show: 'status' });
    await t.shows('p', 'Printing');
    const after = async (print) => { await t.report('A', print); await sleep(100); return t.blinks('p'); };
    const press = async () => { t.press('p'); await sleep(100); return t.blinks('p'); };
    assert.deepStrictEqual([await after({ hms: [BROKEN[0]] }), await press(), await after({ gcode_state: 'FINISH' }), await after({ gcode_state: 'PAUSE' }), await press()], [true, false, false, true, false]);
    assert.deepStrictEqual([await after({ gcode_state: 'RUNNING' }), await after({ gcode_state: 'PAUSE' }), await press(), await after({ hms: [BROKEN[0], BROKEN[1]] })], [false, true, false, true]);
    assert(t.asked === 1); // a press that silences doesn't refresh
  }],
  'errors only, and it stops by itself': [{}, async (t) => {
    t.add('p', 'print', { flashOnAlert: 'true', alertLevel: 'errors', show: 'status' });
    await t.shows('p', 'Printing');
    await t.report('A', { gcode_state: 'PAUSE' });
    assert(await t.shows('p', 'Paused') && !await t.blinks('p'));
  }],

  'nothing is drawn or sent without a change': [{}, async (t) => {
    ['print', 'temp', 'filament', 'controls'].forEach((kind, row) => [0, 1, 2].forEach((column) => t.add(kind + column, kind, {}, column, row)));
    t.add('x', 'setup', {}, 4, 2);
    t.panel('x', { type: 'hello' });
    await t.shows('print0', '5');
    await sleep(500);
    const before = t.messages.length;
    for (let i = 0; i < 10; i++) { await t.report('A', { ...t.printers.A, wifi_signal: `-${i}dBm` }); await sleep(100); }
    assert.strictEqual(t.messages.length, before, JSON.stringify(t.messages.slice(before)).slice(0, 300));
    await t.report('A', { nozzle_temper: 99 });
    await sleep(300);
    assert.deepStrictEqual(t.messages.slice(before).map((m) => m.event), ['setImage']);
  }],
  'switching pages keeps the feed, and only asks when a printer is new': [{}, async (t) => {
    t.add('p', 'print', { printer: 'A' });
    await t.shows('p', '5');
    for (let i = 0; i < 3; i++) { t.remove('p'); t.add('p', 'print', { printer: 'A' }); await sleep(100); }
    assert.deepStrictEqual([t.subscribed, t.asked], [['+device/A/report'], 1]);
    t.remove('p');
    t.add('p', 'print', { printer: 'B' });
    await until(() => t.subscribed.length > 2);
    assert.deepStrictEqual(t.subscribed.slice(1).sort(), ['+device/B/report', '-device/A/report']);
  }],
  'a quiet printer: asks, subscribes again, then reconnects': [{ second: 0.01 }, async (t) => {
    t.add('p', 'print', { printer: 'A' });
    await t.shows('p', '5');
    t.silent = true;
    assert(await t.logged('reconnecting'), t.log());
    assert(/asking for a full status[^]*subscribing again[^]*reconnecting/.test(t.log()));
    t.silent = false;
    await t.report('A', {});
    assert(await t.logged('are back'));
  }],
  'a dead connection is noticed and made again': [{ second: 0.05 }, async (t) => {
    t.add('p', 'print');
    await t.shows('p', '5');
    for (const s of t.sockets) s.destroy();
    assert(await t.logged('No connection to the printer feed'));
    assert(await until(() => t.log().split('[cloud] connected').length === 3));
    t.frozen = true; // it stays open, but nothing comes through
    assert(await t.logged('no answer'), t.log());
    t.frozen = false;
    assert(await until(() => t.log().split('[cloud] connected').length === 4), t.log());
  }],
  'a very large report': [{}, async (t) => {
    t.printers.A = { gcode_state: 'RUNNING', mc_percent: 77, filler: 'ö'.repeat(300000) };
    t.add('p', 'print');
    assert(await t.shows('p', '77'));
    await t.report('A', '{"print":{"mc_percent":78'); // cut off
    await t.report('A', { mc_percent: 79 });
    assert(await t.shows('p', '79'));
  }],

  'pause, resume, light and speed': [{}, async (t) => {
    ['pause', 'light', 'speed'].forEach((show, i) => t.add(show, 'controls', { show, join: false, ...(show === 'speed' && { speedPress: 'set', speedLevel: '4' }) }, i));
    await t.shows('pause', 'Pause');
    t.press('pause');
    assert(await t.shows('pause', 'Pausing…'));
    await t.report('A', { gcode_state: 'PAUSE', lights_report: [{ node: 'chamber_light', mode: 'on' }] });
    assert(await t.shows('pause', 'Resume'));
    for (const key of ['pause', 'light', 'speed']) t.press(key);
    await until(() => t.commands.length === 4);
    assert.deepStrictEqual(t.commands.map(({ sequence_id: id, ...c }) => c), [
      { to: 'A', section: 'print', command: 'pause' }, { to: 'A', section: 'print', command: 'resume' },
      { to: 'A', section: 'system', command: 'ledctrl', led_node: 'chamber_light', led_mode: 'off', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 },
      { to: 'A', section: 'print', command: 'print_speed', param: '4' },
    ]);
    assert(await until(() => t.count('showOk') >= 4));
  }],
  'a printer that refuses a command, or does not answer': [{ second: 0.1 }, async (t) => {
    t.answer = (c) => ({ ...c, result: 'failed', reason: 'mqtt message verify failed', err_code: 84033543 });
    t.add('l', 'controls', { show: 'light' });
    await t.shows('l', 'Light');
    await sleep(300);
    t.press('l');
    assert(await t.shows('l', 'Blocked by'));
    t.answer = () => null;
    t.press('l');
    assert(await t.shows('l', 'Sent'));
  }],
  'controls do nothing while there is no connection': [{ refuse: 3 }, async (t) => {
    t.add('l', 'controls', { show: 'light' });
    await t.shows('l', 'Connecting');
    t.press('l');
    await until(() => t.count('showAlert'));
    assert(!t.commands.length && t.count('showAlert') === 1);
  }],

  'signing in with a password and an emailed code': [{ account: {}, api: { login: (reply, { password, code }) => (password ? reply(200, { loginType: 'verifyCode' }) : code === '123456' ? reply(200, { accessToken: 'OK', refreshToken: 'R' }) : reply(400, { code: 2 })), code: (reply) => reply(200, {}) } }, async (t) => {
    t.add('x', 'setup');
    t.panel('x', { type: 'hello' });
    await until(() => t.state);
    t.panel('x', { type: 'login', region: 'global', account: ' me@example.com ', password: 'secret' });
    assert(await until(() => t.state.auth === 'needCode' && /sent a verification code to me@example.com/.test(t.state.message)));
    t.panel('x', { type: 'code', code: '000000' });
    assert(await until(() => t.state.message === 'That code is incorrect.') && t.state.auth === 'needCode');
    t.panel('x', { type: 'code', code: ' 123456 ' });
    assert(await until(() => t.state.auth === 'signedIn' && t.state.connected && t.state.devices.length === 2));
    assert.deepStrictEqual(t.account, { region: 'global', account: 'me@example.com', token: 'OK', refreshToken: 'R', username: 'u_1' });
    assert(!/secret|123456|me@example|OK\b/.test(t.log()));
    t.panel('x', { type: 'logout' });
    assert(await until(() => t.state.auth === 'signedOut' && t.broker.connectedClients === 0) && !t.account.token && t.account.account);
  }],
  'signing in with only an emailed code, and with an authenticator app': [{ account: {}, api: {
    code: (reply) => reply(200, {}),
    login: (reply, { code }) => (code ? reply(500, {}) : reply(200, { loginType: 'tfa', tfaKey: 'KEY' })),
    csrf: (reply) => reply(200, {}, { 'set-cookie': ['other=1', 'bbl_csrf_token=C; Path=/'] }),
    tfa: (reply, body, { headers }) => (body.tfaKey === 'KEY' && body.tfaCode === '654321' && headers['x-bbl-csrf-token'] === 'C' && headers.cookie === 'bbl_csrf_token=C' ? reply(200, {}, { 'set-cookie': ['token=OK; HttpOnly', 'refreshToken=RR; Path=/'] }) : reply(400, {})),
  } }, async (t) => {
    t.add('x', 'setup');
    t.panel('x', { type: 'hello' });
    await until(() => t.state);
    t.panel('x', { type: 'emailCode', region: 'global', account: 'me@example.com' });
    assert(await until(() => t.state.auth === 'needCode'));
    t.panel('x', { type: 'code', code: '1' });
    assert(await until(() => t.state.auth === 'signedOut' && /HTTP 500.*Google or Apple/.test(t.state.message)));
    t.panel('x', { type: 'login', region: 'global', account: 'me@example.com', password: 'p' });
    assert(await until(() => t.state.auth === 'needTfa'));
    t.panel('x', { type: 'code', code: '654321' });
    assert(await until(() => t.state.connected));
    assert.deepStrictEqual([t.account.token, t.account.refreshToken], ['OK', 'RR']);
  }],
  'signing in with a token': [{ account: { account: 'me@example.com' } }, async (t) => {
    t.add('x', 'setup');
    t.panel('x', { type: 'hello' });
    await until(() => t.state && t.state.account);
    t.panel('x', { type: 'token', region: 'global', account: '', token: ' Bearer OK ' });
    assert(await until(() => t.state.connected));
    assert.deepStrictEqual(t.account, { region: 'global', account: 'me@example.com', token: 'OK', username: 'u_1' });
  }],

  'keys from version 1 are translated and saved once': [{ account: { region: 'global', token: 'OK', username: 'u_1', units: 'F', clock: '24' } }, async (t) => {
    t.add('old', 'temp', { sensor: 'bed' });
    assert(await until(() => t.saved.get('old')));
    assert.deepStrictEqual(t.saved.get('old'), { sensor: 'bed', show: 'bed', v: 2, kind: 'temp', unit: 'F' });
    t.remove('old');
    t.add('old', 'temp', t.saved.get('old'));
    t.add('new', 'temp', { show: 'bed' }, 1);
    await sleep(400);
    assert.strictEqual(t.count('setSettings'), 1);
  }],
  'going to a page': [{ profiles: {
    '11111111-A.sdProfile/manifest.json': '\ufeff' + JSON.stringify({ Name: 'Games', DeviceSerialNumber: 'deck', Pages: { Pages: ['11111111-A.sdProfile', 'P2.sdProfile'] } }),
    '11111111-A.sdProfile/profiles/P2.sdProfile/manifest.json': { Actions: {} }, '11111111-A.sdProfile/profiles/P2.sdProfile/images/a.png': 'picture', '11111111-A.sdProfile/profiles/P2.sdProfile/x.bak': 'old',
    'other.sdProfile/manifest.json': { Name: 'Other deck', DeviceSerialNumber: 'someone', Pages: { Pages: ['other.sdProfile'] } }, 'broken.sdProfile/manifest.json': '{',
  } }, async (t) => {
    t.add('p', 'print');
    t.panel('p', { type: 'hello' });
    assert(await until(() => t.state) && !t.state.pages); // not read before it's needed
    t.panel('p', { type: 'settings', settings: { press: 'page' } });
    assert(await until(() => t.state.pages));
    assert.deepStrictEqual(t.state.pages, [{ id: '11111111-A.sdProfile', label: 'Games – page 1' }, { id: 'P2.sdProfile', label: 'Games – page 2' }]);
    t.panel('p', { type: 'settings', settings: { press: 'page', pageTarget: 'P2.sdProfile' } });
    assert(await until(() => t.saved.get('p')));
    assert.deepStrictEqual(t.saved.get('p'), { press: 'page', pageTarget: 'P2.sdProfile', ProfileUUID: 'pages/P2.sdProfile' });
    await t.logged('[cloud] connected');
    t.press('p');
    const go = await until(() => t.messages.find((m) => m.event === 'onSwitchToFolderProfile'));
    assert.deepStrictEqual([go.action, go.context, go.device], ['com.clarkyau.bambumonitor.pagejump', 'p', 'deck']);
    assert.deepStrictEqual(fs.readdirSync(path.join(t.root, 'plugin', 'pages', 'P2.sdProfile')).sort(), ['images', 'manifest.json']);
    t.panel('p', { type: 'settings', settings: { press: 'page', pageTarget: '../..' } });
    t.press('p');
    assert(await t.shows('p', 'No page'));
  }],
  'pressing a key refreshes once a minute; other presses': [{}, async (t) => {
    t.add('r', 'print', { join: false });
    t.add('u', 'print', { join: false, press: 'url', pressUrl: 'https://example.com' }, 1);
    t.add('s', 'print', { join: false, press: 'studio' }, 2);
    t.add('x', 'setup', {}, 3);
    await t.shows('r', '5');
    for (const key of ['r', 'u', 's']) t.press(key);
    await sleep(300);
    assert.deepStrictEqual([t.asked, t.messages.filter((m) => m.event === 'openUrl').map((m) => m.payload.url)], [1, ['https://example.com', 'bambustudio://open']]);
    t.press('x');
    assert(await until(() => t.asked === 2));
  }],
  'flashes when the target temperature is reached': [{}, async (t) => {
    t.printers.A = { gcode_state: 'RUNNING', bed_temper: 30, bed_target_temper: 60 };
    t.add('b', 'temp', { show: 'bed', flashAtTarget: true });
    assert(await t.shows('b', '30°'));
    await t.report('A', { bed_temper: 59 });
    assert(await t.shows('b', 'At temperature') && t.count('showOk') === 1);
    await t.report('A', { bed_temper: 60 });
    await sleep(300);
    assert.strictEqual(t.count('showOk'), 1);
  }],
};

(async () => {
  for (const [name, run] of Object.entries(PARTS)) if (name.includes(only)) await test(name, run);
  const waiting = Object.entries(SITUATIONS).filter(([name]) => name.includes(only));
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let next; (next = waiting.shift());) {
      const [name, [options, run]] = next;
      await test(name, async () => {
        const t = await launch(options);
        try {
          await run(t);
          assert(!/ error: /.test(t.log()), t.log());
        } finally { await t.stop(); }
      });
    }
  }));
  console.log(failed ? `${failed} failed` : 'All passed');
  process.exit(failed ? 1 : 0);
})();

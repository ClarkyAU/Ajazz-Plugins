'use strict';
// The device list, the connections and the fallback to the cloud (src/tuya/hub.js), with simulated devices and a pretend
// Tuya cloud: what happens when a device doesn't do what it was asked, gets another address, or the cloud says no.
process.env.SMARTHOME_TEST_UDP = '46666,46667,47000';
process.env.TUYA_SCAN_HOSTS = '127.0.0.35';
const fs = require('fs');
const path = require('path');
const { CREDS, check, summary, sleep, waitFor, startSim, startCloud, captureLog, cleanTemp } = require('./helpers');

const PLUG = { id: 'bf3a1c2d3e4f5a6b7c8d31', key: '0123456789abcdef', ip: '127.0.0.31', version: '3.3', dps: { 1: false, 19: 0 } };
const BOARD = { id: 'bf99887766554433221131', key: 'qwertyuiopasdfgh', ip: '127.0.0.33', version: '3.4', dps: { 1: true, 2: false } };
const spec = (list) => ({ functions: [], status: list.map(([code, dp, type, values]) => ({ code, dp_id: dp, type, values: JSON.stringify(values || {}) })) });
const CLOUD_DEVICES = [
  { id: PLUG.id, name: 'Cockpit', local_key: PLUG.key, category: 'cz', product_name: 'Plug', online: true, status: [{ code: 'switch_1', value: true }], spec: spec([['switch_1', 1, 'Boolean'], ['cur_power', 19, 'Integer', { scale: 1 }]]) },
  { id: BOARD.id, name: 'Desk Board', local_key: BOARD.key, category: 'pc', product_name: 'Board', online: true, spec: spec([['switch_1', 1, 'Boolean'], ['switch_2', 2, 'Boolean']]) },
];

(async () => {
  const sim = startSim([PLUG, BOARD]);
  const cloud = await startCloud(CLOUD_DEVICES);
  process.env.TUYA_CLOUD_BASE = cloud.url;
  const { lines, dir } = captureLog();
  const { Hub } = require('../src/tuya/hub');
  const hub = new Hub();
  let failed = 0, changes = 0;
  hub.on('failed', () => failed++);
  hub.on('change', () => changes++);
  try {
    check('simulated devices started', await sim.ready());

    // the account
    await cloud.mode({ error: { code: 28841002, msg: 'IoT Core service expired' } });
    hub.setCredentials({ ...CREDS, region: 'auto' });
    await waitFor(() => hub.account.state === 'expired');
    const errors = lines.filter((l) => /cloud refresh failed/.test(l));
    check('a failed refresh is one line in the log, without a stack', hub.account.state === 'expired' && errors.length === 1 && !errors[0].includes('\n'), lines);

    await cloud.mode({ delay: 1 });
    hub.refresh();
    await sleep(300);
    hub.setCredentials({ accessId: '', accessSecret: '', region: 'auto' });
    await sleep(1300);
    check('forgetting the account during a refresh: the answer is not used any more', hub.account.state === 'none' && hub.devices.size === 0, hub.account);
    hub.setCredentials({ ...CREDS, accessSecret: 'wrong', region: 'auto' });
    await sleep(20);
    hub.setCredentials({ ...CREDS, region: 'auto' });
    check('changing the details during a refresh: the new ones are used', await waitFor(() => hub.account.state === 'ok', 4000) && hub.devices.size === 2, hub.account);
    await cloud.mode({});
    const seen = hub.devices.get(PLUG.id);
    await cloud.mode({ refuse: true });
    await hub.set(seen, { 1: false });
    check('a device only the cloud has reported, and a command fails: the key goes back to what the cloud said', failed === 1 && seen.dps['1'] === true, [failed, seen.dps]);
    failed = 0;
    await cloud.mode({});
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'devices.json'), 'utf8'));
    check('the device list is saved with keys', saved.devices.length === 2 && saved.devices.every((d) => d.id && d.name && d.key && d.switches.length), saved);

    // connections
    check('devices on no key are not looked for', hub.discovery.sockets.length === 0 && hub.list().every((d) => d.link === 'unused'), hub.list());
    const plug = hub.devices.get(PLUG.id), board = hub.devices.get(BOARD.id);
    hub.setWanted(new Map([[PLUG.id, true], [BOARD.id, false]]));
    check('both devices are found and connected', await waitFor(() => plug.link === 'local' && board.link === 'local', 10000), hub.list());
    check('listening stops when all are connected', await waitFor(() => hub.discovery.sockets.length === 0, 3000));

    plug.conn.update({ ip: '127.0.0.39' });
    plug.ip = '127.0.0.39';
    check('a device that is gone is looked for', await waitFor(() => hub.discovery.sockets.length > 0, 8000), plug.link);
    check('...and found again at its other address', await waitFor(() => plug.link === 'local' && plug.ip === PLUG.ip, 15000), [plug.link, plug.ip]);

    // commands
    const mode = async (id, m) => { sim.events.length = 0; sim.send({ id, mode: m }); await waitFor(() => sim.events.some((e) => e.event === 'mode')); };
    hub.setCredentials({ accessId: '', accessSecret: '', region: 'auto' }); // no help from the cloud here
    await waitFor(() => '1' in plug.reported && '1' in board.reported);
    await hub.set(plug, { 1: true });
    check('a command that works', plug.dps['1'] === true && plug.reported['1'] === true && failed === 0);

    await mode(PLUG.id, 'ignore');
    let wait = hub.set(plug, { 1: false });
    check('the key shows it straight away', plug.dps['1'] === false);
    sim.send({ id: PLUG.id, dps: { 19: 123 } });
    await wait;
    check('another report is not taken for the answer to a command', failed === 1 && plug.dps['1'] === true && plug.dps['19'] === 123, [failed, plug.dps]);
    wait = [hub.set(plug, { 1: false }), hub.set(plug, { 1: true })];
    await sleep(500);
    sim.send({ id: PLUG.id, dps: { 1: false } });
    await Promise.all(wait);
    check('after failed commands the key shows what the device last said', plug.dps['1'] === false, plug.dps);

    failed = 0;
    await mode(PLUG.id, 'report');
    await hub.set(plug, { 1: true });
    check('a device that only reports the new value did it', failed === 0 && plug.dps['1'] === true);
    await mode(PLUG.id, 'answer');
    await hub.set(plug, { 1: false });
    sim.send({ id: PLUG.id, dps: { 1: true } });
    check('a device that only answers: later changes elsewhere are still seen', failed === 0 && await waitFor(() => plug.dps['1'] === true, 2000), plug.dps);
    await hub.set(board, { 2: true });
    check('protocol 3.4: a command that works', board.dps['2'] === true && failed === 0);
    await mode(BOARD.id, 'ignore');
    await hub.set(board, { 2: false });
    check('protocol 3.4: a command that fails', board.dps['2'] === true && failed === 1);

    // nothing to do, nothing done
    await sleep(500);
    changes = 0;
    hub.setWanted(new Map([[BOARD.id, false]]));
    await sleep(200);
    const link = changes;
    await sleep(5000);
    check('nothing changes: nothing is drawn', changes === link && link <= 1, [link, changes]);
    hub.setWanted(new Map());
    check('no keys: no connections and no timer', !plug.conn && !board.conn && !hub.poller, [plug.link, board.link]);
    hub.setWanted(new Map([[PLUG.id, true]]));
    check('back on a page: "Connecting", not "Offline"', plug.link === 'connecting', plug.link);
    check('...and connected', await waitFor(() => plug.link === 'local', 3000), plug.link);
  } catch (e) {
    check('no crash', false, e.stack);
  } finally {
    sim.stop();
    cloud.stop();
  }
  await sleep(300);
  cleanTemp();
  process.exit(summary() ? 0 : 1);
})();

'use strict';
// One check per bug fixed in 1.2.1, the Update button's messages (1.3.0) and the savings of 1.4.0. The checks are independent and run at the same time.
//   node scripts/build.js && node test/regression-tests.js
const path = require('path');
const assert = require('assert');
const { FakeHost, wait, tempPluginCopy } = require('./fake-host');
const fakeNas = require('./fake-truenas');
const { TrueNAS, plainText } = require('../src/truenas');
const BUILD = path.join(__dirname, '..', 'build', 'TrueNAS-for-Ajazz', 'com.clarkyau.truenas.sdPlugin');
const ONLY = process.argv[2]; // optional: run only checks whose name contains this
const NODE = process.env.PLUGIN_NODE || process.execPath; // Node that runs the plugin
const quiet = { info() {}, warn() {}, error() {} };

let port = 18600;
async function until(fn, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await wait(50); }
  throw new Error('Timed out waiting for ' + what);
}
const startNas = (faults = {}) => { const p = port; port += 2; return fakeNas.start({ port: p, iconPort: p + 1, interval: 200, faults }).then((n) => Object.assign(n, { port: p })); };
async function client(faults, cfg = {}, log = quiet) {
  const nas = await startNas(faults);
  const c = new TrueNAS(log);
  c.seen = [];
  c.on('status', () => c.seen.push(c.statusText));
  c.configure({ host: `127.0.0.1:${nas.port}`, apiKey: fakeNas.API_KEY, ...cfg });
  return { nas, c, done: () => { c.stop(); nas.close(); } };
}
async function deck(n, faults, settings = []) {
  const nas = await startNas(faults);
  const host = new FakeHost({ pluginDir: tempPluginCopy(BUILD), nodeBin: NODE, globalSettings: { host: `127.0.0.1:${nas.port}`, apiKey: fakeNas.API_KEY, allowSelfSigned: true } });
  await host.start();
  const k = Array.from({ length: n }, (_, i) => host.addKey({ action: 'app', col: i, row: 0, settings: settings[i] || {} }));
  const say = (i) => [...(host.images.get(k[i]) || '').matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]).join(' ');
  await until(() => /Running|Stopped/.test(say(0)), 15000, 'app keys');
  const state = (name) => nas.data.apps.find((a) => a.name === name).state;
  return { nas, host, k, say, state, set: (name, s) => { nas.data.apps.find((a) => a.name === name).state = s; }, done: () => { assert.deepStrictEqual(host.problems, []); host.stop(); nas.close(); } };
}

const tests = {
  'stopping an app on an Automatic key: the key keeps its app, others are untouched, then it sorts again': async () => {
    const d = await deck(5);
    assert.match(d.say(0), /Home Assistant Running/);
    await until(() => d.k.every((c) => /<image /.test(d.host.images.get(c))), 10000, 'icons'); // a letter stands in until then
    const others = [1, 2, 3, 4].map(d.say);
    await d.host.press(d.k[0]);
    await until(() => /Home Assistant Stop\?/.test(d.say(0)), 2000, 'Stop?');
    await d.host.press(d.k[0]);
    await until(() => /Home Assistant Stopping/.test(d.say(0)), 2000, 'Stopping');
    await until(() => /Home Assistant Stopped/.test(d.say(0)), 10000, 'Stopped on the same key');
    assert.deepStrictEqual([1, 2, 3, 4].map(d.say), others);
    await until(() => /Immich Running/.test(d.say(0)), 20000, 'sorting again');
    d.done();
  },
  'the app list changing between two presses never stops or starts another app': async () => {
    const d = await deck(5);
    const n = d.nas.calls.filter((c) => c === 'app.query').length;
    await until(() => d.nas.calls.filter((c) => c === 'app.query').length > n, 8000, 'a poll');
    await wait(3500);
    await d.host.press(d.k[0]);
    d.set('home-assistant', 'STOPPED');
    await until(() => /Home Assistant Stopped/.test(d.say(0)), 2800, 'outside stop shown');
    await d.host.press(d.k[0]);
    await wait(800);
    assert.ok(!d.nas.calls.includes('app.stop') && !d.nas.calls.includes('app.start'));
    d.done();
  },
  'a failed start shows "Failed" (TrueNAS answers with a job number)': async () => {
    const d = await deck(1, { failJobs: true }, [{ app: 'jellyfin' }]);
    await d.host.press(d.k[0]);
    await until(() => /Starting/.test(d.say(0)), 2000, 'Starting');
    await until(() => /Failed/.test(d.say(0)), 8000, 'Failed');
    assert.strictEqual(d.host.alerts.length, 1);
    await until(() => /Stopped/.test(d.say(0)), 8000, 'Stopped again');
    d.done();
  },
  'a failed stop shows "Failed", and the next press still asks (TrueNAS answers when done)': async () => {
    const d = await deck(1, { failJobs: true, jobReplyWhenDone: true }, [{ app: 'plex' }]);
    await d.host.press(d.k[0]); await until(() => /Stop\?/.test(d.say(0)), 2000, 'Stop?');
    await d.host.press(d.k[0]); await until(() => /Failed/.test(d.say(0)), 8000, 'Failed');
    await d.host.press(d.k[0]); await until(() => /Stop\?/.test(d.say(0)), 2000, 'Stop? again');
    d.done();
  },
  'a start answered only when done works too': async () => {
    const d = await deck(1, { jobReplyWhenDone: true }, [{ app: 'jellyfin' }]);
    await d.host.press(d.k[0]);
    await until(() => /Jellyfin Running/.test(d.say(0)), 10000, 'Running');
    assert.strictEqual(d.host.alerts.length, 0);
    d.done();
  },
  'a NAS that does not answer the login is retried, not called a bad key': async () => {
    const { nas, c, done } = await client({ silent: true });
    await until(() => c.status === 'error', 25000, 'error');
    assert.strictEqual(c.statusText, 'TrueNAS not ready');
    nas.faults.silent = false;
    await until(() => c.status === 'connected', 10000, 'connecting by itself');
    assert.ok(!c.seen.some((s) => /rejected/.test(s)), c.seen.join());
    done();
  },
  'a temporary login error is retried': async () => {
    const { nas, c, done } = await client({ loginError: 'Middleware is starting' });
    await until(() => c.status === 'error', 5000, 'error');
    nas.faults.loginError = null;
    await until(() => c.status === 'connected', 10000, 'connected');
    done();
  },
  'a wrong or revoked key is still refused and not retried': async () => {
    const a = await client({}, { apiKey: 'wrong' });
    const b = await client({ loginError: 'API key has been revoked' });
    await until(() => a.c.status === 'auth' && b.c.status === 'auth', 5000, 'auth');
    assert.deepStrictEqual([a.c.statusText, b.c.statusText], ['API key rejected', 'API key revoked']);
    await wait(4000);
    assert.strictEqual(a.nas.calls.length, 1);
    a.done(); b.done();
  },
  'a NAS that goes silent is noticed and reconnected': async () => {
    const { nas, c, done } = await client({});
    await until(() => c.data.lastRealtime && c.data.appsLoaded, 5000, 'data');
    nas.faults.silent = true;
    await until(() => c.status !== 'connected', 40000, 'noticing');
    nas.faults.silent = false;
    await until(() => c.status === 'connected' && c.data.lastRealtime, 35000, 'reconnecting');
    assert.ok(c.seen.includes('TrueNAS stopped answering'), c.seen.join());
    done();
  },
  'live stats that stop are not shown as live, and are asked for again': async () => {
    const { nas, c, done } = await client({});
    await until(() => c.data.lastRealtime, 5000, 'data');
    nas.faults.noLive = true;
    await until(() => c.data.lastRealtime === 0, 40000, 'noticing');
    nas.faults.noLive = false;
    await until(() => c.data.lastRealtime > 0, 5000, 'live again');
    assert.strictEqual(c.status, 'connected');
    assert.ok(nas.calls.filter((m) => m === 'core.subscribe').length >= 2);
    done();
  },
  'a username uses the new login; TrueNAS 28 without one asks for it': async () => {
    const a = await client({ noOldLogin: true }, { username: 'admin' });
    const b = await client({ noOldLogin: true });
    const w = await client({}, { username: 'someone' });
    await until(() => a.c.status === 'connected' && b.c.status === 'auth' && w.c.status === 'auth', 5000, 'logins');
    assert.deepStrictEqual([b.c.statusText, w.c.statusText], ['Add your username', 'Login rejected']);
    a.done(); b.done(); w.done();
  },
  'an untrusted certificate is refused before the API key is sent': async () => {
    const { nas, c, done } = await client({}, { allowSelfSigned: false });
    await until(() => c.status === 'error', 5000, 'error');
    assert.strictEqual(c.statusText, 'Certificate not trusted');
    assert.strictEqual(nas.calls.length, 0);
    done();
  },
  'pools show usable space, or raw space when that is unavailable': async () => {
    const u = { used: 3e12, free: 9e12 };
    const a = await client({ usable: { tank: u, fast: u, backup: u } });
    const b = await client({ noDatasets: true });
    await until(() => a.c.data.poolsLoaded && b.c.data.poolsLoaded, 5000, 'pools');
    const t = a.c.data.pools.find((p) => p.name === 'tank');
    assert.deepStrictEqual([t.size, t.allocated, t.free], [12e12, 3e12, 9e12]);
    assert.strictEqual(b.c.data.pools.find((p) => p.name === 'tank').size, 16 * 1024 ** 4);
    a.done(); b.done();
  },
  '"All ports" does not count bridge traffic twice': async () => {
    const { c, done } = await client({ extraIfaces: { br0: { link_state: 'LINK_STATE_UP', speed: 0, received_bytes_rate: 5e8, sent_bytes_rate: 5e8 } } });
    await until(() => c.data.lastRealtime, 5000, 'data');
    const last = (a) => a[a.length - 1];
    assert.deepStrictEqual(c.data.mainIfaces, ['enp3s0', 'enp4s0']);
    assert.strictEqual(last(c.data.hist.down['*']), c.data.ifaces.enp3s0.rx);
    assert.ok(c.data.ifaceNames.includes('br0'));
    done();
  },
  'the settings panel is told about a newer version when it asks': async () => {
    const http = require('http');
    const server = http.createServer((req, res) => res.end(JSON.stringify({ version: '99.0.0', sha256: 'a'.repeat(64), notes: 'Test notes' })));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const host = new FakeHost({ pluginDir: tempPluginCopy(BUILD), nodeBin: NODE, env: { TRUENAS_UPDATE_URL: `http://127.0.0.1:${server.address().port}/` } });
    await host.start();
    const key = host.addKey({ action: 'system', col: 0, row: 0 });
    host.openPI(key);
    const last = () => (host.piMessages[host.piMessages.length - 1] || {}).update || {};
    await until(() => last().current === require('../package.json').version && !last().available, 5000, 'the current version');
    host.send({ event: 'sendToPlugin', action: 'com.clarkyau.truenas.system', context: key, payload: { type: 'checkUpdate' } });
    await until(() => last().available === '99.0.0' && last().notes === 'Test notes' && last().status === 'idle', 5000, 'the new version');
    host.stop(); server.close();
  },
  'pools, alerts and apps are only asked for while a key shows them, and at once when one appears': async () => {
    const nas = await startNas();
    const host = new FakeHost({ pluginDir: tempPluginCopy(BUILD), nodeBin: NODE, globalSettings: { host: `127.0.0.1:${nas.port}`, apiKey: fakeNas.API_KEY, allowSelfSigned: true } });
    await host.start();
    host.addKey({ action: 'system', col: 0, row: 0 });
    await until(() => nas.calls.includes('system.info'), 8000, 'the connection');
    await wait(6000);
    const count = (m) => nas.calls.filter((c) => c === m).length;
    assert.deepStrictEqual(['pool.query', 'alert.list', 'app.query'].map(count), [0, 0, 0]);
    const key = host.addKey({ action: 'storage', col: 0, row: 1 });
    await until(() => /tank/i.test(host.images.get(key) || ''), 2000, 'the pool on the new key');
    assert.deepStrictEqual(['pool.query', 'alert.list', 'app.query'].map(count), [1, 0, 0]);
    assert.deepStrictEqual(host.problems, []);
    host.stop(); nas.close();
  },
  'a key is only sent again when its own part changed': async () => {
    const nas = await startNas();
    const host = new FakeHost({ pluginDir: tempPluginCopy(BUILD), nodeBin: NODE, globalSettings: { host: `127.0.0.1:${nas.port}`, apiKey: fakeNas.API_KEY, allowSelfSigned: true } });
    await host.start();
    const [cpu, up] = ['cpu', 'uptime'].map((show, i) => host.addKey({ action: 'system', col: i, row: 0, settings: { show } }));
    await until(() => /CPU/.test(host.images.get(cpu) || '') && !/Loading/.test(host.images.get(up) || 'Loading') && nas.calls.includes('system.info'), 8000, 'both keys');
    await wait(1500);
    const from = host.events.length;
    await wait(5000);
    const sent = (k) => host.events.slice(from).filter((e) => e.event === 'setImage' && e.context === k).length;
    assert.ok(sent(cpu) >= 3, 'CPU was sent ' + sent(cpu)); assert.ok(sent(up) <= 1, 'Uptime was sent ' + sent(up));
    assert.doesNotMatch(host.images.get(up), />CPU</);
    host.stop(); nas.close();
  },
  'a NAS that is off is logged and shown once, not on every retry, and comes back by itself': async () => {
    const lines = []; const add = (...a) => lines.push(a.join(' '));
    const { nas, c } = await client({}, {}, { info: add, warn: add, error: add });
    await until(() => c.status === 'connected', 5000, 'connected');
    nas.close(); await until(() => c.status === 'error', 5000, 'error');
    await until(() => c.statusText === 'Connection refused', 8000, 'the reason');
    const n = lines.length, seen = c.seen.length;
    await wait(9000); // at least one more retry
    assert.deepStrictEqual([lines.slice(n), c.seen.slice(seen)], [[], []]);
    const again = await fakeNas.start({ port: nas.port, iconPort: nas.port + 1, interval: 200 });
    await until(() => c.status === 'connected', 32000, 'connecting again');
    c.stop(); again.close();
  },
  'a request that keeps failing is logged once': async () => {
    const lines = []; const add = (...a) => lines.push(a.join(' '));
    const c = new TrueNAS({ info: add, warn: add, error: add });
    for (let i = 0; i < 5; i++) c.warn('Apps', 'Not authorized');
    c.warn('Apps', 'Other'); c.ok('Apps'); c.warn('Apps', 'Other');
    assert.deepStrictEqual(lines, ['Apps: Not authorized', 'Apps: Other', 'Apps: Other']);
  },
  'a quiet but healthy NAS is not mistaken for a dead one': async () => {
    const { nas, c, done } = await client({ noLive: true });
    c.wants = () => false; // no key needs polling
    await until(() => c.status === 'connected', 5000, 'connected');
    await wait(38000);
    assert.ok(!c.seen.includes('TrueNAS stopped answering'), c.seen.join());
    assert.strictEqual(nas.calls.filter((m) => /^auth/.test(m)).length, 1);
    done();
  },
  'the installer only closes the Stream Dock software and its plugins': async () => {
    const script = path.join(__dirname, 'installer-select.ps1');
    const out = require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { encoding: 'utf8' });
    assert.strictEqual(out.trim(), 'app: 1,2,3 | plugin: 11,12');
  },
  'alert codes become normal characters': async () => {
    assert.strictEqual(plainText('<b>Can&#x27;t</b> reach &quot;tank&quot;&nbsp;&#40;&lt;x&gt; &amp;lt;)'), 'Can\'t reach "tank" (<x> &lt;)');
    assert.strictEqual(plainText('&#x110000; &bogus; &#0;'), '&#x110000; &bogus; &#0;');
  },
};

(async () => {
  let failed = 0, passed = 0;
  await Promise.all(Object.entries(tests).filter(([n]) => !ONLY || n.includes(ONLY)).map(async ([name, fn]) => {
    try { await fn(); passed++; console.log('  ok   ' + name); }
    catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + String(e.stack || e).split('\n').slice(0, 4).join('\n       ')); }
  }));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

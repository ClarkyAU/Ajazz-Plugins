'use strict';
// For the tests: runs a copy of the built plugin with a pretend Ajazz software, Bambu cloud and printers. The printer
// feed goes through aedes, an MQTT server that has nothing to do with the plugin's own MQTT code.
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const Aedes = require('aedes');

const BUILT = path.join(__dirname, '..', 'dist', 'com.clarkyau.bambumonitor.sdPlugin');
const ID = 'com.clarkyau.bambumonitor.';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const v = check();
    if (v) return v;
  }
  return null;
}
const listen = (server, port = 0) => new Promise((done) => { server.listen(port, '127.0.0.1', () => done(server.address().port)); });

/**
 * account: what the software has saved. good: the token that the cloud and the feed accept. feedToken: only the feed's.
 * second: how long a second takes for the plugin's waiting times (0.05: 20 times faster).
 */
async function launch({ account = { region: 'global', token: 'OK', refreshToken: 'R', username: 'u_1' }, good = 'OK', feedToken = good, second = 1, cloudUp = true, api = {}, refuse = 0, profiles = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bambu-test-'));
  fs.cpSync(BUILT, path.join(root, 'plugin'), { recursive: true });
  for (const [file, content] of Object.entries({ 'none.txt': '', ...profiles })) {
    fs.mkdirSync(path.dirname(path.join(root, 'profiles', file)), { recursive: true });
    fs.writeFileSync(path.join(root, 'profiles', file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  const t = {
    root, account, good, feedToken, refuse, api,
    requests: [], commands: [], asked: 0, messages: [], images: new Map(), pictures: 0, refreshes: 0, saved: new Map(),
    printers: { A: { gcode_state: 'RUNNING', mc_percent: 5, mc_remaining_time: 60 }, B: { gcode_state: 'RUNNING' } }, // what they answer when asked for everything
    silent: false, answer: (c) => ({ command: c.command, sequence_id: c.sequence_id, result: 'success' }),
  };

  // ---- Bambu's cloud
  const cloud = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const name = req.url.split('/').pop(), reply = (status, data, headers) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(typeof data === 'string' ? data : JSON.stringify(data)); };
      t.requests.push({ name, headers: req.headers, body: body && JSON.parse(body) });
      const own = t.api[name] || t.api['*'];
      if (own) return own(reply, body && JSON.parse(body), req);
      if (name === 'refreshtoken') return reply(200, { accessToken: t.good, refreshToken: `R${++t.refreshes}` });
      if (req.headers.authorization !== `Bearer ${t.good}`) return reply(401, {});
      if (name === 'preference') return reply(200, { uid: 1 });
      if (name === 'bind') return reply(200, { devices: ['A', 'B'].map((id) => ({ dev_id: id, name: `Printer ${id}`, dev_product_name: 'H2D', online: true })) });
      reply(404, {});
    });
  });
  const cloudPort = await listen(cloud);
  if (!cloudUp) await new Promise((done) => cloud.close(done));
  t.startCloud = () => listen(cloud, cloudPort);

  // ---- the printers and their feed
  const broker = t.broker = await Aedes.createBroker({
    authenticate(client, user, password, done) {
      const code = t.refuse || (String(password) === t.feedToken && user === 'u_1' ? 0 : 5);
      done(code ? Object.assign(new Error('no'), { returnCode: code }) : null, !code);
    },
  });
  t.report = (id, print) => new Promise((done) => broker.publish({ topic: `device/${id}/report`, payload: Buffer.from(typeof print === 'string' ? print : JSON.stringify({ print })), qos: 0, retain: false }, done));
  t.subscribed = [];
  broker.on('subscribe', (list) => t.subscribed.push(...list.map((s) => `+${s.topic}`)));
  broker.on('unsubscribe', (list) => t.subscribed.push(...list.map((s) => `-${s}`)));
  broker.on('publish', ({ topic, payload }, client) => {
    if (!client) return;
    const id = topic.split('/')[1], msg = JSON.parse(payload), c = msg.print || msg.system;
    if (msg.pushing) {
      t.asked++;
      if (!t.silent) t.report(id, t.printers[id]);
    } else {
      t.commands.push({ to: id, section: Object.keys(msg)[0], ...c });
      const answer = t.answer(c);
      if (answer) broker.publish({ topic: `device/${id}/report`, payload: Buffer.from(JSON.stringify({ [Object.keys(msg)[0]]: answer })), qos: 0, retain: false }, () => {});
    }
  });
  const feed = net.createServer(broker.handle), feedPort = await listen(feed);
  t.sockets = new Set();
  const line = net.createServer((socket) => { // between the plugin and the feed; frozen: nothing comes through
    const other = net.connect(feedPort, '127.0.0.1');
    for (const [from, to] of [[socket, other], [other, socket]]) {
      t.sockets.add(from);
      from.on('data', (data) => { if (!t.frozen) to.write(data); }).on('error', () => {}).on('close', () => { t.sockets.delete(from); to.destroy(); });
    }
  });
  const linePort = await listen(line);

  // ---- the Ajazz software
  const software = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((done) => software.once('listening', done));
  let socket;
  const connected = new Promise((done) => software.on('connection', (s) => {
    socket = s;
    s.on('message', (raw) => {
      const m = JSON.parse(raw);
      t.messages.push(m);
      if (m.event === 'getGlobalSettings') t.tell({ event: 'didReceiveGlobalSettings', payload: { settings: t.account } });
      else if (m.event === 'setGlobalSettings') t.account = m.payload;
      else if (m.event === 'setSettings') t.saved.set(m.context, m.payload);
      else if (m.event === 'setImage') { t.pictures++; t.images.set(m.context, decodeURIComponent(m.payload.image)); }
      else if (m.event === 'sendToPropertyInspector') t.state = m.payload;
    });
    done();
  }));
  t.tell = (m) => socket.send(JSON.stringify(m));
  const kinds = new Map();
  t.add = (context, kind, settings = {}, col = 0, line = 0) => {
    const index = (4 - col) * 3 + line, column = index % 5, row = Math.floor(index / 5); // how the deck numbers its keys
    kinds.set(context, ID + kind);
    t.tell({ event: 'willAppear', action: ID + kind, context, device: 'deck', payload: { settings, coordinates: { column, row } } });
  };
  t.remove = (context) => t.tell({ event: 'willDisappear', action: kinds.get(context), context });
  t.press = (context) => t.tell({ event: 'keyUp', action: kinds.get(context), context });
  t.panel = (context, payload) => t.tell({ event: 'sendToPlugin', action: kinds.get(context), context, payload });
  t.count = (event, context) => t.messages.filter((m) => m.event === event && (!context || m.context === context)).length;
  /** The text on a key. */
  t.text = (context) => [...(t.images.get(context) || '').matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1]).join(' ');
  t.shows = (context, words, ms) => until(() => t.text(context).includes(words), ms);
  /** Whether a key blinks red now. */
  t.blinks = async (context) => {
    const before = t.count('setImage', context);
    await sleep(1700);
    return t.count('setImage', context) - before >= 2;
  };

  t.env = { BAMBU_DOCK_TEST_PROFILES: path.join(root, 'profiles'), BAMBU_DOCK_TEST_API: `http://127.0.0.1:${cloudPort}`, BAMBU_DOCK_TEST_MQTT: `mqtt://127.0.0.1:${linePort}`, BAMBU_DOCK_TEST_SECOND: String(second), AJAZZ_UPDATE_TEST_URL: 'http://127.0.0.1:9' };
  const plugin = t.process = spawn(process.env.NODE20 || process.execPath, [path.join(root, 'plugin', 'plugin', 'index.js'), '-port', software.address().port, '-pluginUUID', 'plugin', '-registerEvent', 'register', '-info', '{}'], {
    env: { ...process.env, ...t.env },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  t.log = () => fs.readFileSync(path.join(root, 'plugin', 'plugin.log'), 'utf8');
  t.logged = (words, ms) => until(() => t.log().includes(words), ms);
  t.stop = async () => {
    const ended = new Promise((done) => (plugin.exitCode === null ? plugin.once('exit', done) : done()));
    plugin.kill();
    await ended;
    software.close();
    cloud.close();
    line.close();
    feed.close();
    for (const s of t.sockets) s.destroy();
    broker.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  };
  await connected;
  return t;
}

module.exports = { launch, sleep, until };

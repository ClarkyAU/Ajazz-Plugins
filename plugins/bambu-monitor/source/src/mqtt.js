'use strict';
// The connection to Bambu's printer feed: the few parts of MQTT 3.1.1 it needs. Reconnects by itself every 10 seconds.
const { EventEmitter } = require('events');
const crypto = require('crypto');
const { lookup } = require('../updater/web');

const CONNECT = 0x10, CONNACK = 2, PUBLISH = 3, SUBSCRIBE = 0x82, SUBACK = 9, UNSUBSCRIBE = 0xa2, PINGREQ = 0xc0;
const REFUSED = ['', 'wrong version', 'client id refused', 'server unavailable', 'wrong name or password', 'not authorised'];
const SECOND = 1000 * (Number(process.env.BAMBU_DOCK_TEST_SECOND) || 1); // shorter in tests
const KEEPALIVE_S = 30, CONNECT_TIMEOUT_MS = 15 * SECOND, RECONNECT_MS = 10 * SECOND;

function text(str) {
  const bytes = Buffer.from(str), size = Buffer.alloc(2);
  size.writeUInt16BE(bytes.length);
  return Buffer.concat([size, bytes]);
}

function packet(type, ...parts) {
  const head = [type];
  let size = parts.reduce((sum, p) => sum + p.length, 0);
  do {
    head.push(size > 127 ? (size & 127) | 128 : size);
    size >>= 7;
  } while (size);
  return Buffer.concat([Buffer.from(head), ...parts]);
}

/** Cuts what comes in into packets: calls take(type and flags, content) for each. */
function reader(take) {
  let parts = [], have = 0, need = 2;
  return (data) => {
    parts.push(data);
    have += data.length;
    while (have >= need) {
      const buf = Buffer.concat(parts);
      let start = 1, size = 0, byte = 128; // the size: 7 bits in every byte, 128 means that more follow
      for (; byte > 127 && start < have; start++) {
        byte = buf[start];
        size += (byte & 127) * 128 ** (start - 1);
      }
      need = byte > 127 ? have + 1 : start + size;
      parts = [buf];
      if (have < need) return;
      const content = buf.subarray(start, need);
      parts = [buf.subarray(need)];
      have -= need;
      need = 2;
      take(buf[0], content);
    }
  };
}

/** Events: connect; offline (why); denied (sign-in refused, doesn't try again); message (topic, content). */
class Mqtt extends EventEmitter {
  /** url: mqtts://host:port, or mqtt:// for tests */
  constructor(url, username, password) {
    super();
    Object.assign(this, { url: new URL(url), username, password, connected: false, id: `bambu-dock-${crypto.randomBytes(6).toString('hex')}`, packetId: 0, waiting: new Map() });
    this.open();
  }

  open() {
    const { protocol, hostname: host, port } = this.url, secure = protocol === 'mqtts:';
    const socket = (this.socket = require(secure ? 'tls' : 'net').connect({ host, port, lookup, ...(secure && { servername: host }) }));
    let heard = true;
    this.timer = setTimeout(() => this.lost('no answer'), CONNECT_TIMEOUT_MS);
    this.pings = setInterval(() => {
      if (!heard) return this.lost('no answer');
      heard = false;
      this.write(packet(PINGREQ));
    }, KEEPALIVE_S * SECOND);
    socket.on(secure ? 'secureConnect' : 'connect', () => {
      // protocol 4, with name and password, no old session
      this.write(packet(CONNECT, text('MQTT'), Buffer.from([4, 0xc2, 0, KEEPALIVE_S]), text(this.id), text(this.username), text(this.password)));
    });
    const read = reader((type, content) => { if (this.socket === socket) this.take(type, content); });
    socket.on('data', (data) => { heard = true; read(data); });
    socket.on('error', (e) => { if (this.socket === socket) this.lost(e.message); });
    socket.on('close', () => { if (this.socket === socket) this.lost('connection closed'); });
  }

  take(type, content) {
    if (type >> 4 === PUBLISH) {
      const start = 2 + content.readUInt16BE(0);
      this.emit('message', content.toString('utf8', 2, start), content.subarray(start));
    } else if (type >> 4 === SUBACK) {
      const id = content.readUInt16BE(0), done = this.waiting.get(id);
      this.waiting.delete(id);
      if (done) done(content[2] < 128);
    } else if (type >> 4 === CONNACK) {
      const code = content[1];
      if (code === 4 || code === 5) {
        this.end();
        this.emit('denied');
      } else if (code) this.lost(REFUSED[code] || `refused (${code})`);
      else {
        clearTimeout(this.timer);
        this.connected = true;
        this.emit('connect');
      }
    }
  }

  lost(why) {
    this.end();
    this.timer = setTimeout(() => this.open(), RECONNECT_MS);
    this.emit('offline', why);
  }

  /** Close the connection for good. */
  end() {
    clearTimeout(this.timer);
    clearInterval(this.pings);
    this.connected = false;
    this.waiting.clear();
    if (this.socket) this.socket.destroy();
    this.socket = null;
  }

  write(data) {
    this.socket.write(data);
  }

  nextId() {
    this.packetId = this.packetId % 65535 + 1;
    const id = Buffer.alloc(2);
    id.writeUInt16BE(this.packetId);
    return id;
  }

  /** done(whether the server accepts it) */
  subscribe(topic, done) {
    const id = this.nextId();
    this.waiting.set(this.packetId, done);
    this.write(packet(SUBSCRIBE, id, text(topic), Buffer.from([0])));
  }
  unsubscribe(topic) {
    this.write(packet(UNSUBSCRIBE, this.nextId(), text(topic)));
  }
  publish(topic, content) {
    this.write(packet(PUBLISH << 4, text(topic), Buffer.from(content)));
  }
}

module.exports = { Mqtt, SECOND, reader, packet, text };

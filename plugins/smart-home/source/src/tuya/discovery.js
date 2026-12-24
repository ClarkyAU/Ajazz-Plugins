'use strict';
// Finds Tuya devices on the home network: it listens for the broadcasts they send every few seconds, asks protocol 3.5
// devices to send one, and can look for the Tuya port on every address (for when Windows Firewall blocks broadcasts).
const dgram = require('dgram');
const net = require('net');
const os = require('os');
const { decodeBroadcast, discoveryRequest } = require('./protocol');
const { log } = require('../log');

// Protocol 3.1, 3.3 and 3.4, 3.5. Tests use other ports, because an installed plugin listens on these.
const PORTS = (process.env.SMARTHOME_TEST_UDP || '6666,6667,7000').split(',').map(Number);

class Discovery {
  constructor(onFound) {
    this.onFound = onFound; // ({ id, ip, version })
    this.sockets = [];
  }

  /** Listen until stop(). ask: also ask 3.5 devices to say where they are. */
  start(ask) {
    this.ask = ask;
    if (this.sockets.length) return;
    this.sockets = PORTS.map((port) => {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('message', (msg, from) => this.onMessage(msg, from));
      s.on('error', (e) => {
        log(`discovery: can't listen on UDP ${port}: ${e.message}`);
        s.close();
        s.ready = false;
      });
      s.bind(port, () => { s.setBroadcast(true); s.ready = true; });
      return s;
    });
    const started = Date.now();
    const tick = () => {
      if (this.ask) this.sendRequests();
      this.timer = setTimeout(tick, Date.now() - started < 120000 ? 6000 : 60000);
    };
    this.timer = setTimeout(tick, 200);
  }

  stop() {
    clearTimeout(this.timer);
    for (const s of this.sockets) if (s.ready !== false) s.close();
    this.sockets = [];
  }

  onMessage(msg, from) {
    const info = decodeBroadcast(msg);
    if (!info || info.from === 'app') return;
    const id = info.gwId || info.devId || info.id;
    if (id) this.onFound({ id, ip: info.ip || from.address, version: String(info.version || '') });
  }

  sendRequests() {
    const s = this.sockets.find((x) => x.ready);
    if (s) for (const { address, broadcast } of localNetworks()) s.send(discoveryRequest(address), PORTS[2], broadcast, () => {}); // an error here means: no network now
  }

  /** The addresses in the local /24 networks that listen on TCP 6668. */
  async scan() {
    const queue = process.env.TUYA_SCAN_HOSTS ? process.env.TUYA_SCAN_HOSTS.split(',') : localNetworks().flatMap((n) => n.hosts);
    const found = [];
    const worker = async () => {
      for (let host; (host = queue.shift()); ) if (await portOpen(host, 6668)) found.push(host);
    };
    await Promise.all(Array.from({ length: 48 }, worker));
    log(`discovery: network scan found port 6668 open on ${found.join(', ') || 'nothing'}`);
    return found;
  }
}

function portOpen(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (open) => { s.destroy(); resolve(open); };
    s.setTimeout(700, () => done(false));
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}

function localNetworks() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map(({ address, netmask }) => {
      const own = address.split('.').map(Number), mask = netmask.split('.').map(Number);
      const hosts = [];
      for (let i = 1; i < 255; i++) if (i !== own[3]) hosts.push([...own.slice(0, 3), i].join('.'));
      return { address, broadcast: own.map((p, i) => p | (~mask[i] & 255)).join('.'), hosts };
    });
}

module.exports = { Discovery };

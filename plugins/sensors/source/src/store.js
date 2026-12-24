"use strict";
// The latest readings, and 10 minutes of history for the graphs.

const HIST = 600; // one value a second

class Ring {
  constructor() {
    this.a = new Float64Array(HIST);
    this.at = -1; // number of the last sample
  }
  push(v, now) {
    for (let i = Math.max(this.at + 1, now - HIST + 1); i < now; i++) this.a[i % HIST] = NaN; // missed
    this.a[now % HIST] = fin(v) ? v : NaN;
    this.at = now;
  }
  // the last `count` values, oldest first
  last(count, now) {
    return Array.from({ length: count }, (_, k) => {
      const i = now - count + 1 + k;
      return i >= 0 && i <= this.at && i > this.at - HIST ? this.a[i % HIST] : NaN;
    });
  }
}

const fin = Number.isFinite;
const sum = (list, key) => list.reduce((a, x) => a + (x[key] || 0), 0);
const biggest = (list, score) => (list.length ? list.reduce((a, b) => (score(b) > score(a) ? b : a)) : null);

// ------------------------------------------------------------------ the processor's temperature and power
const CPUISH = /\b(cpu|processor|ryzen|threadripper|epyc|core i\d|core ultra|xeon|intel core|amd cpu|intelcpu|amdcpu|celeron|pentium|athlon|snapdragon)\b/i;
const GPUISH = /\b(gpu|radeon|geforce|rtx|gtx|arc|nvidia|graphics)\b/i;
const CPU_TEMP_PREFS = [
  /^cpu package$/i,
  /^package$/i,
  /^cpu \(tctl\/tdie\)$/i,
  /^core \(tctl\/tdie\)$/i,
  /tctl\/tdie|^tdie$|^tctl$/i,
  /^cpu die \(average\)$/i,
  /^core max$/i,
  /^core average$/i,
  /^cpu( temperature)?$/i,
  /^cpu cores?$/i,
  /cpu/i,
];
const CPU_POWER_PREFS = [/^cpu package power$/i, /^package$/i, /^cpu package$/i, /^cpu ppt$/i, /^package power$/i, /^cpu power$/i, /package/i, /cpu/i];

// Every sensor app has its own names, so take the one that comes first in the list.
function pickCpuSensor(sensors, type, prefs) {
  let best = null;
  let bestScore = Infinity;
  for (const s of sensors) {
    if (s.type !== type || GPUISH.test(s.hw) || /gpu/i.test(s.name)) continue;
    const cpuHw = CPUISH.test(s.hw);
    if (!cpuHw && !/^cpu/i.test(s.name)) continue;
    const idx = prefs.findIndex((re) => re.test(s.name));
    if (idx < 0) continue;
    // prefer the processor's own sensor over the motherboard's "CPU", and the first processor
    const score = idx * 10 + (cpuHw ? 0 : 5) + (/#1|\/1\//.test(s.hw + s.id) ? 1 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

// Sensor ids start with where they come from.
const SOURCES = { hwi: "HWiNFO", lhm: "LibreHardwareMonitor", ohm: "OpenHardwareMonitor", amd: "AMD driver" };
const sourceName = (id) => SOURCES[id.split(":")[0]] || "";

// ------------------------------------------------------------------ store
class Store {
  constructor() {
    this.info = null; // the processor and the graphics cards
    this.cur = { cpu: {}, mem: {}, disks: [], vols: [], nets: [], sys: {}, bat: null, top: {} };
    this.gpus = []; // what they are and their latest readings
    this.adapters = [];
    this.samples = 0;
    this.hist = new Map();
    this.sensors = new Map(); // id -> {id, hw, name, type, unit, v, seen}
    this.sensorList = []; // what vitals.exe calls them, in the order of its values
    this.cpuTemp = null; // { c, src }
    this.cpuPower = null; // { w }
    this.nvidia = null; // nvidia-smi, when the driver's library does not work
    this.source = "auto"; // Setup key: auto | lhm | hwinfo | none
    this.apps = {}; // sensor apps that are running: lhm, hwinfo, ohm
  }

  // Which sensors the Setup key's choice allows. The AMD driver's always count.
  setSource(source) {
    this.source = source;
    this.newSensors = true;
  }
  allowed(id) {
    if (id.startsWith("amd:")) return true;
    return this.source === "auto" || (this.source === "lhm" && id.startsWith("lhm:")) || (this.source === "hwinfo" && id.startsWith("hwi:"));
  }

  addSensors(list, values) {
    const now = Date.now();
    list.forEach((r, i) => {
      const v = values ? values[i] : r.v;
      if (!fin(v)) return;
      const known = this.sensors.get(r.id);
      if (known) {
        known.v = v;
        known.seen = now;
      } else {
        this.sensors.set(r.id, { ...r, v, seen: now });
        this.newSensors = true;
      }
    });
  }

  record(key, v) {
    let h = this.hist.get(key);
    if (!h) this.hist.set(key, (h = new Ring()));
    h.push(v, this.samples);
  }
  series(key, count) {
    if (!this.hist.has(key)) this.hist.set(key, new Ring()); // a sensor: only those on a key are remembered
    return this.hist.get(key).last(count, this.samples);
  }

  setInfo(info) {
    this.info = info;
    this.gpus = info.gpus;
    // Automatic: the dedicated card with the most memory, else the first one
    const dedicated = info.gpus.filter((g) => !g.integrated);
    this.mainGpu = (biggest(dedicated.length ? dedicated : info.gpus, (g) => g.dedTotal || 0) || {}).id;
  }

  add(s) {
    this.samples++;
    const cur = this.cur;
    if (s.cpu) cur.cpu = { cores: cur.cpu.cores, ...s.cpu };
    if (s.mem) cur.mem = s.mem;
    if (s.disks) cur.disks = s.disks;
    if (s.procs) cur.sys = s.procs;
    if (s.top) cur.top = s.top;
    if (s.apps) this.apps = s.apps;
    cur.bat = s.bat || null;
    cur.at = Date.now();
    if (s.net) {
      cur.nets = this.adapters.map((a) => ({ ...a, rx: (s.net[a.id] || [0])[0], tx: (s.net[a.id] || [0, 0])[1] }));
      this.autoNet = this.pickNet();
    }
    if (s.gpus && this.info) {
      this.gpus = this.info.gpus.map((g) => ({ ...g, ...s.gpus.find((x) => x.id === g.id) }));
      this.addNvidiaSmi();
    }
    if (s.values) this.addSensors(this.sensorList, s.values);
    for (const [id, r] of this.sensors)
      if (cur.at - r.seen > 15000) {
        this.sensors.delete(id);
        this.newSensors = true;
      }
    if (this.newSensors) {
      this.newSensors = false;
      const usable = this.usableSensors();
      this.tempSensor = pickCpuSensor(usable, "temp", CPU_TEMP_PREFS);
      this.powerSensor = pickCpuSensor(usable, "power", CPU_POWER_PREFS);
    }
    const t = this.tempSensor;
    const p = this.powerSensor;
    this.cpuTemp = t && t.v > 0 && t.v < 130 ? { c: t.v, src: sourceName(t.id) } : s.therm ? { c: s.therm, src: "Windows" } : null;
    this.cpuPower = p && p.v >= 0 && p.v < 1000 ? { w: p.v } : null;
    this.remember(!!s.gpus);
  }

  addNvidiaSmi() {
    const cards = this.gpus.filter((g) => g.vendor === "nvidia");
    for (const g of cards) {
      const d = this.nvidia && (this.nvidia.get(g.bus) || (cards.length === 1 && this.nvidia.any()));
      if (!d) continue;
      for (const k of ["temp", "power", "powerLimit", "fanPct", "clock", "memClock"]) if (d[k] != null) g[k] = d[k];
      if (d.temp != null) g.src = "nvidia";
      if (d.power != null && d.powerLimit) g.powerPct = (d.power / d.powerLimit) * 100;
    }
  }

  memPct() {
    const m = this.cur.mem;
    return m.total ? ((m.total - m.avail) / m.total) * 100 : null;
  }

  // A card's own memory. Integrated graphics use the PC's, plus the small part set aside for them.
  gpuMem(g) {
    const integrated = g.integrated || !(g.dedTotal > 1.1 * 1073741824);
    if (!integrated) return { used: g.ded, total: g.dedTotal, integrated };
    return { used: g.shr + (g.ded || 0), total: (g.shrTotal || 0) + (g.dedTotal || 0) || null, integrated };
  }

  remember(gpusToo) {
    const c = this.cur;
    this.record("cpu", c.cpu.load);
    this.record("cpuTemp", this.cpuTemp && this.cpuTemp.c);
    this.record("cpuPower", this.cpuPower && this.cpuPower.w);
    this.record("mem", this.memPct());
    for (const g of gpusToo ? this.gpus : []) {
      const m = this.gpuMem(g);
      this.record("gpu:" + g.id, g.util);
      this.record("vram:" + g.id, (m.used / m.total) * 100);
      this.record("gpower:" + g.id, g.power);
    }
    for (const d of [...c.disks, this.diskFor("*")]) {
      if (!d) continue;
      this.record(`disk:${d.id}:rd`, d.rd);
      this.record(`disk:${d.id}:wr`, d.wr);
    }
    for (const n of [...c.nets, this.netFor("*")]) {
      this.record(`net:${n.id}:rx`, n.rx);
      this.record(`net:${n.id}:tx`, n.tx);
    }
    for (const [key, ring] of this.hist) {
      if (key.startsWith("sensor:")) ring.push((this.sensors.get(key.slice(7)) || {}).v, this.samples);
      else if (this.samples - ring.at > HIST) this.hist.delete(key); // gone: a drive, an adapter
    }
  }

  // ---------------------------------------------------------------- lookups used by keys
  gpu(id) {
    return this.gpus.find((g) => g.id === id) || this.gpus.find((g) => g.id === this.mainGpu) || null;
  }
  gpuLabel(g) {
    return g.integrated && this.gpus.some((x) => !x.integrated) ? "iGPU" : "GPU";
  }

  // Automatic = the Windows drive.
  driveId(sel) {
    return (sel || process.env.SystemDrive || "C:").toUpperCase();
  }
  // Physical disks are called "0 C: D:"
  diskFor(sel) {
    const id = this.driveId(sel);
    const list = this.cur.disks;
    if (id === "*") return list.length ? { id, act: Math.max(...list.map((d) => d.act || 0)), rd: sum(list, "rd"), wr: sum(list, "wr") } : null;
    return list.find((d) => d.id.toUpperCase().split(" ").includes(id)) || null;
  }
  volFor(sel) {
    const id = this.driveId(sel);
    if (id !== "*") return this.cur.vols.find((v) => v.id.toUpperCase() === id) || null;
    const list = this.cur.vols.filter((v) => v.kind === "Fixed");
    return list.length ? { id, total: sum(list, "total"), free: sum(list, "free") } : null;
  }

  // Automatic adapter: the connected, non-virtual adapter with a gateway, and of two of those the busiest.
  pickNet() {
    const list = this.cur.nets.filter((n) => n.up);
    const score = (n) => (n.gw ? 4 : 0) + (n.virt ? 0 : 2) + (/Ethernet|Wireless80211/.test(n.kind) ? 1 : 0);
    const top = Math.max(...list.map(score));
    const best = list.filter((n) => score(n) === top);
    return best.length > 1 ? biggest(best, (n) => this.series(`net:${n.id}:rx`, 30).reduce((a, v) => a + (v || 0), 0)) : best[0] || null;
  }
  netFor(sel) {
    if (!sel) return this.autoNet;
    if (sel !== "*") return this.cur.nets.find((x) => x.id === sel) || { id: sel, name: "Adapter", up: false, rx: 0, tx: 0 };
    const list = this.cur.nets.filter((n) => n.up && !n.virt);
    return {
      id: "*",
      name: "All adapters",
      up: list.length > 0,
      rx: sum(list, "rx"),
      tx: sum(list, "tx"),
      speed: Math.max(0, ...list.map((n) => (n.speed < 4e11 ? n.speed : 0))),
      ip: (list.find((n) => n.gw && n.ip) || list[0] || {}).ip || "",
    };
  }

  usableSensors() {
    return [...this.sensors.values()].filter((s) => this.allowed(s.id));
  }
  sensor(id) {
    return (this.allowed(id) && this.sensors.get(id)) || null;
  }
  countFrom(source) {
    let n = 0;
    for (const id of this.sensors.keys()) if (id.startsWith(source)) n++;
    return n;
  }
}

module.exports = { Store, HIST, pickCpuSensor, CPU_TEMP_PREFS, sourceName };

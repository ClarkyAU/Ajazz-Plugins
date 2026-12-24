"use strict";
// Draws every key. A group is a rectangle of neighbouring keys of the same action; each key in it gets a role (what it
// shows), from its "Shows" setting or from its position. Neighbouring keys with the same spanning role (graph, cores)
// share one graphic, and each draws its own part of it.

const os = require("os");
const S = require("./svg");
const { buildGroups } = require("./layout");
const { C, K, text, rich, fit, fitSize, rect, circle, meter, spark, icon, header, textWidth } = S;

const GAP = 28; // the part of a graphic that is hidden between two keys
const PITCH = K + GAP;
const BIG = 52;
const SUB = 20;

// What each key type can show. The first entry is used for a single key on its own.
const ACTIONS = {
  cpu: { shows: ["load", "temp", "clock", "power", "cores", "graph", "top"], order: ["load", "temp", "clock", "power", "top"], span: ["graph", "cores"] },
  memory: { shows: ["used", "amount", "avail", "commit", "graph", "top"], order: ["used", "amount", "commit", "top"], span: ["graph"] },
  gpu: { shows: ["load", "temp", "hot", "vram", "power", "fan", "clock", "graph"], order: ["load", "temp", "vram", "power", "clock", "fan", "hot"], span: ["graph"] },
  disk: { shows: ["activity", "read", "write", "rw", "space", "free", "graph"], order: ["activity", "read", "write", "space", "free"], span: ["graph"] },
  network: { shows: ["both", "down", "up", "link", "ip", "graph"], order: ["down", "up", "link", "ip"], span: ["graph"] },
  system: { shows: ["summary", "uptime", "battery", "procs", "graph"], order: ["summary", "uptime", "battery", "procs"], span: ["graph"] },
  sensor: { shows: ["value", "graph"], order: ["value"], span: ["graph"] },
  setup: { shows: ["status"], order: ["status"], span: [] },
};

const fin = Number.isFinite;
const pct = (v) => (fin(v) ? String(Math.round(v)) : "--");

// ------------------------------------------------------------------ building blocks
function bigValue(y, value, unit, { fill = C.text, size = BIG } = {}) {
  const segs = (s) => [{ t: value, size: s, weight: 700 }, unit && { t: unit, size: Math.max(19, Math.round(s * 0.5)), gap: 3, weight: 600, fill: C.muted }];
  while (size > 30 && S.richWidth(segs(size)) > 130) size -= 2;
  const parts = segs(size);
  if (!unit || unit === "%") return rich(72, y, parts, { anchor: "middle", fill });
  // One text element with a tspan for the unit: the software measures it, so the gap stays the same whatever the font.
  return `<text x="72" y="${S.r(y)}" font-family="${S.FONT}" font-size="${size}" font-weight="700" fill="${fill}" text-anchor="middle">${S.esc(value)}<tspan dx="3" font-size="${parts[1].size}" font-weight="600" fill="${C.muted}">${S.esc(unit)}</tspan></text>`;
}

// header + big number + (meter | sub text | mini graph)
function stat({ label, icon: iconName, accent, right, rightColor, value, unit, valueColor, sub, meter: level = null, meterColor = accent, spark: values, sparkColor = accent, sparkMax }) {
  const line = level == null && values;
  let out = header(label, iconName, accent, right, rightColor) + bigValue(sub ? (level != null || line ? 84 : 92) : line ? 92 : 98, value, unit, { fill: valueColor });
  if (level != null) out += meter(14, sub ? 96 : 112, 116, sub ? 11 : 15, level, meterColor);
  if (sub) out += text(72, line ? 112 : 132, fit(sub, SUB, 134, true), { size: SUB, fill: C.muted, anchor: "middle" });
  if (line) out += spark(10, sub ? 118 : 108, 124, sub ? 18 : 28, values, sparkColor, { max: sparkMax, fillOpacity: 0.22, sw: 2.5 });
  return out;
}

// The words of a message on lines that fit; what does not fit any more is cut off.
function wrapWords(str, size, width, maxLines) {
  const words = str.split(/\s+/).filter(Boolean);
  const lines = [];
  while (words.length && lines.length < maxLines) {
    let line = words.shift();
    while (words.length && textWidth(line + " " + words[0], size, true) <= width) line += " " + words.shift();
    if (words.length && lines.length === maxLines - 1) line += " " + words.join(" ");
    lines.push(fit(line, size, width, true));
  }
  return lines;
}

// A key with an icon and a short message (no data, no sensor, ...).
function message(iconName, color, title, sub) {
  let out = icon(iconName, 50, 14, 44, color, 2.2);
  const lines = wrapWords(title, 21, 132, sub ? 1 : 2);
  const y0 = sub ? 88 : lines.length > 1 ? 86 : 98;
  lines.forEach((l, i) => (out += text(72, y0 + i * 25, l, { size: 21, weight: 700, anchor: "middle" })));
  if (sub) out += text(72, 118, fit(sub, SUB, 134, true), { size: SUB, fill: C.muted, anchor: "middle" });
  return out;
}

// All keys while there is nothing to show yet, or vitals.exe does not run. The message is on the first key of a group.
function statusKey(first, failed, title, sub) {
  if (!first) return icon("pulse", 50, 50, 44, C.track, 2.2);
  return failed ? message("warn", C.warn, title, sub) : message("refresh", C.cpu, title, sub);
}

// At most n points, each the average of the values around it. NaN = a gap.
function resample(values, n) {
  const step = values.length / n;
  if (step <= 1) return values;
  return Array.from({ length: n }, (_, i) => {
    const part = values.slice(Math.floor(i * step), Math.floor((i + 1) * step)).filter(fin);
    return part.reduce((a, v) => a + v, 0) / part.length;
  });
}

function sparkFor(ctx, key) {
  return resample(ctx.store.series(key, 60), 30);
}

const tempUnit = (st) => (st.tempUnit === "F" ? "F" : "C");

// ------------------------------------------------------------------ CPU
function cpuCell(role, ctx, st) {
  const s = ctx.store;
  const cpu = s.cur.cpu;
  const t = s.cpuTemp;
  const tf = t ? S.fmtTemp(t.c, tempUnit(st)) : null;
  switch (role) {
    case "load": {
      const f = fin(cpu.load) ? cpu.load / 100 : 0;
      const col = S.usageColor(f, C.cpu);
      return stat({ label: "CPU", icon: "cpu", accent: C.cpu, right: tf ? tf.short : "", rightColor: t ? S.tempColor(t.c) : C.muted, value: pct(cpu.load), unit: "%", valueColor: col === C.cpu ? C.text : col, meter: f, meterColor: col });
    }
    case "temp": {
      if (!t) return needSetup("thermo", ctx);
      return stat({ label: "TEMP", icon: "cpu", accent: C.cpu, value: tf.value, unit: tf.unit, valueColor: t.c >= 80 ? S.tempColor(t.c) : C.text, meter: t.c / 100, meterColor: S.tempColor(t.c) });
    }
    case "clock": {
      const m = S.fmtMhz(cpu.mhz);
      if (!m) return message("gauge", C.dim, "No clock", "speed yet");
      const base = S.fmtMhz(s.info && s.info.cpu.baseMhz);
      return stat({ label: "CLOCK", icon: "cpu", accent: C.cpu, value: m.value, unit: m.unit, sub: base ? `Base ${Number(base.value).toFixed(1)} ${base.unit}` : "", spark: sparkFor(ctx, "cpu"), sparkMax: 100 });
    }
    case "power": {
      const p = s.cpuPower;
      if (!p) return needSetup("bolt", ctx);
      return stat({ label: "POWER", icon: "cpu", accent: C.power, value: String(Math.round(p.w)), unit: "W", spark: sparkFor(ctx, "cpuPower"), sparkColor: C.power });
    }
    case "top":
      return topCell(ctx, "cpu");
    default:
      return "";
  }
}

const APP_NAMES = {
  msedge: "Edge", chrome: "Chrome", firefox: "Firefox", explorer: "Explorer", svchost: "Services", dwm: "Desktop", MsMpEng: "Defender",
  System: "System", Registry: "Registry", "Memory Compression": "Memory comp.", steam: "Steam", steamwebhelper: "Steam", discord: "Discord",
  Code: "VS Code", spotify: "Spotify", Spotify: "Spotify", obs64: "OBS", powershell: "PowerShell", node: "Node", Teams: "Teams", "ms-teams": "Teams",
  OUTLOOK: "Outlook", WINWORD: "Word", EXCEL: "Excel", POWERPNT: "PowerPoint", vmmem: "Virtual machine", vmmemWSL: "WSL", Taskmgr: "Task Manager",
  SearchHost: "Search", StartMenuExperienceHost: "Start menu", audiodg: "Audio", csrss: "Windows", "Stream Dock AJAZZ Global": "Stream Dock",
};
function appName(n) {
  if (APP_NAMES[n]) return APP_NAMES[n];
  const known = Object.keys(APP_NAMES).find((k) => k.toLowerCase() === n.toLowerCase());
  return known ? APP_NAMES[known] : n.charAt(0).toUpperCase() + n.slice(1);
}

function topCell(ctx, kind) {
  const top = ctx.store.cur.top[kind];
  let out = header("TOP", kind === "cpu" ? "cpu" : "ram", kind === "cpu" ? C.cpu : C.mem);
  if (!top) return out + text(72, 96, "Loading…", { size: 21, fill: C.muted, anchor: "middle" });
  const label = appName(top[0]);
  const size = fitSize(label, 28, 130, true);
  out += text(72, 78, fit(label, size, 132, true), { size, weight: 700, anchor: "middle" });
  const amount = kind === "cpu" ? { value: pct(top[1]), unit: "%" } : S.fmtBytes(top[1]);
  return out + bigValue(128, amount.value, amount.unit, { size: 42 });
}

// The load of every core as bars, spread evenly over the keys. k: which of the n keys this is.
function coresPart(k, n, ctx) {
  const cores = ctx.store.cur.cpu.cores || [];
  if (!cores.length) return k ? "" : message("bars", C.dim, "Loading…");
  const from = Math.floor((k * cores.length) / n);
  const own = cores.slice(from, Math.floor(((k + 1) * cores.length) / n));
  let out = "";
  if (k === 0) out = header("CORES", "cpu", C.cpu, [{ t: pct(Math.max(...cores)), weight: 700 }, { t: "%", fill: C.muted, size: 20 }], C.text); // the busiest
  else if (own.length) out = text(12, 31, own.length === 1 ? `CORE ${from + 1}` : `${from + 1}–${from + own.length}`, { size: SUB, fill: C.muted, weight: 700 });
  const gap = own.length > 24 ? 1.2 : own.length > 12 ? 2 : 4;
  const w = (124 - gap * (own.length - 1)) / own.length;
  const rx = Math.min(2, w / 2);
  own.forEach((v, i) => {
    const x = 10 + i * (w + gap);
    const f = v / 100;
    out += rect(x, 44, w, 90, C.track, rx);
    if (f > 0.01) out += rect(x, 44 + 90 * (1 - f), w, 90 * f, S.usageColor(f, C.cpu), rx);
  });
  return out;
}

// ------------------------------------------------------------------ memory
function memCell(role, ctx) {
  const m = ctx.store.cur.mem;
  if (!m.total) return message("ram", C.dim, "Loading…");
  const used = m.total - m.avail;
  const f = used / m.total;
  const tot = S.fmtBytes(m.total, 0);
  switch (role) {
    case "used": {
      const col = S.usageColor(f, C.mem);
      return stat({ label: "RAM", icon: "ram", accent: C.mem, right: `${tot.value} ${tot.unit}`, value: pct(f * 100), unit: "%", valueColor: col === C.mem ? C.text : col, meter: f, meterColor: col });
    }
    case "amount": {
      const u = S.fmtBytes(used, used >= 10 * 1073741824 ? 1 : 2);
      return stat({ label: "USED", icon: "ram", accent: C.mem, value: u.value, unit: u.unit, sub: `of ${tot.value} ${tot.unit}`, meter: f, meterColor: S.usageColor(f, C.mem) });
    }
    case "avail": {
      const a = S.fmtBytes(m.avail, m.avail >= 10 * 1073741824 ? 1 : 2);
      return stat({ label: "FREE", icon: "ram", accent: C.mem, value: a.value, unit: a.unit, sub: `of ${tot.value} ${tot.unit}`, meter: 1 - f, meterColor: C.mem });
    }
    case "commit": {
      const cf = m.commitLimit ? m.commit / m.commitLimit : 0;
      const c1 = S.fmtBytes(m.commit, 0);
      const c2 = S.fmtBytes(m.commitLimit, 0);
      return stat({ label: "COMMIT", icon: "ram", accent: C.mem, value: pct(cf * 100), unit: "%", sub: `${c1.value} / ${c2.value} ${c2.unit}`, meter: cf, meterColor: S.usageColor(cf, C.mem) });
    }
    case "top":
      return topCell(ctx, "mem");
    default:
      return "";
  }
}

// ------------------------------------------------------------------ GPU
const gpuAccent = (g) => C[g.vendor] || C.gpu;

function gpuCell(role, ctx, st) {
  const s = ctx.store;
  const g = s.gpu(st.gpu);
  if (!g) return message("gpu", C.dim, s.info ? "No GPU found" : "Loading…");
  const acc = gpuAccent(g);
  const label = s.gpuLabel(g);
  const unit = tempUnit(st);
  const tf = S.fmtTemp(g.temp, unit);
  const noSensor = (what) => message("gpu", C.dim, `No ${what}`, "from this GPU");
  switch (role) {
    case "load": {
      const f = fin(g.util) ? g.util / 100 : 0;
      const col = S.usageColor(f, acc);
      return stat({ label, icon: "gpu", accent: acc, right: tf ? tf.short : "", rightColor: S.tempColor(g.temp, { warm: 75, hot: 90 }), value: pct(g.util), unit: "%", valueColor: col === acc ? C.text : col, meter: f, meterColor: col });
    }
    case "temp": {
      if (!tf) return noSensor("temperature");
      const col = S.tempColor(g.temp, { warm: 75, hot: 90 });
      return stat({ label: "TEMP", icon: "gpu", accent: acc, right: label === "iGPU" ? "iGPU" : "", value: tf.value, unit: tf.unit, valueColor: g.temp >= 83 ? col : C.text, meter: g.temp / 100, meterColor: col });
    }
    case "hot": {
      const hf = S.fmtTemp(g.hot, unit);
      if (!hf) return noSensor("hot spot");
      const col = S.tempColor(g.hot, { warm: 85, hot: 100 });
      return stat({ label: "HOT SPOT", icon: "gpu", accent: acc, value: hf.value, unit: hf.unit, valueColor: g.hot >= 95 ? col : C.text, meter: g.hot / 110, meterColor: col });
    }
    case "vram": {
      const m = s.gpuMem(g);
      if (!fin(m.used)) return noSensor("memory data");
      const u = S.fmtBytes(m.used, m.used >= 10 * 1073741824 ? 1 : 2);
      const t = m.total ? S.fmtBytes(m.total, 0) : null;
      const f = m.total ? m.used / m.total : null;
      return stat({ label: m.integrated ? "SHARED" : "VRAM", icon: "gpu", accent: acc, value: u.value, unit: u.unit, sub: t ? `of ${t.value} ${t.unit}` : "", meter: f, meterColor: S.usageColor(f || 0, acc) });
    }
    case "power": {
      if (!fin(g.power) && !fin(g.powerPct)) return noSensor("power data");
      if (!fin(g.power)) return stat({ label: "POWER", icon: "gpu", accent: C.power, value: pct(g.powerPct), unit: "%", meter: g.powerPct / 100, meterColor: C.power, sub: "of max" });
      const lim = fin(g.powerLimit) ? g.powerLimit : null;
      return stat({ label: "POWER", icon: "gpu", accent: C.power, value: String(Math.round(g.power)), unit: "W", sub: lim ? `of ${Math.round(lim)} W` : "", meter: lim ? g.power / lim : null, meterColor: C.power, spark: lim ? null : sparkFor(ctx, "gpower:" + g.id), sparkColor: C.power });
    }
    case "fan": {
      if (fin(g.fan) && g.fan > 0) return stat({ label: "FAN", icon: "gpu", accent: C.fan, value: String(Math.round(g.fan)), unit: "rpm", meter: fin(g.fanPct) ? g.fanPct / 100 : null, meterColor: C.fan });
      if (fin(g.fanPct)) return stat({ label: "FAN", icon: "gpu", accent: C.fan, value: pct(g.fanPct), unit: "%", meter: g.fanPct / 100, meterColor: C.fan });
      if (fin(g.fan)) return stat({ label: "FAN", icon: "gpu", accent: C.fan, value: "0", unit: "rpm", sub: "Fans stopped" });
      return noSensor("fan data");
    }
    case "clock": {
      const m = S.fmtMhz(g.clock);
      if (!m) return noSensor("clock data");
      const mm = S.fmtMhz(g.memClock);
      return stat({ label: "CLOCK", icon: "gpu", accent: acc, value: m.value, unit: m.unit, sub: mm ? `Mem ${mm.unit === "GHz" ? Number(mm.value).toFixed(1) : mm.value} ${mm.unit}` : "" });
    }
    default:
      return "";
  }
}

// ------------------------------------------------------------------ disks
function rateValue(label, iconName, col, bytes, bits, sparkVals, right) {
  const rr = S.fmtRate(bytes, bits);
  return stat({ label, icon: iconName, accent: col, right, value: rr.value, unit: "", sub: rr.unit, spark: sparkVals, sparkColor: col });
}

function compactRates(a, b, sparkA, sparkB, bits) {
  const ra = S.fmtRate(a, bits);
  const rb = S.fmtRate(b, bits);
  const row = (yy, ic, col, rr) => {
    let o = icon(ic, 6, yy - 25, 26, col, 3);
    const vs = fitSize(rr.value, 36, 54, true, 24);
    o += rich(38, yy, [{ t: rr.value, size: vs, weight: 700 }, { t: rr.unit, size: 19, fill: C.muted, gap: 3 }], { size: 36 });
    return o;
  };
  let out = row(40, "down", C.down, ra) + row(84, "up", C.up, rb);
  const peak = Math.max(1, ...sparkA.filter(fin), ...sparkB.filter(fin)) * 1.1;
  out += spark(8, 98, 128, 38, sparkA, C.down, { max: peak, sw: 2.5, fillOpacity: 0.25 });
  out += spark(8, 98, 128, 38, sparkB, C.up, { max: peak, sw: 2.2, fillOpacity: 0.06 });
  return out;
}

function diskCell(role, ctx, st) {
  const s = ctx.store;
  const id = s.driveId(st.drive);
  const tag = id === "*" ? "ALL" : id;
  const bits = st.diskUnits === "bits";
  if (role === "space" || role === "free") {
    const v = s.volFor(st.drive);
    if (!v) return message("disk", C.dim, s.samples ? "Drive not found" : "Loading…", s.samples ? tag : "");
    const f = v.total ? (v.total - v.free) / v.total : 0;
    if (role === "space") {
      const col = S.usageColor(f, C.disk);
      return stat({ label: "SPACE", icon: "disk", accent: C.disk, right: tag, value: pct(f * 100), unit: "%", valueColor: col === C.disk ? C.text : col, meter: f, meterColor: col });
    }
    const fr = S.fmtBytes(v.free);
    const tt = S.fmtBytes(v.total, 0);
    return stat({ label: "FREE", icon: "disk", accent: C.disk, right: tag, value: fr.value, unit: fr.unit, sub: `of ${tt.value} ${tt.unit}`, meter: 1 - f, meterColor: S.usageColor(f, C.disk) });
  }
  const d = s.diskFor(st.drive);
  if (!d) return message("disk", C.dim, s.samples ? "Disk not found" : "Loading…", s.samples ? tag : "");
  const past = (what) => sparkFor(ctx, `disk:${d.id}:${what}`);
  switch (role) {
    case "activity": {
      const f = fin(d.act) ? d.act / 100 : 0;
      return stat({ label: "DISK", icon: "disk", accent: C.disk, right: tag, value: pct(d.act), unit: "%", meter: f, meterColor: S.usageColor(f, C.disk) });
    }
    case "read":
      return rateValue("READ", "disk", C.down, d.rd, bits, past("rd"), tag);
    case "write":
      return rateValue("WRITE", "disk", C.up, d.wr, bits, past("wr"), tag);
    case "rw":
      return compactRates(d.rd, d.wr, past("rd"), past("wr"), bits);
    default:
      return "";
  }
}

// ------------------------------------------------------------------ network
function netCell(role, ctx, st) {
  const s = ctx.store;
  const n = s.netFor(st.adapter);
  const bits = st.netUnits !== "bytes";
  if (!n) return message("net", C.dim, s.samples ? "Not connected" : "Loading…");
  const past = (what) => sparkFor(ctx, `net:${n.id}:${what}`);
  switch (role) {
    case "down":
      return rateValue("DOWN", "down", C.down, n.rx, bits, past("rx"));
    case "up":
      return rateValue("UP", "up", C.up, n.tx, bits, past("tx"));
    case "both":
      return compactRates(n.rx, n.tx, past("rx"), past("tx"), bits);
    case "link": {
      let out = header("LINK", "link", C.down);
      const size = fitSize(n.name, 28, 130, true);
      out += text(72, 84, fit(n.name, size, 132, true), { size, weight: 700, anchor: "middle" });
      const sp = n.speed > 0 && n.speed < 4e11 ? n.speed : 0;
      const spT = sp >= 1e9 ? `${S.trimZeros((sp / 1e9).toFixed(1))} Gb/s` : sp > 0 ? `${Math.round(sp / 1e6)} Mb/s` : "Connected";
      const t = n.up ? spT : "Disconnected";
      const tw = textWidth(t, SUB, true);
      out += circle(72 - tw / 2 - 6, 121, 5.5, n.up ? C.good : C.bad);
      out += text(79, 128, fit(t, SUB, 118, true), { size: SUB, fill: C.muted, anchor: "middle" });
      return out;
    }
    case "ip": {
      let out = header("IP", "pin", C.down);
      if (!n.ip) return out + text(72, 96, n.up ? "No IPv4" : "Disconnected", { size: 21, fill: C.muted, anchor: "middle" });
      const parts = n.ip.split(".");
      const l1 = parts.slice(0, 2).join(".") + ".";
      const l2 = parts.slice(2).join(".");
      const size = Math.min(fitSize(l1, 34, 128, true, 20), fitSize(l2, 34, 128, true, 20));
      out += text(72, 84, l1, { size, weight: 700, anchor: "middle" });
      out += text(72, 84 + size + 6, l2, { size, weight: 700, anchor: "middle" });
      return out;
    }
    default:
      return "";
  }
}

// ------------------------------------------------------------------ system
function systemCell(role, ctx) {
  const s = ctx.store;
  switch (role) {
    case "summary": {
      const g = s.gpu();
      const rows = [["CPU", s.cur.cpu.load, C.cpu], ["RAM", s.memPct(), C.mem], g ? [s.gpuLabel(g), g.util, gpuAccent(g)] : ["DISK", (s.diskFor() || {}).act, C.disk]];
      let out = "";
      rows.forEach(([lab, v, col], i) => {
        const y = 30 + i * 44;
        const f = fin(v) ? v / 100 : 0;
        out += text(12, y, lab, { size: SUB, fill: C.muted, weight: 700 });
        out += rich(132, y, [{ t: pct(v), weight: 700 }, { t: "%", fill: C.muted, size: 19 }], { anchor: "end", size: 22 });
        out += S.bar(12, y + 7, 120, 7, f, S.usageColor(f, col));
      });
      return out;
    }
    case "uptime": {
      const u = S.fmtDuration(os.uptime());
      return stat({ label: "UPTIME", icon: "clock", accent: C.sys, value: u.value, unit: u.unit, sub: u.extra || "since start" });
    }
    case "battery": {
      const b = s.cur.bat;
      if (!b) return message("plug", C.dim, s.samples ? "No battery" : "Loading…", s.samples ? "Mains power" : "");
      const f = b.pct / 100;
      const col = b.pct <= 15 ? C.bad : b.pct <= 30 ? C.warn : C.good;
      let sub = b.charging ? "Charging" : b.ac ? "Plugged in" : "On battery";
      if (!b.ac && fin(b.secs) && b.secs > 0) {
        const minutes = Math.floor(b.secs / 60);
        sub = minutes < 60 ? `${minutes} min left` : `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
      }
      return stat({ label: "BATTERY", icon: "battery", accent: col, value: pct(b.pct), unit: "%", meter: f, meterColor: col, sub });
    }
    case "procs": {
      const { procs, threads } = s.cur.sys;
      return stat({ label: "PROCS", icon: "layers", accent: C.sys, value: pct(procs), unit: "", sub: threads ? `${threads.toLocaleString("en-US")} threads` : "" });
    }
    default:
      return "";
  }
}

// ------------------------------------------------------------------ sensor (HWiNFO / LibreHardwareMonitor)
const SENSOR_ICON = { temp: "thermo", fan: "fan", volt: "volt", power: "bolt", clock: "gauge", usage: "bars", current: "bolt" };
const SENSOR_COLOR = { temp: C.good, fan: C.fan, volt: C.volt, power: C.power, clock: C.cpu, usage: C.sys, current: C.power };

function sensorValue(sn, st) {
  if (sn.type === "temp" || /°C|^C$/.test(sn.unit)) return S.fmtTemp(sn.v, tempUnit(st));
  const abs = Math.abs(sn.v);
  if (sn.type === "clock" && /MHz/i.test(sn.unit) && abs >= 1000) return { value: (sn.v / 1000).toFixed(2), unit: "GHz" };
  return { value: S.trimZeros(sn.v.toFixed(sn.type === "fan" || abs >= 100 ? 0 : abs >= 10 ? 1 : 2)), unit: sn.unit };
}

function sensorCell(role, ctx, st) {
  const s = ctx.store;
  if (!st.sensor) {
    if (!s.usableSensors().length) return needSetup("sensor", ctx);
    return message("sensor", C.sensor, "Pick sensor", "in settings");
  }
  const sn = s.sensor(st.sensor);
  if (!sn) return s.usableSensors().length ? message("sensor", C.dim, "Sensor gone", "See settings") : needSetup("sensor", ctx);
  const v = sensorValue(sn, st);
  const col = sn.type === "temp" ? S.tempColor(sn.v) : SENSOR_COLOR[sn.type] || C.sensor;
  const ofHundred = sn.type === "temp" || sn.unit === "%";
  return stat({
    label: st.label || sn.name,
    icon: SENSOR_ICON[sn.type] || "sensor",
    accent: col,
    value: v.value,
    unit: v.unit,
    valueColor: sn.type === "temp" && sn.v >= 80 ? col : C.text,
    meter: ofHundred ? sn.v / 100 : null,
    sub: shortHw(sn.hw),
    spark: ofHundred ? null : sparkFor(ctx, "sensor:" + sn.id),
  });
}

function shortHw(hw) {
  return hw
    .replace(/^(CPU|GPU|Memory|Drive|S\.M\.A\.R\.T\.)\s*\[#\d+\]:\s*/i, "")
    .replace(/:\s*(DTS|Enhanced|Performance Limit Reasons|C-State Residency)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------------------------------------------ graphs
// What a graph shows: its lines [values, colour, options] and legends [colour, label, value, unit, icon], or something
// else instead. reg: the rectangle of keys it covers.
function graphOf(action, reg, st, ctx) {
  const s = ctx.store;
  const seconds = [60, 120, 300, 600].includes(Number(st.graphTime)) ? Number(st.graphTime) : 120;
  const points = Math.max(12, Math.round((reg.w * PITCH - GAP) / 4));
  const past = (key) => resample(s.series(key, seconds), points);
  const peak = (floor, ...lines) => Math.max(floor, ...lines.flat().filter(fin));
  switch (action) {
    case "cpu": {
      const lines = [[past("cpu"), C.cpu, { fillOpacity: 0.25, max: 100 }]];
      const legends = [[C.cpu, "CPU", pct(s.cur.cpu.load), "%"]];
      if (s.cpuTemp) {
        const t = S.fmtTemp(s.cpuTemp.c, tempUnit(st));
        lines.push([past("cpuTemp"), C.warn, { fillOpacity: 0, max: 100, sw: 2.5 }]);
        legends.push([C.warn, "TEMP", t.value, t.unit]);
      }
      return { lines, legends };
    }
    case "memory": {
      const m = s.cur.mem;
      const u = S.fmtBytes(m.total - m.avail, 1);
      return { lines: [[past("mem"), C.mem, { fillOpacity: 0.25, max: 100 }]], legends: [[C.mem, "RAM", pct(s.memPct()), "%"], ...(m.total ? [[C.mem, "", u.value, u.unit]] : [])] };
    }
    case "gpu": {
      const g = s.gpu(st.gpu);
      if (!g) return { instead: gpuCell("load", ctx, st) };
      const m = s.gpuMem(g);
      return {
        lines: [[past("vram:" + g.id), C.mem, { fillOpacity: 0, max: 100, sw: 2.5 }], [past("gpu:" + g.id), gpuAccent(g), { fillOpacity: 0.25, max: 100 }]],
        legends: [[gpuAccent(g), s.gpuLabel(g), pct(g.util), "%"], [C.mem, m.integrated ? "MEM" : "VRAM", pct((m.used / m.total) * 100), "%"]],
      };
    }
    case "disk": {
      const d = s.diskFor(st.drive) || {};
      const rd = past(`disk:${d.id}:rd`);
      const wr = past(`disk:${d.id}:wr`);
      const max = peak(1024 * 1024, rd, wr) * 1.1;
      const [r, w] = [d.rd, d.wr].map((v) => S.fmtRate(v, st.diskUnits === "bits"));
      return { lines: [[rd, C.down, { fillOpacity: 0.25, max }], [wr, C.up, { fillOpacity: 0.08, max, sw: 2.5 }]], legends: [[C.down, "R", r.value, r.unit], [C.up, "W", w.value, w.unit]] };
    }
    case "network": {
      const n = s.netFor(st.adapter) || s.netFor("*");
      const rx = past(`net:${n.id}:rx`);
      const tx = past(`net:${n.id}:tx`);
      const max = peak(16 * 1024, rx, tx) * 1.1;
      const [r, t] = [n.rx, n.tx].map((v) => S.fmtRate(v, st.netUnits !== "bytes"));
      return { lines: [[rx, C.down, { fillOpacity: 0.25, max }], [tx, C.up, { fillOpacity: 0.08, max, sw: 2.5 }]], legends: [[C.down, "", r.value, r.unit, "down"], [C.up, "", t.value, t.unit, "up"]] };
    }
    case "system": {
      const g = s.gpu();
      const lines = [[past("mem"), C.mem, { fillOpacity: 0, max: 100, sw: 2.5 }]];
      const legends = [[C.cpu, "CPU", pct(s.cur.cpu.load), "%"], [C.mem, "RAM", pct(s.memPct()), "%"]];
      if (g) {
        lines.push([past("gpu:" + g.id), gpuAccent(g), { fillOpacity: 0, max: 100, sw: 2.5 }]);
        legends.push([gpuAccent(g), s.gpuLabel(g), pct(g.util), "%"]);
      }
      lines.push([past("cpu"), C.cpu, { fillOpacity: 0.2, max: 100 }]);
      return { lines, legends };
    }
    default: {
      const sn = st.sensor && s.sensor(st.sensor);
      if (!sn) return { instead: sensorCell("value", ctx, st) };
      const col = sn.type === "temp" ? S.tempColor(sn.v) : SENSOR_COLOR[sn.type] || C.sensor;
      const v = sensorValue(sn, st);
      const values = past("sensor:" + sn.id);
      const max = sn.unit === "%" ? 100 : sn.type === "temp" ? peak(100, values) : peak(1e-6, values) * 1.15;
      const min = sn.unit === "%" || sn.type === "temp" ? 0 : Math.min(0, ...values.filter(fin));
      return { lines: [[values, col, { fillOpacity: 0.22, max, min, sw: 3 }]], legends: [[col, "", v.value, v.unit, SENSOR_ICON[sn.type] || "sensor"], ...(reg.w > 1 ? [[C.muted, "", fit(st.label || sn.name, 20, 100, true), ""]] : [])] };
    }
  }
}

function legend(y, color, label, value, unit, iconName) {
  const segs = (size) => [label && { t: label + " ", fill: C.muted, size: Math.max(19, size - 2), weight: 700 }, { t: value, weight: 700, size }, unit && { t: unit, fill: C.muted, size: Math.max(19, size - 3), gap: unit === "%" ? 1 : 3 }].filter(Boolean);
  let size = 22;
  while (size > 19 && S.richWidth(segs(size)) > 106) size--;
  return (iconName ? icon(iconName, 8, y + 12, 22, color, 3) : circle(18, y + 24, 6.5, color)) + rich(32, y + 32, segs(size), { size });
}

// One key's part of a graph: the key dx to the right and dy down in the rectangle.
function graphPart(graph, reg, dx, dy) {
  if (graph.instead) return dx || dy ? "" : graph.instead;
  // One legend for each key along the top, in two rows if there are more legends. A graph of one row keeps its height for the lines.
  const legends = graph.legends.slice(0, reg.w * (reg.h === 1 && reg.w > 1 ? 1 : 2));
  const rows = Math.ceil(legends.length / reg.w);
  let out = "";
  if (!dy) legends.forEach((lg, i) => { if (i % reg.w === dx) out += legend(Math.floor(i / reg.w) * 30, ...lg); });
  const x = 10 - dx * PITCH;
  const y = 16 + rows * 30 - dy * PITCH;
  const w = reg.w * PITCH - GAP - 20;
  const h = reg.h * PITCH - GAP - 26 - rows * 30;
  const across = (at, height, color) => (at > -height && at < K ? rect(x, at, w, height, color) : "");
  out += across(y + h, 2, C.line) + across(y + h / 2, 1, C.grid);
  for (const [values, color, options] of graph.lines) out += spark(x, y, w, h, values, color, { sw: 3.5, ...options });
  return out;
}

// ------------------------------------------------------------------ what each key shows
function available(action, role, ctx, st) {
  const s = ctx.store;
  if (action === "cpu") {
    if (role === "temp") return !!s.cpuTemp;
    if (role === "power") return !!s.cpuPower;
    if (role === "clock") return fin(s.cur.cpu.mhz);
  }
  if (action === "gpu") {
    const g = s.gpu(st.gpu);
    if (!g) return role === "load";
    if (role === "power" || role === "fan") return fin(g[role]) || fin(g[role + "Pct"]);
    if (role === "temp" || role === "hot" || role === "clock") return fin(g[role]);
  }
  return role !== "battery" || !!s.cur.bat;
}

// Automatic: single values first, then a graph over the other keys.
function autoRole(c, i, action, { w, h }, order) {
  if (w * h === 1) return ACTIONS[action].shows[0];
  if (w === 1 || h === 1) {
    const n = w * h;
    return (i < (n >= 5 ? 3 : n >= 3 ? 2 : n) && order[i]) || "graph";
  }
  if (c.dy === 0) return order[c.dx] || "graph";
  return action === "cpu" && h >= 3 && c.dy === h - 1 ? "cores" : "graph";
}

// A key that needs a sensor app: point the user at the Setup key.
function needSetup(iconName, ctx) {
  const st = ctx.setup();
  if (ctx.loading) return message(iconName, C.dim, "Loading…");
  if (st.source === "none") return message(iconName, C.dim, "No sensor", "Built-in only");
  return message(iconName, C.sensor, st.hasKey ? "Finish the Setup key" : "Add the Setup key");
}

// The Setup key: which sensor app is used and whether it is working.
function setupCell(role, ctx) {
  const { level, word, name, detail } = ctx.setup();
  const col = { ok: C.good, warn: C.warn, busy: C.cpu, bad: C.bad }[level] || C.muted;
  const size = fitSize(word, 24, 112, true);
  let out = header("SETUP", "sliders", col);
  out += circle(64 - Math.min(112, textWidth(word, size, true)) / 2, 76, 6, col);
  out += text(79, 84, fit(word, size, 116, true), { size, weight: 700, anchor: "middle" });
  if (name) out += text(72, 110, fit(name, fitSize(name, 22, 132, true), 132, true), { size: fitSize(name, 22, 132, true), weight: 700, anchor: "middle" });
  if (detail) out += text(72, 134, fit(detail, SUB, 134, true), { size: SUB, fill: C.muted, anchor: "middle" });
  return out;
}

const CELL = { setup: setupCell, cpu: cpuCell, memory: memCell, gpu: gpuCell, disk: diskCell, network: netCell, system: systemCell, sensor: sensorCell };

// Draws a group of keys [{context, dx, dy, settings}]. Gives [{context, role, content}].
function renderGroup(action, grp, ctx) {
  const def = ACTIONS[action];
  const order = def.order.filter((r) => available(action, r, ctx, grp.keys[0].settings));
  const cells = grp.keys.map((c, i) => ({ ...c, role: def.shows.includes(c.settings.show) ? c.settings.show : autoRole(c, i, action, grp, order) }));
  for (const c of cells) if (!def.span.includes(c.role)) c.content = CELL[action](c.role, ctx, c.settings);
  // neighbours with the same spanning role share one graphic
  const shared = cells.filter((c) => def.span.includes(c.role)).map((c) => ({ ...c, device: "", col: c.dx, row: c.dy, joinKey: c.role }));
  for (const reg of buildGroups(shared)) {
    const own = reg.keys.map((k) => cells.find((c) => c.context === k.context));
    const graph = own[0].role === "graph" && graphOf(action, reg, own[0].settings, ctx);
    reg.keys.forEach((k, i) => (own[i].content = graph ? graphPart(graph, reg, k.dx, k.dy) : coresPart(i, own.length, ctx)));
  }
  return cells;
}

module.exports = { renderGroup, statusKey, resample };

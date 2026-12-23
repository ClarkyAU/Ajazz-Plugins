"use strict";
var { K, PITCH, buildGroups, groupSize } = require("./layout");
var S = require("./svg");
var schema = require("./schema");
var { stageText, activeSlot, otherNozzleSlots, alertState, SPEEDS } = require("./printer-state");
var { C, SIZE, text, rich, fit, fitSize, wrap, rect, circle, bar, icon, textWidth, mix } = S;
var W = 128;
function fmtDuration(min) {
  if (min === null || min === void 0 || min < 0 || Number.isNaN(min)) return "\u2013";
  min = Math.round(min);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}
function clockParts(date, pref) {
  const h = date.getHours(), m = String(date.getMinutes()).padStart(2, "0");
  let use24 = pref === "24";
  if (pref !== "12" && pref !== "24") {
    try {
      use24 = !/[ap]\.?m/i.test(date.toLocaleTimeString([], { hour: "numeric" }));
    } catch {
      use24 = false;
    }
  }
  if (use24) return { time: `${String(h).padStart(2, "0")}:${m}`, suffix: "" };
  return { time: `${h % 12 || 12}:${m}`, suffix: h < 12 ? "am" : "pm" };
}
var toUnit = (c, unit) => c === null || c === void 0 ? null : Math.round(unit === "F" ? c * 9 / 5 + 32 : c);
var OFFLINE_AFTER_MS = 2 * 60 * 1e3;
var isPrinting = (st) => ["RUNNING", "PREPARE", "PAUSE", "SLICING"].includes(st.gcodeState);
var isOffline = (st) => st.cloudOnline === false && (!isPrinting(st) || Date.now() - (st.heardAt || 0) > OFFLINE_AFTER_MS);
var isActive = (st) => isPrinting(st) && !isOffline(st);
function stateInfo(st, acc) {
  if (isOffline(st)) return { word: "Offline", color: C.dim };
  if (!st.gotReport) return { word: "Waiting", color: C.muted };
  const map = {
    RUNNING: { word: "Printing", color: acc },
    PREPARE: { word: "Preparing", color: C.blue },
    SLICING: { word: "Slicing", color: C.blue },
    PAUSE: { word: "Paused", color: C.amber },
    FINISH: { word: "Finished", color: acc },
    FAILED: { word: "Failed", color: C.red },
    IDLE: { word: "Idle", color: C.muted }
  };
  return map[st.gcodeState] || { word: "Idle", color: C.muted };
}
var progressColor = (st, acc) => st.gcodeState === "PAUSE" ? C.amber : st.gcodeState === "FAILED" ? C.red : acc;
var VIEW = { title: true, sub: true };
function header(x, y, label, iconName, iconColor, labelColor = C.muted) {
  if (!VIEW.title) return "";
  const lab = String(label || "").toUpperCase();
  let lx = x + 10;
  let out = "";
  if (iconName && textWidth(lab, SIZE.LABEL) <= 134 - 40) {
    out += icon(iconName, x + 9, y + 11, 23, iconColor, 2.4);
    lx = x + 39;
  }
  return out + text(lx, y + 31, fit(lab, SIZE.LABEL, x + 136 - lx), { size: SIZE.LABEL, fill: labelColor, anchor: "start" });
}
function bigValue(x, y, value, unit, { fill = C.text, size = SIZE.BIG, maxW = W } = {}) {
  let s = size;
  const segs = (sz) => [{ t: String(value), size: sz }, unit ? { t: unit, size: Math.max(SIZE.MIN, Math.round(sz * 0.5)), gap: unit === "%" ? 2 : 3, fill: C.muted, weight: 600 } : null];
  while (s > 26 && S.richWidth(segs(s)) > maxW) s -= 2;
  return rich(x, y, segs(s), { anchor: "middle", fill });
}
function sub(x, y, str, fill = C.muted) {
  if (!str || !VIEW.sub) return "";
  const s = fitSize(str, SIZE.SUB, W + 8);
  return text(x, y, fit(str, s, W + 8), { size: s, fill, weight: 600 });
}
function message(x, y, iconName, color, title, detail) {
  let out = icon(iconName, x + 50, y + 14, 44, color, 2.2);
  let size = 22, lines = [];
  for (size of [22, 21, 20, 19]) {
    lines = wrap(title, size, 134, detail ? 1 : 2);
    if (!lines.some((l) => l.endsWith("\u2026") && !String(title).endsWith(l.slice(-3)))) break;
  }
  const y0 = detail ? 88 : lines.length > 1 ? 86 : 98;
  lines.forEach((l, i) => {
    out += text(x + 72, y + y0 + i * 26, l, { size });
  });
  if (detail) out += sub(x + 72, y + 120, detail);
  return out;
}
function alertOverlay(x, y) {
  return rect(x, y, K, K, C.red, { opacity: 0.22 }) + rect(x + 4, y + 4, K - 8, K - 8, "none", { rx: 10, stroke: C.red, sw: 8 });
}
function inUseOutline(x, y, acc) {
  return rect(x + 3.5, y + 3.5, K - 7, K - 7, "none", { rx: 11, stroke: acc, sw: 7 });
}
function flashBanner(x, y, f, acc) {
  if (!f) return "";
  const color = f.kind === "ok" ? acc : f.kind === "warn" ? C.amber : C.red;
  const lines = wrap(f.text, 20, 130, 2);
  const h = 16 + lines.length * 24;
  let out = rect(x, y + K - h, K, h, C.bg, { opacity: 0.94 }) + rect(x, y + K - h, K, 4, color);
  lines.forEach((l, i) => {
    out += text(x + 72, y + K - h + 27 + i * 24, l, { size: 20, fill: color });
  });
  return out;
}
var PRINT = {
  status(x, y, st, o, c) {
    const info = stateInfo(st, c.acc);
    let out = header(x, y, "Printer", "printer", info.color);
    const s = fitSize(info.word, 32, W);
    out += text(x + 72, y + 86, fit(info.word, s, W), { size: s, fill: info.color });
    let detail = "";
    if (st.hmsCount) detail = `${st.hmsCount} alert${st.hmsCount > 1 ? "s" : ""}`;
    else if (isActive(st)) detail = stageText(st) || st.name;
    else detail = st.name;
    out += sub(x + 72, y + 124, detail, st.hmsCount ? C.amber : C.muted);
    return out;
  },
  progress(x, y, st, o, c) {
    let out = header(x, y, "Progress", "progress", c.acc);
    if (!isActive(st) && st.gcodeState !== "FINISH") return out + idleWord(x, y, st, c);
    const pct = isActive(st) ? st.percent ?? 0 : 100;
    const withBar = schema.flag(o, "showBar", "progress", "print");
    out += bigValue(x + 72, y + (withBar ? 92 : 100), pct, "%");
    if (withBar) out += bar(x + 12, y + 110, 120, 12, pct / 100, progressColor(st, c.acc));
    return out;
  },
  time(x, y, st, o, c) {
    let out = header(x, y, st.gcodeState === "PAUSE" ? "Paused" : "Time left", "clock", c.acc, st.gcodeState === "PAUSE" ? C.amber : C.muted);
    if (!isActive(st)) return out + idleWord(x, y, st, c);
    const withBar = schema.flag(o, "showBar", "time", "print");
    out += bigValue(x + 72, y + (withBar ? 92 : 100), fmtDuration(st.remainingMin), "");
    if (withBar) out += bar(x + 12, y + 110, 120, 12, (st.percent ?? 0) / 100, progressColor(st, c.acc));
    return out;
  },
  finish(x, y, st, o, c) {
    let out = header(x, y, "Finish", "flag", c.acc);
    if (!isActive(st) || st.remainingMin === null) return out + idleWord(x, y, st, c);
    const eta = new Date(c.now.getTime() + st.remainingMin * 6e4);
    const p = clockParts(eta, o.clock);
    out += bigValue(x + 72, y + 94, p.time, "");
    const day = eta.toDateString() === c.now.toDateString() ? "" : eta.toLocaleDateString([], { weekday: "short" });
    out += sub(x + 72, y + 128, [p.suffix, day].filter(Boolean).join(" \xB7 "));
    return out;
  },
  elapsed(x, y, st, o, c) {
    let out = header(x, y, "Elapsed", "hourglass", c.acc);
    if (!isActive(st)) return out + idleWord(x, y, st, c);
    let v = "\u2013";
    if (st.startedAt) v = fmtDuration(Math.max(0, (c.now.getTime() - st.startedAt) / 6e4));
    else if (st.percent > 0 && st.percent < 100 && st.remainingMin > 0) v = `~${fmtDuration(st.remainingMin * st.percent / (100 - st.percent))}`;
    return out + bigValue(x + 72, y + 98, v, "");
  },
  layer(x, y, st, o, c) {
    let out = header(x, y, "Layer", "layers", c.acc);
    if (!isActive(st) || !st.totalLayers) return out + idleWord(x, y, st, c);
    out += bigValue(x + 72, y + 92, st.layer ?? 0, "");
    out += sub(x + 72, y + 126, `of ${st.totalLayers}`);
    return out;
  },
  job(x, y, st, o, c) {
    let out = header(x, y, "Job", "file", c.acc);
    const job = String(st.jobName || "").replace(/\.(gcode|3mf)$/i, "").replace(/_+/g, " ").trim();
    if (!job || st.gcodeState === "IDLE") return out + idleWord(x, y, st, c);
    const lines = wrap(job, 22, W, 3);
    const y0 = lines.length === 1 ? 92 : lines.length === 2 ? 80 : 68;
    lines.forEach((l, i) => {
      out += text(x + 72, y + y0 + i * 27, l, { size: 22 });
    });
    return out;
  },
  speed(x, y, st, o, c) {
    let out = header(x, y, "Speed", "gauge", c.acc);
    if (!isActive(st) || !st.speedLevel) return out + idleWord(x, y, st, c);
    const color = { 1: C.blue, 2: c.acc, 3: C.amber, 4: C.red }[st.speedLevel] || C.text;
    const name = SPEEDS[st.speedLevel] || "\u2013";
    const s = fitSize(name, 32, W);
    out += text(x + 72, y + 88, name, { size: s, fill: color });
    if (st.speedPct) out += rich(x + 72, y + 124, [{ t: String(st.speedPct), size: 22, weight: 600, fill: C.muted }, { t: "%", size: 22, gap: 2, fill: C.muted }], { anchor: "middle" });
    return out;
  },
  alerts(x, y, st, o, c) {
    const a = alertState(st, "any");
    const color = !a ? c.acc : a.reason === "paused" ? C.amber : C.red;
    let out = header(x, y, "Alerts", a ? "warn" : "check", color);
    if (!a) return out + icon("check", x + 47, y + 46, 50, c.acc, 2.4) + text(x + 72, y + 128, "All clear", { size: 22, fill: c.acc });
    const title = { alert: st.hmsCount > 1 ? `${st.hmsCount} alerts` : "Alert", error: "Error", failed: "Failed", paused: "Paused" }[a.reason];
    out += text(x + 72, y + 72, fit(title, 30, W), { size: 30, fill: color });
    let detail = "";
    if (st.hmsCount) detail = st.hmsAlerts[0].text;
    else if (a.reason === "paused") detail = stageText(st) || "Paused";
    else if (a.reason === "failed") detail = "Print failed";
    else detail = "Print error";
    wrap(detail, 20, W, 2).forEach((l, i) => {
      out += text(x + 72, y + 102 + i * 24, l, { size: 20, fill: C.text, weight: 600 });
    });
    return out;
  }
};
function idleWord(x, y, st, c) {
  const info = stateInfo(st, c.acc);
  const s = fitSize(info.word, 30, W);
  return text(x + 72, y + 96, info.word, { size: s, fill: info.color });
}
var SENSOR = {
  nozzle: { label: "Nozzle", icon: "nozzle", color: C.nozzle, scale: 300 },
  nozzle2: { label: "Nozzle L", icon: "nozzle", color: C.nozzle2, scale: 300 },
  bed: { label: "Bed", icon: "bed", color: C.bed, scale: 120 },
  chamber: { label: "Chamber", icon: "box", color: C.chamber, scale: 65 }
};
function tempCell(sensor, x, y, st, o, c) {
  const def = SENSOR[sensor] || SENSOR.nozzle;
  const dual = st.nozzle2.cur !== null;
  const label = sensor === "nozzle" && dual ? "Nozzle R" : def.label;
  const t = st[sensor] || { cur: null, target: null };
  let out = "";
  if (t.cur === null || t.cur === void 0) {
    return header(x, y, label, def.icon, def.color) + text(x + 72, y + 96, "\u2013", { size: 50, fill: C.dim });
  }
  const target = t.target || 0;
  const warn = o.warnAbove === "" ? NaN : Number(o.warnAbove), alarm = o.alertAbove === "" ? NaN : Number(o.alertAbove);
  const level = !Number.isNaN(alarm) && t.cur >= alarm ? "alert" : !Number.isNaN(warn) && t.cur >= warn ? "warn" : null;
  if (level) out += rect(x, y, K, K, level === "alert" ? C.red : C.amber, { opacity: level === "alert" ? 0.28 : 0.18 });
  out += header(x, y, label, def.icon, def.color);
  const heating = target > 0 && t.cur < target - 3;
  const cooling = target > 0 && t.cur > target + 5;
  let color = target <= 0 ? C.muted : heating ? C.amber : cooling ? C.blue : c.acc;
  if (level === "warn") color = C.amber;
  if (level === "alert") color = C.red;
  out += bigValue(x + 72, y + 92, `${toUnit(t.cur, o.unit)}\xB0`, "", { fill: level ? color : C.text });
  const subText = level === "alert" ? "Too hot" : level === "warn" ? "High" : target > 0 ? `Set ${toUnit(target, o.unit)}\xB0` : sensor === "chamber" ? "Ambient" : "Off";
  out += sub(x + 72, y + 126, subText, color);
  return out;
}
var unitLetter = (u) => typeof u === "number" && u >= 128 ? `HT${u - 127}` : String.fromCharCode(65 + Number(u));
function trayFill(tray) {
  const col = tray.color || { r: 128, g: 128, b: 128 };
  const lum = (0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b) / 255;
  return { fill: `rgb(${col.r},${col.g},${col.b})`, dark: lum < 0.18 };
}
function spool(x, y, cy, rad, tray, ring, acc) {
  const tf = trayFill(tray);
  const edge = tf.dark ? "rgb(122,128,138)" : "rgb(0,0,0)";
  return (ring ? circle(x + 72, y + cy, rad + 6, "none", { stroke: acc, sw: 3.5 }) : "") + circle(x + 72, y + cy, rad, tf.fill, { stroke: edge, sw: 2 }) + circle(x + 72, y + cy, Math.round(rad * 0.35), C.bg, { stroke: edge, sw: 2 }) + circle(x + 72, y + cy, 4, C.track);
}
function nozzleBadge(x, y, letter) {
  return circle(x + 122, y + 23, 14, C.panel, { stroke: C.muted, sw: 2 }) + text(x + 122, y + 30, letter, { size: 19, fill: C.muted });
}
function slotTarget(role, st) {
  if (role === "ext" || role === "ext2") return { ext: role, label: role === "ext2" ? "Ext 2" : "External" };
  if (role === "inuse") {
    const a = activeSlot(st);
    if (a.unit === null || a.unit === void 0) return null;
    if (typeof a.unit === "string") return { ext: a.unit, label: a.unit === "ext2" ? "Ext 2" : "External" };
    return { unit: a.unit, tray: a.tray, label: `${unitLetter(a.unit)}${a.unit >= 128 ? "" : a.tray + 1}` };
  }
  const m = /^slot:(\d+):(\d+)$/.exec(role);
  if (m) return { unit: Number(m[1]), tray: Number(m[2]), label: `${unitLetter(Number(m[1]))}${Number(m[2]) + 1}` };
  return null;
}
function slotIsActive(st, t) {
  if (!t) return false;
  const a = activeSlot(st);
  return t.ext ? a.unit === t.ext : a.unit === t.unit && a.tray === t.tray;
}
function otherNozzleLetter(st, t) {
  if (!t) return "";
  const hit = otherNozzleSlots(st).find((s) => t.ext ? s.unit === t.ext : s.unit === t.unit && s.tray === t.tray);
  return hit ? hit.nozzle === 1 ? "L" : "R" : "";
}
function filamentCell(role, x, y, st, o, c) {
  if (role.startsWith("humidity")) return humidityCell(Number(role.split(":")[1] || 0), x, y, st, o, c);
  if (role.startsWith("whole")) return wholeAmsCell(Number(role.split(":")[1] || 0), x, y, st, o, c);
  const t = slotTarget(role, st);
  if (!t) return header(x, y, "In use", "spool", c.acc) + text(x + 72, y + 96, "None", { size: 30, fill: C.dim });
  const tray = t.ext ? st.externals[t.ext === "ext2" ? 1 : 0] : st.ams[t.unit]?.trays?.[t.tray] || (t.unit >= 128 ? st.ams[t.unit]?.trays?.[0] : null);
  const active = slotIsActive(st, t);
  const other = active ? "" : otherNozzleLetter(st, t);
  let out = "";
  if (VIEW.title) {
    const tagged = active || other;
    const label = t.ext && tagged ? t.ext === "ext2" ? "Ext 2" : "Ext" : t.label;
    out += text(x + 10, y + 31, fit(label.toUpperCase(), SIZE.LABEL, tagged ? 58 : 124), { size: SIZE.LABEL, fill: active ? c.acc : C.muted, anchor: "start" });
    if (active) out += text(x + 134, y + 30, isActive(st) ? "IN USE" : "LOADED", { size: 19, fill: c.acc, anchor: "end" });
    else if (other) out += nozzleBadge(x, y, other);
  }
  if (!t.ext && !st.ams[t.unit]) return out + text(x + 72, y + 92, "No AMS", { size: 24, fill: C.dim });
  if (!tray || t.ext && !tray.seen) return out + text(x + 72, y + 92, "No data", { size: 22, fill: C.dim });
  const ring = active && o.inUse === "spool";
  const brandLine = o.brand === true || o.brand === "true" ? tray.name || "" : "";
  const showRemain = schema.flag(o, "showRemain", role, "filament") && tray.remain !== void 0 && tray.remain >= 0;
  if (!tray.present) {
    out += circle(x + 72, y + 66, 30, "none", { stroke: active ? c.acc : C.dim, sw: 3, dash: "6 6" });
    return out + text(x + 72, y + 126, t.ext ? "Not set" : "Empty", { size: 22, fill: C.dim });
  }
  const type = tray.type || "?";
  if (showRemain) {
    out += spool(x, y, brandLine ? 60 : 66, brandLine ? 28 : 34, tray, ring, c.acc);
    const low = tray.remain <= 15;
    const pct = [{ t: String(tray.remain), size: 20, weight: 600, fill: low ? C.amber : C.muted }, { t: "%", size: 20, gap: 1, fill: low ? C.amber : C.muted }];
    const pw = S.richWidth(pct);
    const ty = brandLine ? 110 : 122;
    out += text(x + 12, y + ty, fit(brandLine || type, 22, 126 - pw - 14), { size: 22, anchor: "start", fill: active ? c.acc : C.text });
    out += rich(x + 132, y + ty, pct, { anchor: "end" });
    out += bar(x + 12, y + ty + 8, 120, 6, tray.remain / 100, low ? C.amber : mix(C.text, C.muted, 0.3));
    if (brandLine) out += sub(x + 72, y + 139, type);
  } else {
    out += spool(x, y, brandLine ? 62 : 68, brandLine ? 30 : 34, tray, ring, c.acc);
    const s1 = fitSize(type, 24, W);
    out += text(x + 72, y + (brandLine ? 114 : 128), fit(type, s1, W), { size: s1, fill: active ? c.acc : C.text });
    if (brandLine) out += text(x + 72, y + 138, fit(brandLine, 19, W + 8), { size: 19, fill: C.muted, weight: 600 });
  }
  return out;
}
function humidityCell(unit, x, y, st, o, c) {
  const a = st.ams[unit];
  let out = header(x, y, `AMS ${unitLetter(unit)}`, "drop", C.blue);
  if (!a) return out + text(x + 72, y + 92, "No AMS", { size: 24, fill: C.dim });
  if (a.dryMin > 0) {
    out += bigValue(x + 72, y + 92, fmtDuration(a.dryMin), "", { fill: C.amber });
    return out + sub(x + 72, y + 126, "Drying", C.amber);
  }
  if (!a.humidity) return out + text(x + 72, y + 96, "\u2013", { size: 50, fill: C.dim });
  out += bigValue(x + 72, y + 92, a.humidity, "%", { fill: a.humidity >= 40 ? C.amber : C.text });
  return out + sub(x + 72, y + 126, "Humidity");
}
function wholeAmsCell(unit, x, y, st, o, c) {
  const a = st.ams[unit];
  const act = activeSlot(st);
  const unitActive = act.unit === unit;
  let out = "";
  if (VIEW.title) {
    out += text(x + 10, y + 31, `AMS ${unitLetter(unit)}`, { size: SIZE.LABEL, fill: unitActive ? c.acc : C.muted, anchor: "start" });
    if (a && a.humidity) {
      const hc = a.humidity >= 40 ? C.amber : C.muted;
      out += rich(x + 134, y + 31, [{ t: String(a.humidity), size: 22, fill: hc }, { t: "%", size: 22, gap: 1, fill: hc }], { anchor: "end" });
    }
  }
  if (!a) return out + text(x + 72, y + 92, "No AMS", { size: 24, fill: C.dim });
  const trays = unit >= 128 ? [a.trays[0]] : a.trays;
  let footer = null;
  const tr = unitActive ? a.trays[act.tray] : null;
  if (tr && tr.present) footer = { t: `${unitLetter(unit)}${act.tray + 1} \xB7 ${tr.type || "?"}`, c: c.acc };
  else if (a.dryMin > 0) footer = { t: `Drying ${fmtDuration(a.dryMin)}`, c: C.amber };
  const top = y + (VIEW.title ? 42 : 12);
  const bottom = y + (footer ? 110 : 134);
  const n = trays.length;
  const gap = 6, colW = Math.min(40, (K - 14 - gap * (n - 1)) / n);
  const x0 = x + (K - (n * colW + (n - 1) * gap)) / 2;
  const h = bottom - top;
  const showRemain = schema.flag(o, "showRemain", "whole", "filament");
  trays.forEach((tray, i) => {
    const cx = x0 + i * (colW + gap);
    const isAct = unitActive && (unit >= 128 || act.tray === i);
    if (!tray || !tray.present) {
      out += rect(cx + 1.5, top + 1.5, colW - 3, h - 3, "none", { rx: 6, stroke: C.dim, sw: 2, dash: "4 4" });
    } else {
      const tf = trayFill(tray);
      const known = showRemain && tray.remain >= 0;
      const frac = known ? Math.max(0.06, Math.min(1, tray.remain / 100)) : 1;
      const fh = Math.round((h - 4) * frac);
      out += rect(cx, top, colW, h, C.track, { rx: 6, stroke: tf.dark ? "rgb(122,128,138)" : void 0, sw: 1.5 });
      out += rect(cx + 2, top + 2 + (h - 4 - fh), colW - 4, fh, tf.fill, { rx: 4 });
      if (known && tray.remain <= 15) out += circle(cx + colW / 2, top + 9, 4.5, C.amber, { stroke: C.bg, sw: 1.5 });
    }
    if (isAct) out += rect(cx - 3, top - 3, colW + 6, h + 6, "none", { rx: 8, stroke: c.acc, sw: 3 });
    else if (otherNozzleLetter(st, { unit, tray: i })) out += rect(cx - 3, top - 3, colW + 6, h + 6, "none", { rx: 8, stroke: C.muted, sw: 2, dash: "4 3" });
  });
  if (footer) {
    const fs = fitSize(footer.t, 22, W + 4);
    out += text(x + 72, y + 135, fit(footer.t, fs, W + 4), { size: fs, fill: footer.c });
  }
  return out;
}
var CONTROLS = {
  pause(x, y, st, o, c) {
    const running = isActive(st) && (st.gcodeState === "RUNNING" || st.gcodeState === "PREPARE");
    const paused = isActive(st) && st.gcodeState === "PAUSE";
    const enabled = running || paused;
    const info = stateInfo(st, c.acc);
    const color = c.pending ? C.amber : !enabled ? C.dim : paused ? c.acc : C.amber;
    let out = text(x + 72, y + 31, info.word.toUpperCase(), { size: SIZE.LABEL, fill: info.color });
    out += icon(paused ? "play" : "pause", x + 52, y + 42, 40, color, 3.2);
    const action = c.pending ? `${c.pending.verb}\u2026` : !enabled ? "No print" : paused ? "Resume" : "Pause";
    out += text(x + 72, y + 110, action, { size: fitSize(action, 24, W), fill: c.pending ? C.amber : enabled ? C.text : C.dim });
    let detail = "";
    if (paused) {
      const dur = st.pausedAt ? fmtDuration((c.now.getTime() - st.pausedAt) / 6e4) : "";
      detail = [stageText(st) || "Paused", dur].filter(Boolean).join(" \xB7 ");
    } else if (running && st.percent !== null) detail = st.remainingMin !== null ? `${fmtDuration(st.remainingMin)} left` : "";
    out += sub(x + 72, y + 134, detail, paused ? C.amber : C.muted);
    return out;
  },
  stop(x, y, st, o, c) {
    if (c.armed) {
      return rect(x, y, K, K, "rgb(122,26,20)") + icon("stop", x + 50, y + 16, 44, C.text, 3) + text(x + 72, y + 98, "Press again", { size: 22 }) + text(x + 72, y + 124, "to stop", { size: 22 });
    }
    const enabled = isActive(st);
    const color = enabled ? C.red : C.dim;
    return icon("stop", x + 46, y + 22, 52, color, 3.2) + text(x + 72, y + 116, "Stop", { size: 24, fill: enabled ? C.text : C.dim });
  },
  light(x, y, st, o, c) {
    const node = o.lightNode || "chamber_light";
    const v = st.lights ? st.lights[node] : void 0;
    const on = v === true;
    const color = on ? C.yellow : C.dim;
    let out = "";
    if (on) out += circle(x + 72, y + 48, 26, C.yellow, { opacity: 0.25 });
    out += icon("bulb", x + 46, y + 20, 52, color, 3);
    const name = { chamber_light: "Light", chamber_light2: "Light 2", heatbed_light: "Bed light" }[node] || "Light";
    out += text(x + 72, y + 106, name, { size: 22, fill: on ? C.text : C.muted });
    out += sub(x + 72, y + 132, v === void 0 ? "" : on ? "On" : "Off", on ? C.yellow : C.muted);
    return out;
  },
  speed(x, y, st, o, c) {
    const active = isActive(st);
    const lvl = st.speedLevel || 0;
    const colors = { 1: C.blue, 2: c.acc, 3: C.amber, 4: C.red };
    const cx = x + 72, cy = y + 74, rad = 44, start = 200, span = 35;
    const pt = (a, rr) => [cx + rr * Math.cos(a * Math.PI / 180), cy + rr * Math.sin(a * Math.PI / 180)];
    let out = "";
    for (let i = 0; i < 4; i++) {
      const [x0, y0] = pt(start + i * span + 3, rad), [x1, y1] = pt(start + (i + 1) * span - 3, rad);
      const lit = active && i + 1 <= lvl;
      out += `<path d="M${S.r1(x0)} ${S.r1(y0)} A${rad} ${rad} 0 0 1 ${S.r1(x1)} ${S.r1(y1)}" fill="none" stroke="${lit ? colors[lvl] : C.track}" stroke-width="10" stroke-linecap="round"/>`;
    }
    const [nx, ny] = pt(lvl ? start + (lvl - 0.5) * span : start, rad - 14);
    out += `<line x1="${cx}" y1="${cy}" x2="${S.r1(nx)}" y2="${S.r1(ny)}" stroke="${active ? C.text : C.dim}" stroke-width="4" stroke-linecap="round"/>` + circle(cx, cy, 5, active ? C.text : C.dim);
    const name = active && lvl ? SPEEDS[lvl] : "Speed";
    out += text(x + 72, y + 112, name, { size: fitSize(name, 24, W), fill: active ? colors[lvl] || C.text : C.dim });
    if (!active) out += sub(x + 72, y + 136, "Not printing");
    else if (st.speedPct) out += rich(x + 72, y + 136, [{ t: String(st.speedPct), size: 20, weight: 600, fill: C.muted }, { t: "%", size: 20, gap: 1, fill: C.muted }], { anchor: "middle" });
    return out;
  }
};
function setupCell(x, y, setup, acc) {
  const colors = { ok: acc, warn: C.amber, busy: C.blue, off: C.muted, bad: C.red };
  const col = colors[setup.level] || C.muted;
  let out = header(x, y, "Setup", "sliders", col);
  const word = setup.word || "Sign in";
  const ws = fitSize(word, 26, 112);
  const tw = Math.min(112, textWidth(word, ws));
  out += circle(x + 72 - tw / 2 - 9, y + 76, 6, col);
  out += text(x + 72 + 8, y + 84, fit(word, ws, 112), { size: ws });
  if (setup.name) out += sub(x + 72, y + 112, setup.name, C.text);
  if (setup.detail) out += sub(x + 72, y + 136, setup.detail);
  return out;
}
function barRegion(reg, st, acc) {
  const { x, y, W: w, H: h } = reg;
  const active = isActive(st);
  const pct = active ? st.percent ?? 0 : st.gcodeState === "FINISH" ? 100 : 0;
  const color = progressColor(st, acc);
  const right = active && st.remainingMin !== null ? `${fmtDuration(st.remainingMin)} left` : !active ? stateInfo(st, acc).word : "";
  if (reg.h === 1) {
    const bh = 22;
    const by = y + 78;
    let out2 = bar(x + 14, by, w - 28, bh, pct / 100, color);
    for (let q = 1; q < 4; q++) out2 += rect(x + 14 + (w - 28) * q / 4 - 1, by + bh + 8, 2, 10, C.dim);
    out2 += rich(x + 12, y + 46, [{ t: String(pct), size: 30 }, { t: "%", size: 30, gap: 1, fill: C.muted }], { anchor: "start" });
    if (w > K && right) {
      const r = textWidth(right, 22) <= 124 || !active ? right : fmtDuration(st.remainingMin);
      out2 += text(x + w - 12, y + 46, fit(r, 22, 124), { size: 22, fill: C.muted, anchor: "end" });
    }
    return out2;
  }
  let out = text(x + 72, y + 31, "PROGRESS", { size: SIZE.LABEL, fill: C.muted });
  out += bigValue(x + 72, y + 100, String(pct), "%");
  if (w > 1 && right) {
    const lx = x + (reg.w - 1) * PITCH + 72;
    out += text(lx, y + 31, active ? "TIME LEFT" : "STATUS", { size: SIZE.LABEL, fill: C.muted });
    const v = active ? fmtDuration(st.remainingMin) : right;
    const vs = fitSize(v, 34, W);
    out += text(lx, y + 96, fit(v, vs, W), { size: vs, fill: active ? C.text : color });
  }
  const top = y + PITCH + 26, bottom = y + h - 26;
  out += rect(x + 14, top, w - 28, bottom - top, C.track, { rx: 16 });
  if (pct > 0) out += rect(x + 14, top, Math.max(32, (w - 28) * pct / 100), bottom - top, color, { rx: 16 });
  return out;
}
function graphRegion(reg, st, o, now) {
  const { x, y, W: w, H: h } = reg;
  const mins = Number(o.graphTime) || 30;
  const from = now.getTime() - mins * 6e4;
  const pts = (st.history || []).filter((p) => p.t >= from);
  const series = ["nozzle", "nozzle2", "bed", "chamber"].filter((k) => pts.some((p) => p[k] !== null && p[k] !== void 0));
  let out = "";
  const px = x + 10, pw = w - 20, py = y + 14, ph = h - 28;
  let top = 60;
  for (const p of pts) for (const k of series) top = Math.max(top, p[k] || 0);
  top = Math.ceil((top + 10) / 50) * 50;
  for (let g = 50; g < top; g += 50) out += rect(px, py + ph - g / top * ph, pw, 1.5, C.track);
  out += text(px + 4, py + 22, `${toUnit(top, o.unit)}\xB0`, { size: 19, fill: C.dim, weight: 600, anchor: "start" });
  out += text(x + w - 14, y + h - 18, mins >= 60 ? "1 hour" : `${mins} min`, { size: 19, fill: C.dim, weight: 600, anchor: "end" });
  if (pts.length < 2) {
    return out + text(x + 72, y + Math.min(h, K) / 2 + 8, "Collecting\u2026", { size: 20, fill: C.muted, weight: 600 });
  }
  for (const k of series) {
    let d = "";
    for (const p of pts) {
      if (p[k] === null || p[k] === void 0) continue;
      const gx = px + (p.t - from) / (mins * 6e4) * pw;
      const gy = py + ph - Math.max(0, Math.min(1, p[k] / top)) * ph;
      d += `${d ? "L" : "M"}${S.r1(gx)} ${S.r1(gy)}`;
    }
    if (d) out += `<path d="${d}" fill="none" stroke="${SENSOR[k].color}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  return out;
}
function filamentItems(st) {
  const items = [];
  for (const u of Object.keys(st.ams).map(Number).sort((a, b) => a - b)) {
    if (u >= 128) items.push(`slot:${u}:0`);
    else for (let t = 0; t < 4; t++) items.push(`slot:${u}:${t}`);
  }
  items.push("ext");
  if (st.nozzleCount > 1 || st.externals[1].seen) items.push("ext2");
  return items;
}
function assignRoles(kind, grp, cells, st) {
  const def = schema.KINDS[kind];
  const n = grp.w * grp.h;
  const dual = st && st.nozzle2 && st.nozzle2.cur !== null;
  const order = kind === "temp" ? def.auto.filter((s) => s !== "nozzle2" || dual) : def.auto;
  let filamentOrder = null;
  if (kind === "filament" && st) {
    const ams = Object.keys(st.ams).map(Number).filter((u) => u < 128).sort((a, b) => a - b);
    filamentOrder = [...filamentItems(st), ...ams.map((u) => `humidity:${u}`), "inuse"];
  }
  return cells.map((cell) => {
    const o = cell.o;
    const idx = cell.dy * grp.w + cell.dx;
    let role;
    if (o.show) {
      if (kind === "filament" && o.show === "slot") role = `slot:${Number(o.amsUnit) || 0}:${Number(o.amsSlot) || 0}`;
      else if (kind === "filament" && o.show === "humidity") role = `humidity:${Number(o.amsUnit) || 0}`;
      else if (kind === "filament" && o.show === "whole") role = `whole:${Number(o.amsUnit) || 0}`;
      else role = o.show;
    } else if (n === 1) {
      role = kind === "temp" && dual ? "nozzle2" : def.single;
    } else if (kind === "filament") {
      if (grp.w === 1) role = ["inuse", "ext", "humidity:0", "ext2"][cell.dy] || "inuse";
      else role = (filamentOrder || ["inuse"])[idx] || "inuse";
    } else if (grp.w === 1) {
      role = order[cell.dy] || (def.span ? def.span[0] : order[cell.dy % order.length]);
    } else if (cell.dy === 0) {
      role = order[cell.dx] || (def.span ? def.span[0] : order[cell.dx % order.length]);
    } else {
      role = def.span ? def.span[0] : order[idx % order.length];
    }
    return { ...cell, role };
  });
}
function spanRegions(cells, role) {
  const list = cells.filter((c) => c.role === role);
  const byCtx = new Map(list.map((c) => [c.context, c]));
  return buildGroups(list.map((c) => ({ context: c.context, device: "g", col: c.dx, row: c.dy, joinKey: role }))).map((rg) => {
    const first = byCtx.get(rg.anchor);
    return { x: first.dx * PITCH, y: first.dy * PITCH, w: rg.w, h: rg.h, o: first.o, acc: first.acc, ...groupSize(rg.w, rg.h) };
  });
}
function renderGroup(kind, grp, cells, st, { now = /* @__PURE__ */ new Date(), gate: gate = null, setup = null } = {}) {
  const out = /* @__PURE__ */ new Map();
  const slice = (content2, cell) => S.svgDoc(content2, { w: K, h: K, ox: cell.dx * PITCH, oy: cell.dy * PITCH });
  if (kind === "setup") {
    for (const cell of cells) out.set(cell.context, slice(setupCell(cell.dx * PITCH, cell.dy * PITCH, setup || {}, cell.acc), cell));
    return out;
  }
  if (gate) {
    for (const cell of cells) out.set(cell.context, slice(message(cell.dx * PITCH, cell.dy * PITCH, gate.icon, gate.color, gate.title, gate.detail), cell));
    return out;
  }
  const roled = assignRoles(kind, grp, cells, st);
  const def = schema.KINDS[kind];
  const spans = def.span || [];
  let content = "";
  const notPrinting = !isActive(st);
  for (const cell of roled) {
    const x = cell.dx * PITCH;
    if (spans.includes(cell.role)) continue;
    const c = { acc: cell.acc, now, pending: cell.pending, armed: cell.armed };
    const blank = notPrinting && cell.o.idle === "blank" && !(kind === "controls" && cell.armed);
    if (blank) continue;
    const baseRole = cell.role.split(":")[0];
    VIEW.title = kind === "controls" || schema.flag(cell.o, "showTitle", baseRole, kind);
    VIEW.sub = schema.flag(cell.o, "showSub", baseRole, kind);
    const y = cell.dy * PITCH - (VIEW.title || kind === "controls" || baseRole === "whole" ? 0 : 12);
    try {
      if (kind === "print") content += (PRINT[cell.role] || PRINT.progress)(x, y, st, cell.o, c);
      else if (kind === "temp") content += tempCell(cell.role, x, y, st, cell.o, c);
      else if (kind === "filament") content += filamentCell(cell.role, x, y, st, cell.o, c);
      else if (kind === "controls") content += (CONTROLS[cell.role] || CONTROLS.pause)(x, y, st, cell.o, c);
    } finally {
      VIEW.title = true;
      VIEW.sub = true;
    }
  }
  for (const role of spans) {
    for (const reg of spanRegions(roled, role)) {
      if (notPrinting && reg.o.idle === "blank") continue;
      content += role === "bar" ? barRegion(reg, st, reg.acc) : graphRegion(reg, st, reg.o, now);
    }
  }
  for (const cell of roled) {
    const x = cell.dx * PITCH, y = cell.dy * PITCH;
    if (kind === "filament" && !/^(humidity|whole)/.test(cell.role) && (cell.o.inUse || "key") === "key" && slotIsActive(st, slotTarget(cell.role, st))) content += inUseOutline(x, y, cell.acc);
    if (notPrinting && cell.o.idle === "dim") content += rect(x, y, K, K, C.bg, { opacity: 0.62 });
    if (cell.flash) content += flashBanner(x, y, cell.flash, cell.acc);
    if (cell.alertBlink) content += alertOverlay(x, y);
  }
  for (const cell of roled) out.set(cell.context, slice(content, cell));
  return out;
}
function actionIcon(kind, size = 144) {
  const names = { setup: "sliders", print: "progress", temp: "thermo", filament: "spool", controls: "pause", plugin: "printer" };
  const colors = { setup: C.muted, print: C.accent, temp: C.nozzle, filament: C.amber, controls: C.accent, plugin: C.accent };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 144 144">` + icon(names[kind] || "printer", 22, 22, 100, colors[kind] || C.accent, 2.2) + "</svg>";
}
function keyImage(kind) {
  const names = { setup: "sliders", print: "progress", temp: "thermo", filament: "spool", controls: "pause" };
  const labels = { setup: "Setup", print: "Print", temp: "Temp", filament: "Filament", controls: "Controls" };
  return S.svgDoc(icon(names[kind] || "printer", 47, 22, 50, C.accent, 2.4) + text(72, 112, labels[kind] || "Bambu", { size: 22 }));
}
module.exports = { renderGroup, assignRoles, actionIcon, keyImage, message, fmtDuration, isActive: isPrinting, stateInfo, filamentItems };

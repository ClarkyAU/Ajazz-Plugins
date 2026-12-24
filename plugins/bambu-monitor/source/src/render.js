'use strict';
// What keys look like. drawGroup() draws a group of neighbouring keys: every key gets only its own part of a picture.
const { K, PITCH, buildGroups } = require('./layout');
const { SIZE, C, r1, textWidth, fit, fitSize, wrap, text, rich, richWidth, percent, rect, circle, bar, icon, svgDoc } = require('./svg');
const { KINDS } = require('./schema');
const { isPrinting, stageText, activeSlot, otherNozzle, alertState, SPEEDS } = require('./printer-state');

const W = 128; // room for text on a key

// ------------------------------------------------------------------ words and numbers

function duration(min) {
  if (min === null || min < 0) return '–';
  min = Math.round(min);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60), m = min % 60;
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}

const windowsUses24 = !/[ap]\.?m/i.test(new Date().toLocaleTimeString([], { hour: 'numeric' }));
function clockParts(date, clock) {
  const h = date.getHours(), m = String(date.getMinutes()).padStart(2, '0');
  if (clock === '24' || (clock !== '12' && windowsUses24)) return [`${String(h).padStart(2, '0')}:${m}`, ''];
  return [`${h % 12 || 12}:${m}`, h < 12 ? 'am' : 'pm'];
}

const degrees = (c, unit) => `${Math.round(unit === 'F' ? c * 9 / 5 + 32 : c)}°`;

const OFFLINE_AFTER_MS = 2 * 60000;
const isOffline = (st) => st.cloudOnline === false && (!isPrinting(st) || Date.now() - st.heardAt > OFFLINE_AFTER_MS);
const isActive = (st) => isPrinting(st) && !isOffline(st);

const STATES = {
  RUNNING: ['Printing', C.green], PREPARE: ['Preparing', C.blue], SLICING: ['Slicing', C.blue], PAUSE: ['Paused', C.amber],
  FINISH: ['Finished', C.green], FAILED: ['Failed', C.red],
};
/** [word, colour] */
function stateInfo(st) {
  if (isOffline(st)) return ['Offline', C.dim];
  if (!st.gotReport) return ['Waiting', C.muted];
  return STATES[st.gcodeState] || ['Idle', C.muted];
}
const progressColor = (st) => ({ PAUSE: C.amber, FAILED: C.red })[st.gcodeState] || C.green;

// ------------------------------------------------------------------ parts of a key
// c, for every key: { st: the printer, o: the key's settings, now, y: how far down it's drawn, title, sub: whether to show them }

function header(c, label, iconName, iconColor, color = C.muted) {
  if (!c.title) return '';
  label = label.toUpperCase();
  const room = textWidth(label, SIZE.LABEL) <= 94, x = room ? 39 : 10; // for the icon
  return (room ? icon(iconName, 9, c.y + 11, 23, iconColor, 2.4) : '') + text(x, c.y + 31, fit(label, SIZE.LABEL, 136 - x), { fill: color, anchor: 'start' });
}

function bigValue(y, value, unit, fill) {
  const pieces = (size) => [{ t: String(value), size, fill }, ...(unit ? [{ t: unit, size: Math.max(SIZE.MIN, Math.round(size * 0.5)), gap: 2, fill: C.muted }] : [])];
  let size = SIZE.BIG;
  while (size > 26 && richWidth(pieces(size)) > W) size -= 2;
  return rich(72, y, pieces(size));
}

function sub(c, y, str, fill = C.muted) {
  if (!str || !c.sub) return '';
  const size = fitSize(str, SIZE.SUB, W + 8);
  return text(72, y, fit(str, size, W + 8), { size, fill, weight: 600 });
}

function word(y, str, max, fill, room = W) {
  const size = fitSize(str, max, room);
  return text(72, y, fit(str, size, room), { size, fill });
}
const lines = (list, y, step, look) => list.map((l, i) => text(72, y + i * step, l, look)).join('');
const idleWord = (c) => word(c.y + 96, stateInfo(c.st)[0], 30, stateInfo(c.st)[1]);

function message([iconName, color, title, detail]) {
  const size = Math.min(...title.split(' ').map((w) => fitSize(w, 22, 134))), list = wrap(title, size, 134, 2), two = list.length > 1;
  return icon(iconName, 50, two && detail ? 8 : 14, 44, color, 2.2) + lines(list, detail ? (two ? 79 : 88) : two ? 86 : 98, 26, { size }) + (detail ? sub({ sub: true }, two ? 133 : 120, detail) : '');
}

// ------------------------------------------------------------------ Print

const PRINT = {
  status(c) {
    const { st, y } = c, [state, color] = stateInfo(st), n = st.alerts.length;
    return header(c, 'Printer', 'printer', color) + word(y + 86, state, 32, color)
      + sub(c, y + 124, n ? `${n} alert${n > 1 ? 's' : ''}` : (isActive(st) && stageText(st)) || st.name, n ? C.amber : C.muted);
  },
  progress(c) {
    const { st, y } = c, top = header(c, 'Progress', 'progress', C.green);
    if (!isActive(st) && st.gcodeState !== 'FINISH') return top + idleWord(c);
    return top + withBar(c, 'progress', isActive(st) ? st.percent ?? 0 : 100, '%', isActive(st) ? st.percent : 100);
  },
  time(c) {
    const { st } = c, paused = st.gcodeState === 'PAUSE', top = header(c, paused ? 'Paused' : 'Time left', 'clock', C.green, paused ? C.amber : C.muted);
    return top + (isActive(st) ? withBar(c, 'time', duration(st.remainingMin), '', st.percent) : idleWord(c));
  },
  finish(c) {
    const { st, y, now } = c, top = header(c, 'Finish', 'flag', C.green);
    if (!isActive(st) || st.remainingMin === null) return top + idleWord(c);
    const end = new Date(now + st.remainingMin * 60000), [time, suffix] = clockParts(end, c.o.clock);
    const day = end.toDateString() === new Date(now).toDateString() ? '' : end.toLocaleDateString([], { weekday: 'short' });
    return top + bigValue(y + 94, time) + sub(c, y + 128, [suffix, day].filter(Boolean).join(' · '));
  },
  elapsed(c) {
    const { st, y, now } = c, top = header(c, 'Elapsed', 'hourglass', C.green);
    if (!isActive(st)) return top + idleWord(c);
    let time = '–';
    if (st.startedAt) time = duration(Math.max(0, (now - st.startedAt) / 60000));
    else if (st.percent > 0 && st.percent < 100 && st.remainingMin > 0) time = `~${duration(st.remainingMin * st.percent / (100 - st.percent))}`;
    return top + bigValue(y + 98, time);
  },
  layer(c) {
    const { st, y } = c, top = header(c, 'Layer', 'layers', C.green);
    return top + (isActive(st) && st.totalLayers ? bigValue(y + 92, st.layer ?? 0) + sub(c, y + 126, `of ${st.totalLayers}`) : idleWord(c));
  },
  job(c) {
    const { st, y } = c, top = header(c, 'Job', 'file', C.green), name = st.jobName.replace(/\.(gcode|3mf)$/i, '').replace(/_+/g, ' ').trim();
    if (!name || st.gcodeState === 'IDLE') return top + idleWord(c);
    const list = wrap(name, 22, W, 3);
    return top + lines(list, y + 104 - list.length * 12, 27);
  },
  speed(c) {
    const { st, y } = c, top = header(c, 'Speed', 'gauge', C.green);
    if (!isActive(st) || !st.speedLevel) return top + idleWord(c);
    return top + word(y + 88, SPEEDS[st.speedLevel] || '–', 32, SPEED_COLORS[st.speedLevel] || C.text) + (st.speedPct ? rich(72, y + 124, percent(st.speedPct, 22, C.muted, { gap: 2, weight: 600 })) : '');
  },
  alerts(c) {
    const { st, y } = c, a = alertState(st, 'any'), n = st.alerts.length;
    if (!a) return header(c, 'Alerts', 'check', C.green) + icon('check', 47, y + 46, 50, C.green, 2.4) + text(72, y + 128, 'All clear', { fill: C.green });
    const color = a.reason === 'paused' ? C.amber : C.red;
    const [title, detail] = {
      alert: [n > 1 ? `${n} alerts` : 'Alert', n && st.alerts[0].text],
      error: ['Error', 'Print error'],
      failed: ['Failed', 'Print failed'],
      paused: ['Paused', stageText(st) || 'Paused'],
    }[a.reason];
    return header(c, 'Alerts', 'warn', color) + word(y + 72, title, 30, color) + lines(wrap(detail, 20, W, 2), y + 102, 24, { size: 20, weight: 600 });
  },
};

function withBar(c, role, value, unit, pct) {
  const { y } = c;
  return c.o.showBar ?? role === 'progress' ? bigValue(y + 92, value, unit) + bar(12, y + 110, 120, 12, pct / 100, progressColor(c.st)) : bigValue(y + 100, value, unit);
}

// ------------------------------------------------------------------ Temperature

const SENSORS = { nozzle: ['Nozzle', 'nozzle'], nozzle2: ['Nozzle L', 'nozzle'], bed: ['Bed', 'bed'], chamber: ['Chamber', 'box'] };
const isDual = (st) => st.nozzle2.cur !== null;

function temperature(sensor, c) {
  const { st, o, y } = c;
  if (!SENSORS[sensor]) sensor = 'nozzle';
  const { cur, target } = st[sensor], [name, iconName] = SENSORS[sensor];
  const top = header(c, sensor === 'nozzle' && isDual(st) ? 'Nozzle R' : name, iconName, C[sensor]);
  if (cur === null) return top + text(72, y + 96, '–', { size: 50, fill: C.dim });
  const above = (limit) => limit !== '' && cur >= Number(limit);
  const [level, back, opacity] = above(o.alertAbove) ? ['Too hot', C.red, 0.28] : above(o.warnAbove) ? ['High', C.amber, 0.18] : [];
  const color = level ? back : !target ? C.muted : cur < target - 3 ? C.amber : cur > target + 5 ? C.blue : C.green;
  return (level ? rect(0, y, K, K, back, { opacity }) : '') + top + bigValue(y + 92, degrees(cur, o.unit), '', level ? color : C.text)
    + sub(c, y + 126, level || (target ? `Set ${degrees(target, o.unit)}` : sensor === 'chamber' ? 'Ambient' : 'Off'), color);
}

// ------------------------------------------------------------------ Filament

const amsLetter = (unit) => (unit >= 128 ? `HT${unit - 127}` : String.fromCharCode(65 + unit));

/** What a filament key is about: { unit: an AMS, 'ext' or 'ext2', tray, label } */
function slotOf(role, st) {
  const [what, unit, tray] = role.split(':');
  let slot = { unit: Number(unit), tray: Number(tray) };
  if (what === 'ext' || what === 'ext2') slot = { unit: what, tray: 0 };
  else if (what === 'inuse') slot = activeSlot(st);
  if (!slot) return null;
  const label = slot.unit === 'ext' ? 'External' : slot.unit === 'ext2' ? 'Ext 2' : amsLetter(slot.unit) + (slot.unit >= 128 ? '' : slot.tray + 1);
  return { ...slot, label };
}
const sameSlot = (a, b) => !!a && !!b && a.unit === b.unit && a.tray === b.tray;

function trayFill({ color }) {
  const { r, g, b } = color || { r: 128, g: 128, b: 128 };
  return { fill: `rgb(${r},${g},${b})`, dark: 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18 * 255 };
}

function spool(cy, r, tray, ring) {
  const { fill, dark } = trayFill(tray), edge = { stroke: dark ? C.dark : 'rgb(0,0,0)', sw: 2 };
  return (ring ? circle(72, cy, r + 6, 'none', { stroke: C.green, sw: 3.5 }) : '') + circle(72, cy, r, fill, edge) + circle(72, cy, Math.round(r * 0.35), C.bg, edge) + circle(72, cy, 4, C.track);
}

function filament(role, c) {
  const { st, o, y } = c, slot = slotOf(role, st);
  if (!slot) return header(c, 'In use', 'spool', C.green) + text(72, y + 96, 'None', { size: 30, fill: C.dim });
  const { unit } = slot, external = typeof unit === 'string', ams = st.ams[unit];
  const tray = external ? st.externals[unit === 'ext' ? 0 : 1] : ams && (ams.trays[slot.tray] || ams.trays[0]);
  const active = sameSlot(slot, activeSlot(st)), other = active ? '' : otherNozzle(st, slot);
  let out = '';
  if (c.title) {
    const label = unit === 'ext' && (active || other) ? 'Ext' : slot.label;
    out += text(10, y + 31, fit(label.toUpperCase(), SIZE.LABEL, active || other ? 58 : 124), { fill: active ? C.green : C.muted, anchor: 'start' });
    if (active) out += text(134, y + 30, isActive(st) ? 'IN USE' : 'LOADED', { size: 19, fill: C.green, anchor: 'end' });
    else if (other) out += circle(122, y + 23, 14, C.panel, { stroke: C.muted, sw: 2 }) + text(122, y + 30, other, { size: 19, fill: C.muted });
  }
  if (!external && !ams) return out + text(72, y + 92, 'No AMS', { size: 24, fill: C.dim });
  if (external && !tray.seen) return out + text(72, y + 92, 'No data', { fill: C.dim });
  if (!tray.present) return out + circle(72, y + 66, 30, 'none', { stroke: active ? C.green : C.dim, sw: 3, dash: '6 6' }) + text(72, y + 126, external ? 'Not set' : 'Empty', { fill: C.dim });

  const brand = o.brand && tray.name, type = tray.type || '?', color = active ? C.green : C.text, ring = active && o.inUse === 'spool';
  if (o.showRemain && tray.remain >= 0) {
    const low = tray.remain <= 15, left = percent(tray.remain, 20, low ? C.amber : C.muted, { weight: 600 }), at = y + (brand ? 110 : 122);
    return out + spool(y + (brand ? 60 : 66), brand ? 28 : 34, tray, ring)
      + text(12, at, fit(brand || type, 22, 112 - richWidth(left)), { anchor: 'start', fill: color }) + rich(132, at, left, 'end')
      + bar(12, at + 8, 120, 6, tray.remain / 100, low ? C.amber : C.soft) + (brand ? sub(c, y + 139, type) : '');
  }
  return out + spool(y + (brand ? 62 : 68), brand ? 30 : 34, tray, ring) + word(y + (brand ? 114 : 128), type, 24, color)
    + (brand ? text(72, y + 138, fit(brand, 19, W + 8), { size: 19, fill: C.muted, weight: 600 }) : '');
}

function humidity(unit, c) {
  const { st, y } = c, ams = st.ams[unit], top = header(c, `AMS ${amsLetter(unit)}`, 'drop', C.blue);
  if (!ams) return top + text(72, y + 92, 'No AMS', { size: 24, fill: C.dim });
  if (ams.dryMin > 0) return top + bigValue(y + 92, duration(ams.dryMin), '', C.amber) + sub(c, y + 126, 'Drying', C.amber);
  if (!ams.humidity) return top + text(72, y + 96, '–', { size: 50, fill: C.dim });
  return top + bigValue(y + 92, ams.humidity, '%', ams.humidity >= 40 ? C.amber : C.text) + sub(c, y + 126, 'Humidity');
}

function wholeAms(unit, c) {
  const { st, y } = c, ams = st.ams[unit], inUse = activeSlot(st), used = inUse && inUse.unit === unit;
  let out = '';
  if (c.title) {
    out += text(10, y + 31, `AMS ${amsLetter(unit)}`, { fill: used ? C.green : C.muted, anchor: 'start' });
    if (ams && ams.humidity) out += rich(134, y + 31, percent(ams.humidity, 22, ams.humidity >= 40 ? C.amber : C.muted), 'end');
  }
  if (!ams) return out + text(72, y + 92, 'No AMS', { size: 24, fill: C.dim });
  const trays = unit >= 128 ? [ams.trays[0]] : ams.trays, tray = used && ams.trays[inUse.tray];
  let footer = '';
  if (tray && tray.present) footer = word(y + 135, `${amsLetter(unit)}${inUse.tray + 1} · ${tray.type || '?'}`, 22, C.green, W + 4);
  else if (ams.dryMin > 0) footer = word(y + 135, `Drying ${duration(ams.dryMin)}`, 22, C.amber, W + 4);

  const top = y + (c.title ? 42 : 12), h = y + (footer ? 110 : 134) - top, n = trays.length, gap = 6, w = Math.min(40, (K - 14 - gap * (n - 1)) / n);
  trays.forEach((t, i) => {
    const x = (K - (n * w + (n - 1) * gap)) / 2 + i * (w + gap);
    if (!t.present) out += rect(x + 1.5, top + 1.5, w - 3, h - 3, 'none', { rx: 6, stroke: C.dim, sw: 2, dash: '4 4' });
    else {
      const { fill, dark } = trayFill(t), known = c.o.showRemain && t.remain >= 0;
      const full = Math.round((h - 4) * (known ? Math.max(0.06, Math.min(1, t.remain / 100)) : 1));
      out += rect(x, top, w, h, C.track, { rx: 6, ...(dark && { stroke: C.dark, sw: 1.5 }) }) + rect(x + 2, top + h - 2 - full, w - 4, full, fill, { rx: 4 });
      if (known && t.remain <= 15) out += circle(x + w / 2, top + 9, 4.5, C.amber, { stroke: C.bg, sw: 1.5 });
    }
    const outline = (stroke, sw, dash) => rect(x - 3, top - 3, w + 6, h + 6, 'none', { rx: 8, stroke, sw, dash });
    if (used && (unit >= 128 || inUse.tray === i)) out += outline(C.green, 3);
    else if (otherNozzle(st, { unit, tray: i })) out += outline(C.muted, 2, '4 3');
  });
  return out + footer;
}

// ------------------------------------------------------------------ Controls

const SPEED_COLORS = { 1: C.blue, 2: C.green, 3: C.amber, 4: C.red };
const LIGHTS = { chamber_light: 'Light', chamber_light2: 'Light 2', heatbed_light: 'Bed light' };

const CONTROLS = {
  pause(c) {
    const { st, y, pending } = c, [state, stateColor] = stateInfo(st), paused = isActive(st) && st.gcodeState === 'PAUSE';
    const running = isActive(st) && (st.gcodeState === 'RUNNING' || st.gcodeState === 'PREPARE'), enabled = running || paused;
    const label = pending ? `${pending.verb}…` : !enabled ? 'No print' : paused ? 'Resume' : 'Pause';
    let detail = '';
    if (paused) detail = [stageText(st) || 'Paused', st.pausedAt && duration((c.now - st.pausedAt) / 60000)].filter(Boolean).join(' · ');
    else if (running && st.percent !== null && st.remainingMin !== null) detail = `${duration(st.remainingMin)} left`;
    return text(72, y + 31, state.toUpperCase(), { fill: stateColor }) + icon(paused ? 'play' : 'pause', 52, y + 42, 40, pending ? C.amber : !enabled ? C.dim : paused ? C.green : C.amber, 3.2)
      + word(y + 110, label, 24, pending ? C.amber : enabled ? C.text : C.dim) + sub(c, y + 134, detail, paused ? C.amber : C.muted);
  },
  stop({ st, y, armed }) {
    if (armed) return rect(0, y, K, K, 'rgb(122,26,20)') + icon('stop', 50, y + 16, 44, C.text, 3) + text(72, y + 98, 'Press again') + text(72, y + 124, 'to stop');
    return icon('stop', 46, y + 22, 52, isActive(st) ? C.red : C.dim, 3.2) + text(72, y + 116, 'Stop', { size: 24, fill: isActive(st) ? C.text : C.dim });
  },
  light(c) {
    const { st, y, o } = c, on = st.lights[o.lightNode];
    return (on ? circle(72, y + 48, 26, C.yellow, { opacity: 0.25 }) : '') + icon('bulb', 46, y + 20, 52, on ? C.yellow : C.dim, 3)
      + text(72, y + 106, LIGHTS[o.lightNode] || 'Light', { fill: on ? C.text : C.muted }) + sub(c, y + 132, on === undefined ? '' : on ? 'On' : 'Off', on ? C.yellow : C.muted);
  },
  speed(c) {
    const { st, y } = c, active = isActive(st), level = st.speedLevel || 0, cy = y + 74, start = 200, span = 35, color = active ? C.text : C.dim;
    const at = (angle, r) => `${r1(72 + r * Math.cos(angle * Math.PI / 180))} ${r1(cy + r * Math.sin(angle * Math.PI / 180))}`;
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += `<path d="M${at(start + i * span + 3, 44)} A44 44 0 0 1 ${at(start + (i + 1) * span - 3, 44)}" fill="none" stroke="${active && i < level ? SPEED_COLORS[level] : C.track}" stroke-width="10" stroke-linecap="round"/>`;
    }
    const [x2, y2] = at(level ? start + (level - 0.5) * span : start, 30).split(' ');
    out += `<line x1="72" y1="${cy}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="4" stroke-linecap="round"/>` + circle(72, cy, 5, color)
      + word(y + 112, (active && SPEEDS[level]) || 'Speed', 24, active ? SPEED_COLORS[level] || C.text : C.dim);
    if (!active) return out + sub(c, y + 136, 'Not printing');
    return out + (st.speedPct ? rich(72, y + 136, percent(st.speedPct, 20, C.muted, { weight: 600 })) : '');
  },
};

// ------------------------------------------------------------------ Setup

const LEVELS = { ok: C.green, warn: C.amber, busy: C.blue, off: C.muted, bad: C.red };
function setupKey({ level, word: state, name, detail }) {
  const size = fitSize(state, 26, 112), c = { y: 0, title: true, sub: true };
  return header(c, 'Setup', 'sliders', LEVELS[level]) + circle(63 - Math.min(112, textWidth(state, size)) / 2, 76, 6, LEVELS[level]) + text(80, 84, fit(state, size, 112), { size })
    + sub(c, 112, name, C.text) + sub(c, 136, detail);
}

// ------------------------------------------------------------------ across keys
// r: { x, y, w, h: where it is, seen from the key that is drawn, cols, rows: its size in keys, o: settings }

const seen = (x, w = K) => x < K && x + w > 0; // is a key at x the one that is drawn?

function progressBar(r, { st }) {
  const { x, y, w, h, cols } = r, active = isActive(st), color = progressColor(st);
  const pct = active ? st.percent ?? 0 : st.gcodeState === 'FINISH' ? 100 : 0;
  const right = !active ? stateInfo(st)[0] : st.remainingMin !== null ? `${duration(st.remainingMin)} left` : '';
  const atLeft = seen(x), atRight = x + w === K;
  if (r.rows === 1) {
    let out = bar(x + 14, y + 78, w - 28, 22, pct / 100, color);
    for (let q = 1; q < 4; q++) if (seen(x + 13 + (w - 28) * q / 4, 2)) out += rect(x + 13 + (w - 28) * q / 4, y + 108, 2, 10, C.dim);
    if (atLeft) out += rich(12, y + 46, [{ t: String(pct), size: 30 }, { t: '%', size: 30, gap: 1, fill: C.muted }], 'start');
    if (cols > 1 && right && atRight) out += text(132, y + 46, fit(textWidth(right, 22) <= 124 || !active ? right : duration(st.remainingMin), 22, 124), { fill: C.muted, anchor: 'end' });
    return out;
  }
  let out = '';
  if (y === 0) {
    if (atLeft) out += text(72, 31, 'PROGRESS', { fill: C.muted }) + bigValue(100, pct, '%');
    if (cols > 1 && right && atRight) out += text(72, 31, active ? 'TIME LEFT' : 'STATUS', { fill: C.muted }) + word(96, active ? duration(st.remainingMin) : right, 34, active ? C.text : color);
    return out;
  }
  const part = (width, fill) => rect(x + 14, y + PITCH + 26, width, h - PITCH - 52, fill, { rx: 16 });
  return part(w - 28, C.track) + (pct > 0 ? part(Math.max(32, (w - 28) * pct / 100), color) : '');
}

function graph(r, { st, now }) {
  const { x, y, w, h, o } = r, minutes = Number(o.graphTime), from = now - minutes * 60000;
  const points = st.history.filter((p) => p.t >= from), series = ['nozzle', 'nozzle2', 'bed', 'chamber'].filter((k) => points.some((p) => p[k] !== null));
  const left = x + 10, width = w - 20, bottom = y + h - 14, height = h - 28;
  let max = 60, out = '';
  for (const p of points) for (const k of series) max = Math.max(max, p[k]);
  max = Math.ceil((max + 10) / 50) * 50;
  for (let g = 50; g < max; g += 50) {
    const at = bottom - g / max * height;
    if (seen(at, 2)) out += rect(left, at, width, 1.5, C.track);
  }
  if (seen(x) && seen(y)) out += text(14, 36, degrees(max, o.unit), { size: 19, fill: C.dim, weight: 600, anchor: 'start' });
  if (x + w === K && y + h === K) out += text(130, 126, minutes >= 60 ? '1 hour' : `${minutes} min`, { size: 19, fill: C.dim, weight: 600, anchor: 'end' });
  if (points.length < 2) return out + (seen(x) && seen(y) ? text(72, 80, 'Collecting…', { size: 20, fill: C.muted, weight: 600 }) : '');
  for (const k of series) {
    const line = points.filter((p) => p[k] !== null).map((p) => [left + (p.t - from) / (minutes * 60000) * width, bottom - Math.min(1, Math.max(0, p[k] / max)) * height]);
    const d = visible(line).map((part) => 'M' + part.map(([px, py]) => `${r1(px)} ${r1(py)}`).join('L')).join('');
    if (d) out += `<path d="${d}" fill="none" stroke="${C[k]}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  return out;
}

/** The parts of a line that can be seen on the key, a list of points each. */
function visible(line) {
  const parts = [], outside = (a, b, i) => (a[i] < -3 && b[i] < -3) || (a[i] > K + 3 && b[i] > K + 3);
  let last = -1;
  line.forEach((p, i) => {
    const from = line[i - 1] || p;
    if (outside(from, p, 0) || outside(from, p, 1)) return;
    if (last !== i - 1 || !i) parts.push(i ? [from] : []);
    parts[parts.length - 1].push(p);
    last = i;
  });
  return parts;
}

// ------------------------------------------------------------------ a group of keys

/** What each key of a group shows. keys: [{ dx, dy, o }] */
function assignRoles(kind, { w, h, keys }, st) {
  const { auto, span, single } = KINDS[kind];
  const amsUnits = Object.keys(st.ams).map(Number).sort((a, b) => a - b);
  const pick = ({ dx, dy, o }) => {
    const i = dy * w + dx, unit = Number(o.amsUnit);
    if (o.show) return kind === 'filament' && ['slot', 'humidity', 'whole'].includes(o.show) ? `${o.show}:${unit}${o.show === 'slot' ? `:${Number(o.amsSlot)}` : ''}` : o.show;
    if (w * h === 1) return kind === 'temp' && isDual(st) ? 'nozzle2' : single;
    if (kind === 'filament') {
      if (w === 1) return ['inuse', 'ext', 'humidity:0', 'ext2'][dy] || 'inuse';
      const slots = amsUnits.flatMap((u) => (u >= 128 ? [`slot:${u}:0`] : [0, 1, 2, 3].map((t) => `slot:${u}:${t}`)));
      return [...slots, 'ext', ...(st.nozzleCount > 1 || st.externals[1].seen ? ['ext2'] : []), ...amsUnits.filter((u) => u < 128).map((u) => `humidity:${u}`)][i] || 'inuse';
    }
    const order = auto.filter((s) => s !== 'nozzle2' || isDual(st)), next = w === 1 ? dy : dy ? order.length : dx; // rows underneath share one picture
    return order[next] || span || order[i % order.length];
  };
  return keys.map(pick);
}

/**
 * The pictures of a group, one for each key; also sets each key's `role`, what it shows.
 * group: from buildGroups, with for each key { o: settings, flash, armed, pending, alert }.
 */
function drawGroup(kind, group, { st, now, notice, setup }) {
  const { keys } = group;
  if (kind === 'setup' || notice) {
    for (const k of keys) k.role = kind === 'setup' ? 'setup' : '';
    return keys.map(() => svgDoc(kind === 'setup' ? setupKey(setup) : message(notice)));
  }
  const roles = assignRoles(kind, group, st), active = isActive(st), { span } = KINDS[kind];
  keys.forEach((k, i) => { k.role = roles[i]; });
  const regions = buildGroups(keys.filter((k) => k.role === span).map(({ dx, dy, o }) => ({ col: dx, row: dy, o, join: span })))
    .map(({ w, h, keys: [first] }) => ({ col: first.col, row: first.row, cols: w, rows: h, w: w * PITCH - 28, h: h * PITCH - 28, o: first.o }));

  return keys.map((k) => {
    const { role, o, dx, dy } = k, [what, unit] = role.split(':');
    let out = '';
    const region = role === span && regions.find((r) => dx >= r.col && dx < r.col + r.cols && dy >= r.row && dy < r.row + r.rows);
    if (region) {
      const r = { ...region, x: (region.col - dx) * PITCH, y: (region.row - dy) * PITCH };
      if (active || r.o.idle !== 'blank') out = role === 'bar' ? progressBar(r, { st }) : graph(r, { st, now });
    } else if (active || o.idle !== 'blank' || k.armed) {
      const title = kind === 'controls' || o.showTitle;
      const c = { st, o, now, title, sub: o.showSub, y: title || what === 'whole' ? 0 : -12, armed: k.armed, pending: k.pending };
      if (kind === 'print') out = (PRINT[role] || PRINT.progress)(c);
      else if (kind === 'temp') out = temperature(role, c);
      else if (kind === 'controls') out = (CONTROLS[role] || CONTROLS.pause)(c);
      else out = what === 'humidity' ? humidity(Number(unit), c) : what === 'whole' ? wholeAms(Number(unit), c) : filament(role, c);
    }
    if (kind === 'filament' && what !== 'humidity' && what !== 'whole' && o.inUse === 'key' && sameSlot(slotOf(role, st), activeSlot(st))) {
      out += rect(3.5, 3.5, K - 7, K - 7, 'none', { rx: 11, stroke: C.green, sw: 7 });
    }
    if (!active && o.idle === 'dim') out += rect(0, 0, K, K, C.bg, { opacity: 0.62 });
    if (k.flash) out += flashBanner(k.flash);
    if (k.alert) out += rect(0, 0, K, K, C.red, { opacity: 0.22 }) + rect(4, 4, K - 8, K - 8, 'none', { rx: 10, stroke: C.red, sw: 8 });
    return svgDoc(out);
  });
}

function flashBanner({ kind, text: str }) {
  const color = { ok: C.green, warn: C.amber }[kind] || C.red, list = wrap(str, 20, 130, 2), top = K - 16 - list.length * 24;
  return rect(0, top, K, K - top, C.bg, { opacity: 0.94 }) + rect(0, top, K, 4, color) + lines(list, top + 27, 24, { size: 20, fill: color });
}

module.exports = { drawGroup, stateInfo, isActive };

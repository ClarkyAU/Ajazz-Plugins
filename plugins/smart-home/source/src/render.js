'use strict';
// Key designs. Every function returns SVG pictures of 144 x 144, one for each key. Graphics that span keys (graph,
// brightness slider) are drawn on a wide canvas and each key shows its own window of it, with 28 px per gap hidden
// under the bezel. Text never crosses from one key to the next: every piece is measured and kept inside its key.
// Big values are about 50 px, labels 22 px, and nothing is below 19 px.
const { textWidth, esc, FONT } = require('./raster');

const S = 144;
const GAP = 28;
const BG = [14, 14, 18];
const TEXT = [238, 238, 242];
const MUTED = [150, 150, 162];
const DIM = [96, 96, 108];
const RED = [255, 104, 104];
const GREEN = [95, 211, 141];
const AMBER = [255, 180, 72];

const rgb = (c) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const f1 = (n) => Number(n).toFixed(1);

// ---------------------------------------------------------------- basics

const svgDoc = (body, x0 = 0) => `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="${f1(x0)} 0 ${S} ${S}">${body}</svg>`;

function text(x, y, str, size, color, weight = 600) {
  return `<text x="${f1(x)}" y="${f1(y)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" text-anchor="middle" fill="${rgb(color)}">${esc(str)}</text>`;
}

/** Shorten text so that it fits, with an ellipsis. */
function shorten(str, maxW, size, weight) {
  while (str.length > 1 && textWidth(str + '…', size, weight) > maxW) str = str.slice(0, -1);
  return str.trimEnd() + '…';
}

/** Fit text into maxW: one line if possible, else two lines, else shortened. */
function fitText(str, { maxW = 128, sizes = [22, 21, 20, 19], weight = 600, two = false } = {}) {
  str = str.trim();
  for (const size of sizes) if (textWidth(str, size, weight) <= maxW) return { lines: [str], size };
  const words = str.split(/\s+/);
  if (two) {
    for (const size of sizes) {
      let best = null;
      for (let i = 1; i < words.length; i++) {
        const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
        const w = Math.max(...lines.map((l) => textWidth(l, size, weight)));
        if (w <= maxW && (!best || w < best.w)) best = { lines, w };
      }
      if (best) return { lines: best.lines, size };
    }
  }
  const size = sizes[sizes.length - 1];
  return { lines: [shorten(str, maxW, size, weight)], size };
}

/**
 * Spread words over n keys so no word sits across a gap.
 * Returns { size, keys: [[line, line?], ...] } (one entry per key).
 */
const SPREAD_SIZES = [44, 40, 36, 32, 28, 26, 24, 22];
function spreadWords(str, n) {
  const maxW = 124, words = str.trim().split(/\s+/).filter(Boolean);
  const keys = Array.from({ length: n }, () => []);
  for (const perKey of [1, 2]) {
    for (const size of SPREAD_SIZES) {
      if (perKey === 2 && size > 30) continue;
      if (words.some((w) => textWidth(w, size) > maxW)) continue;
      const lines = [];
      for (const w of words) {
        const longer = `${lines[lines.length - 1]} ${w}`;
        if (lines.length && textWidth(longer, size) <= maxW) lines[lines.length - 1] = longer;
        else lines.push(w);
      }
      if (lines.length > n * perKey) continue;
      const offset = Math.floor((n - Math.ceil(lines.length / perKey)) / 2);
      lines.forEach((line, i) => keys[offset + Math.floor(i / perKey)].push(line));
      return { size, keys };
    }
  }
  // Too long: two lines on every key at the smallest size, shortened where needed.
  const size = 22;
  let i = 0;
  for (const key of keys) {
    while (key.length < 2 && i < words.length) {
      let line = words[i++];
      while (i < words.length && textWidth(`${line} ${words[i]}`, size) <= maxW) line += ` ${words[i++]}`;
      key.push(textWidth(line, size) > maxW ? shorten(line, maxW, size) : line);
    }
  }
  const last = keys[n - 1];
  if (i < words.length && !last[1].endsWith('…')) last[1] = shorten(last[1], maxW, size);
  return { size, keys };
}

/** Dark key background with an optional glow in `color`. */
function backdrop({ color, glow = 0, W = S, cy = 62, r = 80, style } = {}) {
  const fill = (extra) => `<rect x="0" y="0" width="${f1(W)}" height="${S}" ${extra}/>`;
  const base = fill(`fill="${rgb(BG)}"`);
  if (!glow) return base;
  const tint = (opacity) => base + fill(`fill="${rgb(color)}" fill-opacity="${(opacity * glow).toFixed(3)}"`);
  if (style === 'flat') return tint(0.13);
  const stop = (at, opacity) => `<stop offset="${at}" stop-color="${rgb(color)}" stop-opacity="${opacity}"/>`;
  return `<defs><radialGradient id="g" cx="${f1(W / 2)}" cy="${f1(cy)}" r="${f1(r)}" gradientUnits="userSpaceOnUse">`
    + stop(0, (0.4 * glow).toFixed(3)) + stop(0.55, (0.13 * glow).toFixed(3)) + stop(1, 0) + '</radialGradient></defs>'
    + tint(0.05) + `<circle cx="${f1(W / 2)}" cy="${f1(cy)}" r="${f1(r)}" fill="url(#g)"/>`;
}

/** The outline of a key: red after something failed, in the key's colour while it is pressed. */
function ring(what, color, x = 0) {
  if (!what) return '';
  return `<rect x="${x + 6}" y="6" width="132" height="132" rx="24" fill="none" stroke="${rgb(what === 'failed' ? RED : color)}" stroke-opacity="0.9" stroke-width="3.5"/>`;
}

// ---------------------------------------------------------------- line icons
// Each icon is centred on (cx, cy) with size r (about half its height).
// Same stroke weight everywhere; "on" adds the colour and a soft fill.

const SW = 0.16; // stroke width as a share of r

function iconPower(cx, cy, r, col) {
  const p = (a) => [cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180)];
  const [x1, y1] = p(38), [x2, y2] = p(322);
  return `<path d="M${f1(x1)} ${f1(y1)} A${f1(r)} ${f1(r)} 0 1 1 ${f1(x2)} ${f1(y2)}" fill="none" stroke="${rgb(col)}" stroke-width="${f1(r * SW * 1.2)}" stroke-linecap="round"/>`
    + `<line x1="${f1(cx)}" y1="${f1(cy - r * 1.1)}" x2="${f1(cx)}" y2="${f1(cy - r * 0.2)}" stroke="${rgb(col)}" stroke-width="${f1(r * SW * 1.2)}" stroke-linecap="round"/>`;
}

// Australian power point: angled active/neutral slots and a vertical earth.
function iconPlug(cx, cy, r, col, on) {
  let s = `<rect x="${f1(cx - r)}" y="${f1(cy - r)}" width="${f1(2 * r)}" height="${f1(2 * r)}" rx="${f1(r * 0.38)}" fill="${rgb(col)}" fill-opacity="${on ? 0.16 : 0}" stroke="${rgb(col)}" stroke-width="${f1(r * SW)}"/>`;
  const slot = (x1, y1, x2, y2) => `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${rgb(col)}" stroke-width="${f1(r * 0.17)}" stroke-linecap="round"/>`;
  s += slot(cx - r * 0.24, cy - r * 0.46, cx - r * 0.5, cy - r * 0.02);
  s += slot(cx + r * 0.24, cy - r * 0.46, cx + r * 0.5, cy - r * 0.02);
  s += slot(cx, cy + r * 0.22, cx, cy + r * 0.56);
  return s;
}

function iconBulb(cx, cy, r, col, on, level = 1) {
  const sw = r * SW;
  const by = cy - r * 0.22;
  const br = r * 0.66;
  const nx = r * 0.32;
  const ny = cy + r * 0.42;
  const a = Math.asin(nx / br);
  const sx = cx - br * Math.sin(a), sy = by + br * Math.cos(a);
  const ex = cx + br * Math.sin(a);
  const d = `M${f1(sx)} ${f1(sy)} L${f1(cx - nx)} ${f1(ny)} L${f1(cx + nx)} ${f1(ny)} L${f1(ex)} ${f1(sy)} A${f1(br)} ${f1(br)} 0 1 0 ${f1(sx)} ${f1(sy)} Z`;
  let s = `<path d="${d}" fill="${rgb(col)}" fill-opacity="${on ? (0.25 + 0.45 * level).toFixed(2) : 0}" stroke="${rgb(col)}" stroke-width="${f1(sw)}" stroke-linejoin="round"/>`;
  s += `<line x1="${f1(cx - nx * 0.95)}" y1="${f1(ny + r * 0.26)}" x2="${f1(cx + nx * 0.95)}" y2="${f1(ny + r * 0.26)}" stroke="${rgb(col)}" stroke-width="${f1(sw)}" stroke-linecap="round"/>`;
  s += `<line x1="${f1(cx - nx * 0.6)}" y1="${f1(ny + r * 0.52)}" x2="${f1(cx + nx * 0.6)}" y2="${f1(ny + r * 0.52)}" stroke="${rgb(col)}" stroke-width="${f1(sw)}" stroke-linecap="round"/>`;
  return s;
}

// Wall switch plate with a rocker that shows on/off.
function iconSwitch(cx, cy, r, col, on) {
  const sw = r * SW;
  let s = `<rect x="${f1(cx - r * 0.72)}" y="${f1(cy - r)}" width="${f1(r * 1.44)}" height="${f1(2 * r)}" rx="${f1(r * 0.28)}" fill="${rgb(col)}" fill-opacity="${on ? 0.12 : 0}" stroke="${rgb(col)}" stroke-width="${f1(sw)}"/>`;
  const w = r * 0.62, h = r * 1.2;
  s += `<rect x="${f1(cx - w / 2)}" y="${f1(cy - h / 2)}" width="${f1(w)}" height="${f1(h)}" rx="${f1(r * 0.14)}" fill="none" stroke="${rgb(col)}" stroke-width="${f1(sw * 0.8)}"/>`;
  const fy = on ? cy - h / 2 : cy;
  s += `<rect x="${f1(cx - w / 2)}" y="${f1(fy)}" width="${f1(w)}" height="${f1(h / 2)}" rx="${f1(r * 0.14)}" fill="${rgb(col)}"/>`;
  return s;
}

function iconFan(cx, cy, r, col, on) {
  let s = '';
  for (let i = 0; i < 3; i++) {
    s += `<ellipse cx="${f1(cx)}" cy="${f1(cy - r * 0.52)}" rx="${f1(r * 0.3)}" ry="${f1(r * 0.5)}" transform="rotate(${i * 120} ${f1(cx)} ${f1(cy)})" fill="${rgb(col)}" fill-opacity="${on ? 0.22 : 0}" stroke="${rgb(col)}" stroke-width="${f1(r * SW * 0.85)}"/>`;
  }
  s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r * 0.16)}" fill="${rgb(col)}"/>`;
  return s;
}

// House with a signal arc: the Setup key.
function iconHome(cx, cy, r, col) {
  const sw = r * SW;
  const pts = [[-0.95, -0.05], [0, -0.92], [0.95, -0.05]];
  let s = `<polyline points="${pts.map(([x, y]) => `${f1(cx + x * r)},${f1(cy + y * r)}`).join(' ')}" fill="none" stroke="${rgb(col)}" stroke-width="${f1(sw)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  s += `<path d="M${f1(cx - r * 0.72)} ${f1(cy - r * 0.2)} L${f1(cx - r * 0.72)} ${f1(cy + r * 0.92)} L${f1(cx + r * 0.72)} ${f1(cy + r * 0.92)} L${f1(cx + r * 0.72)} ${f1(cy - r * 0.2)}" fill="none" stroke="${rgb(col)}" stroke-width="${f1(sw)}" stroke-linejoin="round"/>`;
  const wy = cy + r * 0.62;
  for (const k of [0.22, 0.48]) {
    const rr = r * k;
    s += `<path d="M${f1(cx - rr * 0.8)} ${f1(wy - rr * 0.6)} A${f1(rr)} ${f1(rr)} 0 0 1 ${f1(cx + rr * 0.8)} ${f1(wy - rr * 0.6)}" fill="none" stroke="${rgb(col)}" stroke-width="${f1(sw * 0.8)}" stroke-linecap="round"/>`;
  }
  s += `<circle cx="${f1(cx)}" cy="${f1(wy)}" r="${f1(r * 0.08)}" fill="${rgb(col)}"/>`;
  return s;
}

function icon(name, cx, cy, r, col, on, level) {
  switch (name) {
    case 'plug': return iconPlug(cx, cy, r, col, on);
    case 'bulb': return iconBulb(cx, cy, r, col, on, level);
    case 'switch': return iconSwitch(cx, cy, r, col, on);
    case 'fan': return iconFan(cx, cy, r, col, on);
    case 'home': return iconHome(cx, cy, r, col);
    default: return iconPower(cx, cy, r, col);
  }
}

// ---------------------------------------------------------------- helpers

// For devices that aren't working right now.
const PROBLEMS = {
  offline: { text: 'Offline', color: RED },
  searching: { text: 'Looking…', color: MUTED },
  connecting: { text: 'Connecting', color: MUTED },
  nokey: { text: 'No key', color: RED },
};

function formatWatts(w) {
  if (w === null) return '–';
  if (w >= 1000) return (w / 1000).toFixed(w >= 10000 ? 1 : 2) + 'k';
  if (w >= 100) return String(Math.round(w));
  return w.toFixed(1).replace(/\.0$/, '');
}

/** One or two centred lines, the last one at baseline `bottom`. */
const label = ({ lines, size }, bottom, color, weight) => lines.map((line, i) => text(72, bottom - (lines.length - 1 - i) * size * 1.05, line, size, color, weight)).join('');

/** A name on top, a big value in the middle, and a line or a bar underneath. */
function valueKey(name, value, valueColor, under, underColor) {
  const big = fitText(value, { sizes: [54, 52, 50, 46, 42, 38], weight: 700 });
  return (name ? label(fitText(name), 34, MUTED) : '') + text(72, name ? 94 : 84, big.lines[0], big.size, valueColor, 700)
    + (under.startsWith('<') ? under : under && label(fitText(under), name ? 128 : 120, underColor));
}

function miniBar(pct, color) {
  const bar = (width, fill) => `<rect x="22" y="112" width="${width}" height="12" rx="6" fill="${fill}"/>`;
  return bar(100, 'rgb(46,46,56)') + (pct > 0 ? bar(f1(Math.max(12, pct)), rgb(color)) : '');
}

// ---------------------------------------------------------------- single keys

/** k: { icon, name, on, color, style, status, pct, watts, ring } */
function drawKey(show, k) {
  const { color } = k, problem = PROBLEMS[k.status], on = k.on && !problem;
  const level = k.pct ? k.pct / 100 : 1;
  const iconColor = on ? color : problem ? DIM : [140, 140, 152];
  const back = (glow, cy) => backdrop({ color, glow, cy, style: k.style });
  const symbol = (y, r) => icon(k.icon, 72, y, r, iconColor, on, level);
  const value = (what, whatColor, under, underColor) => (problem
    ? valueKey(k.name, '–', show === 'state' ? DIM : MUTED, problem.text, problem.color) : valueKey(k.name, what, whatColor, under, underColor));
  let body;
  if (show === 'button') {
    const words = fitText(problem ? problem.text : k.name, { two: true }), two = words.lines.length > 1;
    body = back(on ? 0.45 + 0.55 * level : 0, 54) + symbol(two ? 44 : 54, two ? 24 : 28) + label(words, 128, problem ? problem.color : on ? TEXT : MUTED);
  } else if (show === 'icon') {
    body = back(on ? 0.45 + 0.55 * level : 0, 72) + (problem ? symbol(54, 28) + label(fitText(problem.text), 128, problem.color) : symbol(72, 38));
  } else if (show === 'state') {
    body = back(on ? 0.6 : 0, 80) + value(on ? 'ON' : 'OFF', on ? mix(color, TEXT, 0.25) : MUTED, '');
  } else if (show === 'watts') {
    const active = !problem && k.watts > 0.5;
    body = back(active ? 0.55 : 0, 80) + value(formatWatts(k.watts), active ? TEXT : MUTED, 'watts', active ? mix(color, TEXT, 0.4) : MUTED);
  } else { // level
    const pct = on ? k.pct || 0 : 0;
    body = back(on ? 0.25 + 0.6 * level : 0, 80) + value(on ? `${pct}%` : 'Off', on ? TEXT : MUTED, miniBar(pct, color));
  }
  return svgDoc(body + ring(k.ring, color));
}

/** Setup key: the connection. */
function drawStatus({ line1, line2, color, style, ring: pressed }) {
  const one = fitText(line1, { weight: 700 }), two = fitText(line2, { sizes: [20, 19] });
  return svgDoc(backdrop({ color, glow: color === GREEN ? 0.5 : 0, cy: 50, style }) + icon('home', 72, 48, 26, color, true)
    + text(72, 106, one.lines[0], one.size, color === MUTED ? TEXT : color, 700) + text(72, 130, two.lines[0], two.size, MUTED) + ring(pressed, color));
}

/** Setup key: the number of devices. */
const drawDevices = (count, under, pressed) => svgDoc(backdrop() + valueKey('Devices', String(count), TEXT, under, MUTED) + ring(pressed, AMBER));

/** A key that can't show anything yet. */
const drawMessage = (line1, line2) => svgDoc(backdrop() + icon('home', 72, 46, 24, DIM, false)
  + label(fitText(line1, { weight: 700 }), 104, TEXT, 700) + label(fitText(line2, { sizes: [20, 19] }), 128, MUTED));

// ---------------------------------------------------------------- across keys
// d: as for drawKey. rings: for each key, 'pressed', 'failed' or nothing. They return one picture for each key.

/** The name, spread over the keys. */
function drawNames(d, rings) {
  const problem = PROBLEMS[d.status], on = d.on && !problem, { size, keys } = spreadWords(d.name, rings.length);
  const back = backdrop({ color: d.color, glow: on ? 0.35 : 0, cy: 72, r: 96, style: d.style });
  return keys.map((lines, i) => {
    const top = 72 + size * 0.36 - ((lines.length - 1) * size * 1.05) / 2;
    return svgDoc(back + lines.map((line, j) => text(72, top + j * size * 1.05, line, size, on ? TEXT : problem ? DIM : MUTED)).join('') + ring(rings[i], d.color));
  });
}

const spanWidth = (n) => n * S + (n - 1) * GAP;
const spanKeys = (shared, own, d, rings) => rings.map((r, i) => {
  const x = i * (S + GAP);
  return svgDoc(shared + own(i, x) + ring(r, d.color, x), x);
});

/** Brightness slider. Every key shows the level it sets when pressed. */
function drawSlider(d, rings) {
  const problem = PROBLEMS[d.status], on = d.on && !problem, { color } = d, n = rings.length, W = spanWidth(n);
  const pct = on ? d.pct || 0 : 0, width = W - 36, w = Math.max(26, (width * pct) / 100);
  const bar = (barW, h, rx, fill) => `<rect x="18" y="48" width="${f1(barW)}" height="${h}" rx="${rx}" ${fill}/>`;
  const shared = backdrop({ color, glow: on ? 0.25 + 0.55 * (pct / 100) : 0, W, cy: 60, r: Math.max(100, W * 0.45), style: d.style })
    + bar(width, 26, 13, 'fill="rgb(46,46,56)"')
    + (pct > 0 ? bar(w, 26, 13, `fill="${rgb(color)}"`) + bar(w, 13, 6.5, 'fill="rgb(255,255,255)" fill-opacity="0.12"') : '');
  return spanKeys(shared, (i, x) => {
    if (problem && i) return '';
    const target = Math.round(((i + 1) / n) * 100), active = on && Math.abs(pct - target) < 100 / n / 2 + 0.5;
    const words = fitText(problem ? problem.text : `${target}%`, { sizes: [26, 24, 22, 20], weight: 700 });
    return text(x + 72, 118, words.lines[0], words.size, problem ? problem.color : active ? mix(color, TEXT, 0.45) : MUTED, active ? 700 : 600);
  }, d, rings);
}

/** Power graph, 2.5 minutes for each key. history: [{ t, w }] */
function drawGraph(d, rings, history, now) {
  const problem = PROBLEMS[d.status], W = spanWidth(rings.length);
  const left = 12, right = W - 12, top = 44, bottom = 126, span = 150000 * rings.length;
  const pts = history.filter((p) => p.t >= now - span), peak = Math.max(0, ...pts.map((p) => p.w)), max = Math.max(10, peak) * 1.12;
  let shared = backdrop({ W }) + `<line x1="${left}" y1="${bottom}" x2="${f1(right)}" y2="${bottom}" stroke="rgb(52,52,62)" stroke-width="2"/>`;
  if (pts.length >= 2) {
    const color = rgb(d.color);
    const at = pts.map(({ t, w }) => [f1(left + ((t - (now - span)) / span) * (right - left)), f1(bottom - (w / max) * (bottom - top))]);
    const line = 'M' + at.map((p) => p.join(' ')).join(' L'), [x, y] = at[at.length - 1];
    shared += `<path d="${line} L${x} ${bottom} L${at[0][0]} ${bottom} Z" fill="${color}" fill-opacity="0.2"/>`
      + `<path d="${line}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`
      + `<circle cx="${x}" cy="${y}" r="5" fill="${color}"/>`;
  }
  const words = fitText(problem ? problem.text : pts.length >= 2 ? `Peak ${formatWatts(peak)} W` : 'Graph starting', { maxW: 124 });
  return spanKeys(shared, (i) => (i ? '' : text(72, 30, words.lines[0], words.size, problem ? problem.color : MUTED)), d, rings);
}

module.exports = { drawKey, drawStatus, drawDevices, drawMessage, drawNames, drawSlider, drawGraph, svgDoc, backdrop, text, icon, rgb, AMBER, GREEN, RED, MUTED, TEXT };

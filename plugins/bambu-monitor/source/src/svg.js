'use strict';
// SVG building blocks, within what the Ajazz software can draw: no "#" or "%" anywhere, plain colours, no filters.
const FONT = 'Segoe UI, Arial, sans-serif';
const SIZE = { BIG: 50, LABEL: 22, SUB: 20, MIN: 19 };
const C = {
  bg: 'rgb(13,14,17)', panel: 'rgb(24,26,31)', track: 'rgb(40,43,50)',
  text: 'rgb(240,242,245)', soft: 'rgb(213,217,222)', muted: 'rgb(150,157,168)', dim: 'rgb(90,96,106)', dark: 'rgb(122,128,138)',
  green: 'rgb(0,174,66)', amber: 'rgb(245,165,36)', red: 'rgb(240,68,56)', blue: 'rgb(74,163,240)', yellow: 'rgb(255,213,74)',
  nozzle: 'rgb(251,146,60)', nozzle2: 'rgb(250,204,21)', bed: 'rgb(248,113,113)', chamber: 'rgb(45,212,191)',
};
const ICONS = {
  printer: '<rect x="3.5" y="3" width="17" height="18" rx="2.5"/><path d="M3.5 8h17M9 8v6h6V8M12 14v2.5"/>',
  progress: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 9 9h-9z"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.5 2"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>',
  layers: '<path d="M12 3L2.5 8 12 13l9.5-5L12 3z"/><path d="M2.5 12.5L12 17.5l9.5-5"/><path d="M2.5 17L12 22l9.5-5"/>',
  file: '<path d="M6 2.5h8l5 5v14H6z"/><path d="M14 2.5v5h5"/>',
  gauge: '<path d="M3.5 17a9 9 0 1 1 17 0"/><path d="M12 13l4.5-5"/><circle cx="12" cy="13" r="1.4"/>',
  warn: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17.2h.01"/>',
  check: '<circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.5l3 3 6-6.5"/>',
  nozzle: '<path d="M7 3h10v6l-3 4h-4L7 9z"/><path d="M10 13l1 4h2l1-4M12 17v3.5"/>',
  bed: '<rect x="2.5" y="13" width="19" height="5" rx="1.5"/><path d="M7 4.5c-1 1.5 1 2.5 0 4M12 4.5c-1 1.5 1 2.5 0 4M17 4.5c-1 1.5 1 2.5 0 4"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
  spool: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="3.5"/>',
  drop: '<path d="M12 2.5s7 7.5 7 12a7 7 0 0 1-14 0c0-4.5 7-12 7-12z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2.5"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6.5 6.5 0 0 0-4 11.6c.7.6 1 1.4 1 2.4h6c0-1 .3-1.8 1-2.4A6.5 6.5 0 0 0 12 3z"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
};

const r1 = (n) => Math.round(n * 10) / 10;
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '#': '\uFF03', '%': '\uFF05' };
const esc = (s) => s.replace(/[\u0000-\u001f]/g, ' ').replace(/[&<>"#%]/g, (c) => ESCAPES[c]).trim();

// ------------------------------------------------------------------ text

// Widths of characters in Segoe UI, as a part of the font size.
const WIDTHS = [[/[ilI.,:;'|!]/, 0.28], [/[fjrt()[\]/]/, 0.37], [/[mwMW@]/, 0.88], [/[A-Z]/, 0.65], [/[0-9]/, 0.6], [/ /, 0.27], [/°/, 0.4], [/…/, 0.8], [/·/, 0.3], [/[\u2e81-\uffff]/, 1]];
function textWidth(str, size, bold = true) {
  let w = 0;
  for (const ch of str) w += (WIDTHS.find(([chars]) => chars.test(ch)) || [0, 0.54])[1];
  return w * size * (bold ? 1.06 : 1);
}

/** Shortened with an ellipsis if it's too wide. */
function fit(str, size, maxW) {
  str = str.trim();
  if (textWidth(str, size) <= maxW) return str;
  const chars = Array.from(str);
  while (chars.length > 1 && textWidth(chars.join('') + '…', size) > maxW) chars.pop();
  return chars.join('').trimEnd() + '…';
}

/** The largest size at which it fits. */
function fitSize(str, size, maxW) {
  while (size > SIZE.MIN && textWidth(str, size) > maxW) size--;
  return size;
}

function wrap(str, size, maxW, lines) {
  const words = str.replace(/_+/g, ' ').split(/\s+/).filter(Boolean), out = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const longer = line ? `${line} ${words[i]}` : words[i];
    if (textWidth(longer, size) <= maxW) { line = longer; continue; }
    if (line) out.push(line);
    line = words[i];
    if (out.length === lines - 1) { line = words.slice(i).join(' '); break; }
  }
  if (line) out.push(line);
  return out.slice(0, lines).map((l) => fit(l, size, maxW));
}

function text(x, y, str, { size = SIZE.LABEL, fill = C.text, weight = 700, anchor = 'middle' } = {}) {
  const s = esc(str);
  return s && `<text x="${r1(x)}" y="${r1(y)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${s}</text>`;
}

// The software can't draw a "%", so it is made of lines.
const PCT_W = 0.66;
function pctGlyph(x, y, size, color) {
  const dot = (cx, cy) => `<circle cx="${r1(x + size * cx)}" cy="${r1(y - size * cy)}" r="${r1(size * 0.115)}"/>`;
  return `<g fill="none" stroke="${color}" stroke-width="${r1(Math.max(1.8, size * 0.09))}" stroke-linecap="round">${dot(0.16, 0.56)}${dot(0.48, 0.15)}`
    + `<line x1="${r1(x + size * 0.52)}" y1="${r1(y - size * 0.71)}" x2="${r1(x + size * 0.12)}" y2="${r1(y)}"/></g>`;
}

// Pieces of text in different sizes on one line: { t, size, fill, weight, gap }
const pieceWidth = ({ t, size, weight = 700, gap = 0 }) => gap + (t === '%' ? size * PCT_W : textWidth(t, size, weight >= 600));
const richWidth = (pieces) => pieces.reduce((sum, p) => sum + pieceWidth(p), 0);
function rich(x, y, pieces, anchor = 'middle') {
  const width = richWidth(pieces);
  let at = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  return pieces.map((p) => {
    const { t, size, fill = C.text, weight, gap = 0 } = p, left = at + gap;
    at += pieceWidth(p);
    return t === '%' ? pctGlyph(left + size * 0.04, y, size, fill) : text(left, y, t, { size, fill, weight, anchor: 'start' });
  }).join('');
}
/** A number with a drawn "%". */
const percent = (n, size, fill, { gap = 1, weight } = {}) => [{ t: String(n), size, fill, weight }, { t: '%', size, gap, fill }];

// ------------------------------------------------------------------ shapes

const paint = (fill, { opacity, stroke, sw = 1, dash }) => `fill="${fill}"${opacity ? ` fill-opacity="${opacity}"` : ''}`
  + (stroke ? ` stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}` : '');
const rect = (x, y, w, h, fill, { rx = 0, ...look } = {}) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(Math.max(0, w))}" height="${r1(Math.max(0, h))}" rx="${rx}" ry="${rx}" ${paint(fill, look)}/>`;
const circle = (x, y, r, fill, look = {}) => `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r)}" ${paint(fill, look)}/>`;

/** A progress bar; frac: 0 to 1 */
function bar(x, y, w, h, frac, color) {
  frac = Math.max(0, Math.min(1, frac));
  const rx = Math.min(h / 2, 5);
  return rect(x, y, w, h, C.track, { rx }) + (frac > 0.005 ? rect(x, y, Math.max(h, w * frac), h, color, { rx }) : '');
}

const icon = (name, x, y, size, color, sw) => `<g transform="translate(${r1(x)} ${r1(y)}) scale(${Math.round(size / 24 * 1000) / 1000})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;
const svgDoc = (content) => `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">${rect(0, 0, 144, 144, C.bg)}${content}</svg>`;

module.exports = { SIZE, C, r1, textWidth, fit, fitSize, wrap, text, rich, richWidth, percent, rect, circle, bar, icon, svgDoc };

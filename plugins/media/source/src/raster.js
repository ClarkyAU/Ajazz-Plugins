'use strict';
// Draws the keys. SVG becomes pixels with resvg (WebAssembly) and the bundled
// Barlow Semi Condensed font, so that:
//   - text can be measured exactly (it always fits inside one key),
//   - the Stream Dock software's SVG quirks ("#", "%", tspan spaces) never apply,
//   - every PC shows the same font (other scripts borrow a Windows font).
// Drawing SVG is the slow part, so anything that moves or spans several keys (a
// scrolling name, the album cover) is drawn once as a "sheet" and then copied.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { initWasm, Resvg } = require('@resvg/resvg-wasm');

const FONT = 'Barlow Semi Condensed';
const SIZE = 144; // a key, in pixels
let ready = null;
let fonts = [];

function init(assetDir) {
  if (!ready) {
    fonts = fs.readdirSync(assetDir)
      .filter((f) => f.endsWith('.ttf'))
      .map((f) => new Uint8Array(fs.readFileSync(path.join(assetDir, f))));
    ready = initWasm(fs.readFileSync(path.join(assetDir, 'resvg.wasm')));
  }
  return ready;
}

// Barlow only covers Latin. Text in other scripts borrows a Windows font,
// loaded when it is needed and only passed in for text that uses it.
const FONT_DIR = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
const FALLBACKS = [
  // Rarer Latin (Romanian too), Cyrillic, Greek, Armenian, Hebrew, Arabic, Georgian
  [/[\u0180-\u08ff\u10a0-\u10ff\u1f00-\u1fff\ufb00-\ufdff\ufe70-\ufefe]/, ['segoeuib.ttf', 'segoeui.ttf']],
  // Japanese kana (before Chinese, so kanji beside kana look Japanese)
  [/[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/, ['YuGothB.ttc', 'msgothic.ttc', 'msyhbd.ttc']],
  // Korean
  [/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/, ['malgunbd.ttf', 'malgun.ttf']],
  // Chinese characters and full-width forms
  [/[\u2e80-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uff65\u{20000}-\u{3ffff}]/u, ['msyhbd.ttc', 'msyh.ttc', 'msjhbd.ttc']],
  // Thai, Lao and Khmer; Indian scripts; Tibetan; Myanmar; Ethiopic; Cherokee; Mongolian
  [/[\u0e00-\u0eff\u1780-\u17ff]/, ['LeelaUIb.ttf', 'LeelawUI.ttf']],
  [/[\u0900-\u0dff]/, ['Nirmala.ttc', 'NirmalaB.ttf', 'Nirmala.ttf']],
  [/[\u0f00-\u0fff]/, ['himalaya.ttf']],
  [/[\u1000-\u109f]/, ['mmrtextb.ttf', 'mmrtext.ttf']],
  [/[\u1200-\u139f]/, ['ebrimabd.ttf', 'ebrima.ttf']],
  [/[\u13a0-\u13ff\uab70-\uabbf]/, ['gadugib.ttf', 'gadugi.ttf']],
  [/[\u1800-\u18af]/, ['monbaiti.ttf']],
  // Emoji, symbols
  [/[\u{1f000}-\u{1faff}]/u, ['seguiemj.ttf']],
  [/[\u2000-\u200f\u2027-\u2bff\u{1d400}-\u{1d7ff}]/u, ['seguisym.ttf']]
];
const fontFiles = new Map(); // file name -> bytes, or null when this PC lacks it
function firstFont(names) {
  for (const n of names) {
    if (!fontFiles.has(n)) {
      let data = null;
      try { data = new Uint8Array(fs.readFileSync(path.join(FONT_DIR, n))); } catch (_) { /* not installed */ }
      fontFiles.set(n, data);
    }
    if (fontFiles.get(n)) return fontFiles.get(n);
  }
  return null;
}
function fontsFor(svg) {
  if (!/[^\u0000-\u017f]/.test(svg)) return fonts;
  const out = [...fonts];
  for (const [re, names] of FALLBACKS) {
    const f = re.test(svg) && firstFont(names);
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

// Runs fn on the parsed SVG and frees its memory afterwards.
function withSvg(svg, width, fn) {
  const r = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { fontBuffers: fontsFor(svg), loadSystemFonts: false, defaultFontFamily: FONT },
    shapeRendering: 2, textRendering: 1, imageRendering: 0
  });
  try { return fn(r); } finally { r.free(); }
}

// { data (RGBA, colours already multiplied by alpha), width, height }
const draw = (svg, width) => withSvg(svg, width, (r) => {
  const img = r.render();
  try { return { data: img.pixels, width: img.width, height: img.height }; } finally { img.free(); }
});

const sheets = new Map(); // svg -> its pixels
function sheet(svg, width) {
  let s = sheets.get(svg);
  if (!s) {
    if (sheets.size >= 24) sheets.clear();
    sheets.set(svg, s = draw(svg, width));
  }
  return s;
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------
const CRC = new Int32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
function chunk(type, data) {
  const b = Buffer.alloc(data.length + 12);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  let c = -1;
  for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  b.writeInt32BE(~c, data.length + 8);
  return b;
}
// rows: for each row a zero byte, then RGB pixels
function encodePng(rows, width, height) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const FADE = 10; // pixels over which moving text fades in and out
function paste(rows, s, left, top, fadeL, fadeR) {
  for (let y = Math.max(0, top); y < Math.min(SIZE, top + s.height); y++) {
    for (let x = Math.max(0, left); x < Math.min(SIZE, left + s.width); x++) {
      const i = ((y - top) * s.width + x - left) * 4;
      if (!s.data[i + 3]) continue;
      const f = Math.min(1, fadeL ? (x + 0.5) / FADE : 1, fadeR ? (SIZE - x - 0.5) / FADE : 1);
      const keep = 1 - (s.data[i + 3] / 255) * f;
      const o = y * (SIZE * 3 + 1) + 1 + x * 3;
      for (let c = 0; c < 3; c++) rows[o + c] = rows[o + c] * keep + s.data[i + c] * f + 0.5;
    }
  }
}

// out: { svg, layers } from render.js. A layer is a sheet laid over the key:
// { svg, width, y, xs (one copy at each x), fadeL, fadeR }
function keyPng({ svg, layers = [] }) {
  const base = layers.length ? sheet(svg, SIZE) : draw(svg, SIZE);
  const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
  for (let y = 0, i = 0, o = 0; y < SIZE; y++) {
    o++;
    for (let x = 0; x < SIZE; x++, i += 4) { rows[o++] = base.data[i]; rows[o++] = base.data[i + 1]; rows[o++] = base.data[i + 2]; }
  }
  for (const l of layers) for (const x of l.xs) paste(rows, sheet(l.svg, l.width), x, l.y, l.fadeL, l.fadeR);
  return encodePng(rows, SIZE, SIZE);
}

// A whole SVG as PNG (icons and test previews).
const toPng = (svg, width = SIZE) => withSvg(svg, width, (r) => Buffer.from(r.render().asPng()));

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------
function esc(s) {
  return String(s)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const widths = new Map();
// Exact width of a line in pixels. text: a string, or [{ text, weight }].
function textWidth(text, size, weight = 600) {
  const parts = Array.isArray(text) ? text : [{ text, weight }];
  const body = parts.map((p) => `<tspan font-weight="${p.weight}">${esc(p.text)}</tspan>`).join('');
  const key = size + body;
  let w = widths.get(key);
  if (w === undefined) {
    try {
      w = withSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text font-family="${FONT}" font-size="${size}" xml:space="preserve">${body}</text></svg>`, 10,
        (r) => { const box = r.getBBox(); return box ? box.width : 0; });
    } catch (_) { w = parts.reduce((n, p) => n + String(p.text).length, 0) * size * 0.5; }
    if (widths.size >= 1000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

// ---------------------------------------------------------------------------
// Album art
// ---------------------------------------------------------------------------
const MAX_ART = 640;
// JPEG or PNG bytes -> { href (data URL), thumb (64x64 pixels) }, or null if it
// is neither. Very large covers are shrunk evenly first, so they stay smooth.
function readArt(buf) {
  const type = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpeg' : buf.toString('latin1', 1, 4) === 'PNG' ? 'png' : null;
  if (!type) return null;
  const image = (href, size = '') => `<image ${size} preserveAspectRatio="none" href="${href}"/></svg>`;
  const open = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`;
  let href = `data:image/${type};base64,${buf.toString('base64')}`;
  const box = withSvg(open(1, 1) + image(href), 1, (r) => r.getBBox());
  if (!box) throw new Error('the picture is damaged');
  const W = Math.round(box.width), H = Math.round(box.height);
  if (Math.max(W, H) > MAX_ART) {
    const src = draw(open(W, H) + image(href), W).data;
    const step = Math.max(W, H) / MAX_ART, w = Math.max(1, Math.round(W / step)), h = Math.max(1, Math.round(H / step));
    const rows = Buffer.alloc(h * (w * 3 + 1));
    for (let y = 0, o = 0; y < h; y++) {
      o++;
      const y0 = Math.floor(y * step), y1 = Math.max(y0 + 1, Math.min(H, Math.floor((y + 1) * step)));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x * step), x1 = Math.max(x0 + 1, Math.min(W, Math.floor((x + 1) * step)));
        const sum = [0, 0, 0];
        for (let sy = y0; sy < y1; sy++) for (let i = (sy * W + x0) * 4, end = (sy * W + x1) * 4; i < end; i += 4) { sum[0] += src[i]; sum[1] += src[i + 1]; sum[2] += src[i + 2]; }
        for (const v of sum) rows[o++] = v / ((y1 - y0) * (x1 - x0));
      }
    }
    href = `data:image/png;base64,${encodePng(rows, w, h).toString('base64')}`;
  }
  return { href, thumb: draw(open(64, 64) + image(href, 'width="64" height="64"'), 64) };
}

// Forgets everything drawn or measured for the last song (fonts can be 20 MB).
function forget() { sheets.clear(); widths.clear(); fontFiles.clear(); }

module.exports = { init, keyPng, toPng, textWidth, readArt, forget, esc, FONT, SIZE };

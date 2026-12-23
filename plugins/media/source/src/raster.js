'use strict';
// Turns SVG into PNG with resvg (WebAssembly) and the bundled Barlow Semi
// Condensed font. Drawing the key images ourselves means:
//   - text can be measured exactly (so it always fits inside one key),
//   - the Stream Dock software's SVG quirks ("#", "%", tspan spaces) never apply,
//   - every PC shows the same font (other scripts borrow a Windows font).

const fs = require('fs');
const path = require('path');
const { initWasm, Resvg } = require('@resvg/resvg-wasm');

const FONT = 'Barlow Semi Condensed';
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
// loaded the first time it is needed and only passed in for keys that use it.
const FONT_DIR = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
const FALLBACKS = [
  // Cyrillic, Greek, Hebrew, Arabic, Georgian
  [/[\u0250-\u08ff\u10a0-\u10ff\u1f00-\u1fff]/, ['segoeuib.ttf', 'segoeui.ttf']],
  // Japanese kana (before Chinese, so kanji beside kana look Japanese)
  [/[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/, ['YuGothB.ttc', 'msgothic.ttc', 'msyhbd.ttc']],
  // Korean
  [/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/, ['malgunbd.ttf', 'malgun.ttf']],
  // Chinese characters and full-width forms
  [/[\u2e80-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uff65\u{20000}-\u{3ffff}]/u, ['msyhbd.ttc', 'msyh.ttc', 'msjhbd.ttc']],
  // Thai and Lao, Indian scripts, emoji, symbols
  [/[\u0e00-\u0eff]/, ['LeelaUIb.ttf', 'LeelawUI.ttf']],
  [/[\u0900-\u0dff]/, ['Nirmala.ttc', 'NirmalaB.ttf', 'Nirmala.ttf']],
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
  if (!/[^\u0000-\u024f]/.test(svg)) return fonts;
  const out = [...fonts];
  for (const [re, names] of FALLBACKS) {
    if (!re.test(svg)) continue;
    const f = firstFont(names);
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

const opts = (width, svg) => ({
  fitTo: { mode: 'width', value: width },
  font: { fontBuffers: fontsFor(svg), loadSystemFonts: false, defaultFontFamily: FONT },
  shapeRendering: 2,
  textRendering: 1,
  imageRendering: 0
});

function toPng(svg, width = 144) {
  const r = new Resvg(svg, opts(width, svg));
  const img = r.render();
  const png = Buffer.from(img.asPng());
  if (img.free) img.free();
  if (r.free) r.free();
  return png;
}

const toDataUrl = (svg, width = 144) => `data:image/png;base64,${toPng(svg, width).toString('base64')}`;

const widthCache = new Map();
// Exact rendered width of a line of text, in pixels.
function textWidth(text, size, weight = 600) {
  const key = `${weight}|${size}|${text}`;
  if (widthCache.has(key)) return widthCache.get(key);
  let w = 0;
  if (String(text).trim()) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="6000" height="200">` +
      `<text x="0" y="150" font-family="${FONT}" font-size="${size}" font-weight="${weight}" xml:space="preserve">${esc(text)}</text></svg>`;
    try {
      const r = new Resvg(svg, opts(6000, svg));
      const box = r.getBBox();
      w = box ? box.width : 0;
      if (box && box.free) box.free();
      if (r.free) r.free();
    } catch (_) {
      w = String(text).length * size * 0.5;
    }
  } else {
    w = String(text).length * size * 0.22;
  }
  if (widthCache.size > 5000) widthCache.clear();
  widthCache.set(key, w);
  return w;
}

function esc(s) {
  return String(s)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

module.exports = { init, toPng, toDataUrl, textWidth, esc, FONT };

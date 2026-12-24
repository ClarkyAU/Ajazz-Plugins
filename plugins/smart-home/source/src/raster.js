'use strict';
// SVG -> PNG with resvg (WebAssembly) and bundled fonts, so keys look the same on every PC and none of the Ajazz SVG
// quirks apply. The same approach as the Bambu Monitor plugin.
const fs = require('fs');
const path = require('path');
const { initWasm, Resvg } = require('@resvg/resvg-wasm');

const FONT = 'Barlow Semi Condensed';
const ASSETS = path.join(__dirname, 'assets');
let engine = null; // resvg takes 16 MB of memory, so it only starts for the first picture
let fonts;

function init() {
  if (engine) return engine;
  fonts = [600, 700].map((weight) => new Uint8Array(fs.readFileSync(path.join(ASSETS, `BarlowSemiCondensed-${weight}.ttf`))));
  return (engine = initWasm(fs.readFileSync(path.join(ASSETS, 'resvg.wasm'))));
}

let ready = false;
/** Is the engine ready to draw? If not, it starts and calls `then`. */
function start(then) {
  if (!engine) init().then(() => { ready = true; then(); });
  return ready;
}

const open = (svg, width) => new Resvg(svg, {
  fitTo: { mode: 'width', value: width },
  font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: FONT },
  shapeRendering: 2,
  textRendering: 1,
});

function toPng(svg, width = 144) {
  const drawing = open(svg, width);
  const image = drawing.render();
  const png = Buffer.from(image.asPng());
  image.free();
  drawing.free();
  return png;
}

const toDataUrl = (svg) => `data:image/png;base64,${toPng(svg).toString('base64')}`;

// Text width in pixels, measured with the real font.
const widths = new Map();
function textWidth(text, size, weight = 600) {
  if (!text.trim()) return text.length * size * 0.22;
  const key = `${weight}|${size}|${text}`;
  if (!widths.has(key)) {
    const drawing = open(`<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="200"><text x="0" y="150" font-family="${FONT}" font-size="${size}" font-weight="${weight}">${esc(text)}</text></svg>`, 4000);
    const box = drawing.getBBox();
    if (widths.size > 1000) widths.clear();
    widths.set(key, box ? box.width : 0);
    if (box) box.free();
    drawing.free();
  }
  return widths.get(key);
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[&<>"]/g, (c) => ESCAPES[c]);

module.exports = { init, start, toPng, toDataUrl, textWidth, esc, FONT };

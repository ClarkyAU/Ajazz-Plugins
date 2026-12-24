'use strict';
// SVG -> PNG helpers for icons, previews and tests (with Segoe UI, which is what Windows draws the keys with).
const { Resvg } = require('@resvg/resvg-js');
const FONTS = ['segoeui.ttf', 'segoeuib.ttf'].map((f) => 'C:\\Windows\\Fonts\\' + f);
function opts(extra) {
  return { font: { loadSystemFonts: false, fontFiles: FONTS, defaultFontFamily: 'Segoe UI' }, ...(extra || {}) };
}
function toPng(svg, width) {
  const r = new Resvg(svg, opts(width ? { fitTo: { mode: 'width', value: width } } : {}));
  return r.render().asPng();
}
// Bounding box of just the text/graphics (background rect removed) to check things stay inside a key.
function contentBox(svg) {
  const stripped = svg.replace(/<rect[^>]*\/>/, '');
  const r = new Resvg(stripped, opts());
  return r.getBBox();
}
module.exports = { toPng, contentBox };

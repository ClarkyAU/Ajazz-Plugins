'use strict';
// Bambu's error texts. The list is only opened when a printer reports a code that wasn't looked up before, and not kept:
// as objects it would take 7 MB.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const known = new Map(); // code -> text, '' for codes that aren't in the list
const hex8 = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

function lookUp(codes) {
  const unknown = codes.filter((code) => !known.has(code));
  if (!unknown.length) return;
  const list = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'assets', 'hms_en.json.gz'))); // {"hms":{"<16 digits>":"<text>",…},"err":{"<8 digits>":"<text>",…}}, no text has a quote in it
  for (const code of unknown) {
    const at = list.indexOf(`"${code}":"`), start = at + code.length + 3;
    known.set(code, at < 0 ? '' : JSON.parse(list.toString('utf8', start, list.indexOf('"', start + 1) + 1)));
  }
}

/** Health messages as the printer reports them ({ attr, code }) -> [{ code, text }], only the ones it shows itself. */
function describe(list) {
  const codes = list.filter(({ attr, code }) => attr && code && code >>> 16 !== 4).map(({ attr, code }) => hex8(attr) + hex8(code)); // 4: only information
  lookUp(codes);
  return codes.map((code) => ({ code, text: known.get(code) })).filter((a) => a.text);
}

/** Printers also use print_error for things that aren't errors. */
function isPrintError(code) {
  if (!code || code === 0x0300400C) return false; // cancelled by you
  lookUp([hex8(code)]);
  return !!known.get(hex8(code));
}

module.exports = { describe, isPrintError };

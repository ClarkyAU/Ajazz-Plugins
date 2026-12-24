'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..');
const file = path.join(dir, 'plugin.log');
let size = 0;
try { size = fs.statSync(file).size; } catch (e) { /* no log yet */ }

const write = (level) => (msg) => {
  const line = new Date().toISOString() + ' [' + level + '] ' + msg + '\n';
  try {
    if (size > 512 * 1024) { fs.renameSync(file, file + '.old'); size = 0; }
    fs.appendFileSync(file, line);
    size += Buffer.byteLength(line);
  } catch (e) { /* logging must never stop the plugin */ }
};

module.exports = { dir, info: write('INFO'), warn: write('WARN'), error: write('ERROR') };

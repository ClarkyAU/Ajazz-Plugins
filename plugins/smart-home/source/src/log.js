'use strict';
// plugin.log in the plugin folder. Never log settings: they hold the Access ID and Secret.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..');
const file = path.join(dir, 'plugin.log');
let size = 0;
try { size = fs.statSync(file).size; } catch (_) {} // no log yet

function log(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  try {
    if (size > 512 * 1024) { fs.renameSync(file, file + '.old'); size = 0; }
    fs.appendFileSync(file, line);
    size += Buffer.byteLength(line);
  } catch (_) {} // logging must never stop the plugin
}

module.exports = { log, dir };

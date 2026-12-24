'use strict';
// Copies the shared updater into every plugin that uses it, so each plugin's source stays complete
// on its own. A plugin uses it when it has source/updater/plugin.json.
//   node shared/updater/sync.js           copy
//   node shared/updater/sync.js --check   only say what differs (exit code 1 if anything does)
const fs = require('fs');
const path = require('path');

const PLUGINS = path.join(__dirname, '..', '..', 'plugins');
const FILES = ['update.js', 'update.ps1', 'update-row.js', 'release.js', 'update-test.js'];
const INSTALLER = ['install.ps1', 'install.bat', 'uninstall.bat']; // unless the plugin has its own
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return null; } };
let differs = 0;
for (const name of fs.readdirSync(PLUGINS)) {
  const dir = path.join(PLUGINS, name, 'source', 'updater');
  const config = read(path.join(dir, 'plugin.json'));
  if (!config) continue;
  for (const f of [...FILES, ...(JSON.parse(config).release.installer ? [] : INSTALLER)]) {
    if (read(path.join(dir, f)) === read(path.join(__dirname, f))) continue;
    differs++;
    console.log(`${process.argv.includes('--check') ? 'differs' : 'copied'}: ${name}/source/updater/${f}`);
    if (!process.argv.includes('--check')) fs.copyFileSync(path.join(__dirname, f), path.join(dir, f));
  }
}
if (!differs) console.log('Every plugin has the shared updater as it is here.');
process.exit(differs && process.argv.includes('--check') ? 1 : 0);

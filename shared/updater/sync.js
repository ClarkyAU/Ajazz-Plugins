'use strict';
// Copies the shared updater into every plugin that uses it, so each plugin's source stays complete
// on its own. A plugin uses it when it has source/updater/plugin.json.
//   node shared/updater/sync.js           copy
//   node shared/updater/sync.js --check   only say what differs (exit code 1 if anything does)
const fs = require('fs');
const path = require('path');

const PLUGINS = path.join(__dirname, '..', '..', 'plugins');
const FILES = ['update.js', 'web.js', 'Update.cs', 'PluginFolder.cs', 'update-row.js', 'release.js', 'update-test.js'];
const OLD = fs.existsSync(path.join(__dirname, 'old')) ? fs.readdirSync(path.join(__dirname, 'old')).map((f) => 'old/' + f) : [];
const read = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return null; } };
const check = process.argv.includes('--check');
let differs = 0;
for (const name of fs.readdirSync(PLUGINS)) {
  const dir = path.join(PLUGINS, name, 'source', 'updater');
  if (!fs.existsSync(path.join(dir, 'plugin.json'))) continue;
  const { old } = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')).release;
  const want = old && !old.scripts ? [...FILES, ...OLD] : FILES;
  const have = fs.readdirSync(dir, { recursive: true }).map((f) => f.replace(/\\/g, '/')).filter((f) => f !== 'plugin.json' && f !== 'old');
  for (const f of new Set([...want, ...have])) {
    const from = want.includes(f) ? read(path.join(__dirname, f)) : null;
    if (read(path.join(dir, f)) === from) continue;
    differs++;
    console.log(`${check ? 'differs' : from === null ? 'removed' : 'copied'}: ${name}/source/updater/${f}`);
    if (check) continue;
    if (from === null) fs.rmSync(path.join(dir, f));
    else { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.copyFileSync(path.join(__dirname, f), path.join(dir, f)); }
  }
}
if (!differs) console.log('Every plugin has the shared updater as it is here.');
process.exit(differs && check ? 1 : 0);

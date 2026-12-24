'use strict';
// node tools/build.js
// Bundles the plugin into one file (plugin/index.js) with esbuild and copies the rest into build/.
// updater/release.js makes the zips.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const ID = 'com.clarkyau.icuebattery.sdPlugin';
const out = path.join(root, 'build', ID);

fs.rmSync(path.join(root, 'build'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'plugin'), { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(root, 'src', 'plugin', 'index.js')],
  outfile: path.join(out, 'plugin', 'index.js'),
  bundle: true, platform: 'node', target: 'node20', format: 'cjs', legalComments: 'none',
});

function copy(rel) {
  const from = path.join(root, rel), to = path.join(out, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}
['manifest.json', 'en.json', 'pi', 'static', 'runtime/helper.ps1', 'runtime/Helper.cs', 'runtime/Tray.cs', 'runtime/iCUESDK.x64_2019.dll'].forEach(copy);
require('../updater/release').addUpdater(out);
console.log('built', out);

'use strict';
// Builds dist/com.hotspot.soundpad.sdPlugin: the files the patch adds to the store plugin. The helper
// and the ws library are bundled into one file. updater/release.js makes the zips.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'com.hotspot.soundpad.sdPlugin');
const { version } = require('../package.json');

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
require('esbuild').buildSync({
  absWorkingDir: root, entryPoints: ['src/main.js'], outfile: path.join(out, 'patch', 'index.js'), logLevel: 'warning',
  bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['bufferutil', 'utf-8-validate'],
});
fs.copyFileSync(path.join(root, 'src', 'panel.js'), path.join(out, 'patch', 'panel.js'));
// manifest.json holds the store plugin's version, so the patch's own is here.
fs.writeFileSync(path.join(out, 'patch', 'version.json'), JSON.stringify({ Version: version }) + '\n');
for (const f of fs.readdirSync(path.join(root, 'plugin-files'))) fs.copyFileSync(path.join(root, 'plugin-files', f), path.join(out, f));
require('../updater/release').addUpdater(out);
console.log(`Built the Soundpad patch ${version}`);

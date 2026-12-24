'use strict';
// Builds the plugin into build/com.clarkyau.icuebattery.sdPlugin. updater/release.js makes the zips.
const fs = require('fs');
const path = require('path');
const { BUNDLE, compile, addUpdater } = require('../updater/release');

const root = path.join(__dirname, '..');
const out = path.join(root, 'build', 'com.clarkyau.icuebattery.sdPlugin');
fs.rmSync(path.join(root, 'build'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'plugin'), { recursive: true });

require('esbuild').buildSync({ ...BUNDLE, entryPoints: [path.join(root, 'src', 'plugin', 'index.js')], outfile: path.join(out, 'plugin', 'index.js') });
compile(path.join(out, 'plugin', 'icue.exe'), [path.join(root, 'helper', 'icue.cs')], { refs: ['System', 'System.Core'] });
fs.copyFileSync(path.join(root, 'helper', 'iCUESDK.x64_2019.dll'), path.join(out, 'plugin', 'iCUESDK.x64_2019.dll'));
for (const item of ['en.json', 'pi', 'static']) fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
// package.json holds the only version number to change
const manifest = { ...JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')), Version: require('../package.json').version };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
addUpdater(out);
console.log('Built ' + manifest.Version + ' -> ' + out);

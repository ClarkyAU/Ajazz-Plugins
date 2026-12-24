// Builds the plugin into build/com.clarkyau.soundpad.sdPlugin. updater/release.js makes the zips.
const fs = require('fs'), path = require('path');
const { BUNDLE, compile, addUpdater } = require('../updater/release');
const pictures = require('./pictures');
const root = path.join(__dirname, '..');
const out = path.join(root, 'build', 'com.clarkyau.soundpad.sdPlugin');
fs.rmSync(path.join(root, 'build'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'plugin'), { recursive: true });
require('esbuild').buildSync({ ...BUNDLE, entryPoints: [path.join(root, 'src', 'index.js')], outfile: path.join(out, 'plugin', 'index.js') });
compile(path.join(out, 'plugin', 'move.exe'), [path.join(root, 'helper', 'Move.cs'), path.join(root, 'updater', 'PluginFolder.cs')],
  { window: true, refs: ['System', 'System.Core', 'System.Management', 'System.Web.Extensions'] });
// package.json holds the only version number to change
const manifest = { ...JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')), Version: require('../package.json').version };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.copyFileSync(path.join(root, 'en.json'), path.join(out, 'en.json'));
fs.cpSync(path.join(root, 'pi'), path.join(out, 'pi'), { recursive: true });
pictures(path.join(out, 'Images'));
addUpdater(out);
console.log('Built ' + manifest.Version + ' -> ' + out);

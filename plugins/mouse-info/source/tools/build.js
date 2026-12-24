// Builds the plugin into build/com.clarkyau.mouseinfo.sdPlugin. updater/release.js makes the zips.
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const out = path.join(root, 'build', 'com.clarkyau.mouseinfo.sdPlugin');
fs.rmSync(path.join(root, 'build'), { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'plugin'), { recursive: true });
require('esbuild').buildSync({ entryPoints: [path.join(root, 'src', 'index.js')], bundle: true, platform: 'node', target: 'node20', outfile: path.join(out, 'plugin', 'index.js'), logLevel: 'warning' });
for (const f of ['manifest.json', 'en.json']) fs.copyFileSync(path.join(root, f), path.join(out, f));
fs.cpSync(path.join(root, 'pi'), path.join(out, 'pi'), { recursive: true });
fs.mkdirSync(path.join(out, 'runtime'));
for (const f of ['Listener.cs', 'listener.ps1']) {
  // Windows PowerShell 5.1 reads scripts without a BOM as ANSI; keep them pure ASCII.
  const txt = fs.readFileSync(path.join(root, 'runtime', f), 'utf8');
  if (/[^\x00-\x7f]/.test(txt)) throw new Error(f + ' must be ASCII only');
  fs.writeFileSync(path.join(out, 'runtime', f), txt.replace(/\r?\n/g, '\r\n'));
}
execSync('node ' + JSON.stringify(path.join(root, 'tools', 'icons.js')) + ' ' + JSON.stringify(path.join(out, 'static')), { stdio: 'inherit' });
require('../updater/release').addUpdater(out);
console.log('Built ' + manifest.Version + ' -> ' + out);

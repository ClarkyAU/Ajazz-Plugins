// Makes the release files for the version in package.json:
//   ../releases/com.clarkyau.nowplaying-<version>.zip          ready to install (extract, run install.bat)
//   ../releases/com.clarkyau.nowplaying-<version>-source.zip   this project without node_modules / dist
//   ../latest.json   version, sha256 and notes. The Update button in every
//                    installed copy reads this file from the main branch, so
//                    pushing it to main is what publishes the update.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const media = path.resolve(root, '..');
const dist = path.join(root, 'dist');
const { version } = require('../package.json');
const id = 'com.clarkyau.nowplaying';
const name = `${id}.sdPlugin`;
const releases = path.join(media, 'releases');

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin', name, 'manifest.json'), 'utf8'));
if (manifest.Version !== version) throw new Error(`manifest.json says ${manifest.Version}, package.json ${version}: run "node tools/make-manifest.js"`);

if (!fs.existsSync(path.join(root, 'plugin', name, 'plugin', 'media.exe'))) throw new Error('plugin/media.exe is missing: run "npm run build" on Windows');

// notes: the first bullet of this version in CHANGELOG.md
const log = fs.readFileSync(path.join(media, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const section = log.split(/^## /m).find((s) => s.startsWith(version + ' '));
const bullet = section && /^- (.+)$/m.exec(section);
if (!bullet) throw new Error(`CHANGELOG.md has no notes for ${version}`);
const notes = bullet[1].replace(/[`*]/g, '');

// A published zip must never change: installed copies check its sha256.
const buildZip = path.join(releases, `${id}-${version}.zip`);
if (fs.existsSync(buildZip) && !process.argv.includes('--replace')) {
  throw new Error(`${path.basename(buildZip)} exists already. Raise the version, or add --replace if it was never pushed.`);
}

fs.rmSync(dist, { recursive: true, force: true });
const out = path.join(dist, 'NowPlaying');
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'plugin', name), path.join(out, name), {
  recursive: true, filter: (src) => !/plugin\.log|migration-backup|update-result\.json/.test(src)
});
for (const f of ['install.bat', 'uninstall.bat', 'install.ps1']) fs.copyFileSync(path.join(root, 'installer', f), path.join(out, f));
const readme = fs.readFileSync(path.join(out, name, 'README.txt'), 'utf8').replace(/\r?\n/g, '\r\n');
fs.writeFileSync(path.join(out, 'README.txt'), readme);

const skip = [path.join(root, 'node_modules'), dist, path.join(root, 'test', 'out'), ...['index.js', 'media.exe'].map((f) => path.join(root, 'plugin', name, 'plugin', f))];
const skipped = (p) => skip.includes(p.replace(/^\\\\\?\\/, '')); // Windows: cpSync hands over \\?\C:\... paths
const source = path.join(dist, 'now-playing');
fs.mkdirSync(source);
for (const entry of fs.readdirSync(root)) {
  const from = path.join(root, entry);
  if (skipped(from)) continue;
  fs.cpSync(from, path.join(source, entry), { recursive: true, filter: (src) => !skipped(src) && !/plugin\.log|migration-backup/.test(src) });
}

function zip(target, folder) {
  fs.rmSync(target, { force: true });
  if (process.platform === 'win32') { // Windows' own tar; Compress-Archive writes backslashes into the zip
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', target, folder], { cwd: dist, stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-qr', target, folder], { cwd: dist, stdio: 'inherit' });
  }
}
fs.mkdirSync(releases, { recursive: true });
zip(buildZip, 'NowPlaying');
zip(path.join(releases, `${id}-${version}-source.zip`), 'now-playing');
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(buildZip)).digest('hex');
fs.writeFileSync(path.join(media, 'latest.json'), JSON.stringify({ version, sha256, notes }, null, 2) + '\n');
console.log(`Created releases/${path.basename(buildZip)}, its source zip and latest.json`);

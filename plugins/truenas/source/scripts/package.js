'use strict';
// Makes the release files for the version in package.json:
//   ../releases/com.clarkyau.truenas-<version>.zip          ready to install (unzip, run install.bat)
//   ../releases/com.clarkyau.truenas-<version>-source.zip   source, README, build/package scripts, test tools
//   ../latest.json   version, sha256 and notes. The Update button in every
//                    installed copy reads this file from the main branch, so
//                    pushing it to main is what publishes the update.
// Run after `node scripts/build.js` (npm run package does both, plus the tests).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeZip, walk } = require('./zip');

const ROOT = path.join(__dirname, '..');
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'manifest.json'), 'utf8')).Version;
if (require('../package.json').version !== version) throw new Error('assets/manifest.json and package.json have different versions');
const HOME = path.resolve(ROOT, '..'); // plugins/truenas
const DIST = path.join(HOME, 'releases');
const ID = 'com.clarkyau.truenas';

// notes: the first bullet of this version in CHANGELOG.md
const log = fs.readFileSync(path.join(HOME, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const section = log.split(/^## /m).find((s) => s.startsWith(version + ' '));
const bullet = section && /^- (.+)$/m.exec(section);
if (!bullet) throw new Error(`CHANGELOG.md has no notes for ${version}`);
const notes = bullet[1].replace(/[`*]/g, '');

// A published zip must never change: installed copies check its sha256.
const buildZip = path.join(DIST, `${ID}-${version}.zip`);
if (fs.existsSync(buildZip) && !process.argv.includes('--replace')) {
  throw new Error(`${path.basename(buildZip)} exists already. Raise the version, or add --replace if it was never pushed.`);
}
fs.mkdirSync(DIST, { recursive: true });

// copy fresh previews into docs/ so the README can show them
const prev = path.join(ROOT, 'test', 'previews');
if (fs.existsSync(prev)) {
  fs.mkdirSync(path.join(ROOT, 'docs', 'previews'), { recursive: true });
  for (const f of fs.readdirSync(prev)) if (f.endsWith('.png')) fs.copyFileSync(path.join(prev, f), path.join(ROOT, 'docs', 'previews', f));
}

const buildDir = path.join(ROOT, 'build', 'TrueNAS-for-Ajazz');
if (!fs.existsSync(buildDir)) throw new Error('Run node scripts/build.js first');
writeZip(buildZip, walk(buildDir).map((e) => ({ full: e.full, rel: `TrueNAS-for-Ajazz/${e.rel}` })));

const include = ['README.md', 'package.json', 'package-lock.json', '.gitignore', 'src', 'pi', 'assets', 'installer', 'scripts', 'test', 'tools', 'docs'];
const entries = [];
for (const item of include) {
  const full = path.join(ROOT, item);
  if (!fs.existsSync(full)) continue;
  if (fs.statSync(full).isDirectory()) {
    for (const e of walk(full)) {
      if (e.rel.startsWith('previews/') && item === 'test') continue; // generated
      entries.push({ full: e.full, rel: `truenas-streamdock-source/${item}/${e.rel}` });
    }
  } else entries.push({ full, rel: `truenas-streamdock-source/${item}` });
}
const srcZip = path.join(DIST, `${ID}-${version}-source.zip`);
writeZip(srcZip, entries);

for (const f of [buildZip, srcZip]) console.log(`${path.relative(HOME, f)}  ${(fs.statSync(f).size / 1024).toFixed(0)} KB`);
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(buildZip)).digest('hex');
fs.writeFileSync(path.join(HOME, 'latest.json'), JSON.stringify({ version, sha256, notes }, null, 2) + '\n');
console.log(`latest.json  ${version}`);

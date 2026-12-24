'use strict';
// Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
//
// Makes the release files for the version that was just built:
//   ../releases/<id>-<version>.zip          what the Ajazz Plugin Store and the Update button install
//   ../releases/<id>-<version>-source.zip   everything in source/
//   ../latest.json                          version, sha256 and notes. The Update button in every
//                                           installed copy reads this file from the main branch,
//                                           so pushing it to main is what publishes the update.
// Run it after the plugin's build and tests: node updater/release.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const config = require('./plugin.json');

const ROOT = path.join(__dirname, '..'); // plugins/<name>/source
const HOME = path.join(ROOT, '..');
const BUILT = path.join(ROOT, config.release.built, config.folder);
const versionOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, config.versionFile), 'utf8').replace(/^\uFEFF/, '')).Version;

// Windows files get CRLF line endings. Windows PowerShell reads a script without a BOM as ANSI,
// so one that is not plain ASCII gets a BOM.
function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (!/\.(bat|ps1|txt)$/i.test(to)) return fs.copyFileSync(from, to);
  const text = fs.readFileSync(from, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
  const bom = /\.ps1$/i.test(to) && /[^\x00-\x7f]/.test(text);
  fs.writeFileSync(to, (bom ? '\uFEFF' : '') + text);
}

// Compiles a small program with the C# compiler that is part of Windows (C# 5).
function compile(out, sources, { refs = [], window = false, main } = {}) {
  const net = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  try {
    execFileSync(path.join(net, 'csc.exe'), ['/nologo', '/optimize+', '/platform:x64', '/warnaserror+', '/codepage:65001', window ? '/target:winexe' : '/target:exe', ...(main ? ['/main:' + main] : []),
      ...refs.map((r) => '/r:' + path.join(net, r + '.dll')), '/out:' + path.resolve(out), ...sources.map((f) => path.resolve(f))], { encoding: 'utf8' });
  } catch (e) { throw new Error(e.stdout || e.message); }
}

// The options every plugin's index.js is bundled with. Names are kept, so errors in plugin.log stay readable.
const BUNDLE = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', minifySyntax: true, minifyWhitespace: true, external: ['bufferutil', 'utf-8-validate'], legalComments: 'none', logLevel: 'warning' };

// For the plugin's build script: adds the updater's own files to the built plugin folder.
function addUpdater(out) {
  compile(path.join(out, config.release.code, 'update.exe'), ['Update.cs', 'PluginFolder.cs'].map((f) => path.join(__dirname, f)),
    { window: true, refs: ['System', 'System.Core', 'System.Management', 'System.Web.Extensions', 'System.IO.Compression', 'System.IO.Compression.FileSystem'] });
  copyFile(path.join(__dirname, 'update-row.js'), path.join(out, config.release.panel, 'update-row.js'));
}

// The contents of the install zip: the plugin folder with plugin.json next to it. Tests run in the
// built folder, so logs and saved files they left there are not taken along. Returns the folder they are in.
function stage(dir, { built = BUILT, old } = {}) {
  if (!fs.existsSync(built)) throw new Error('Build the plugin first');
  if (old && old.folder) dir = path.join(dir, old.folder);
  const skip = [...config.keep, config.result], plugin = path.join(dir, config.folder);
  for (const f of walk(built)) {
    if (skip.some((s) => f === s || f.startsWith(s + '/'))) continue;
    fs.mkdirSync(path.dirname(path.join(plugin, f)), { recursive: true });
    fs.copyFileSync(path.join(built, f), path.join(plugin, f));
  }
  copyFile(path.join(__dirname, 'plugin.json'), path.join(dir, 'plugin.json'));
  // Versions from before update.exe, and store 1.1.0, still install with these scripts and look for these files in the
  // plugin folder. When nobody has those any more, "old" in plugin.json can go, and with the last one the folder `old`.
  if (old) {
    const scripts = path.join(ROOT, old.scripts || 'updater/old');
    for (const f of fs.readdirSync(scripts)) copyFile(path.join(scripts, f), path.join(dir, f));
    if (old.installer) copyFile(path.join(scripts, 'install.ps1'), path.join(dir, old.installer));
    for (const f of old.files) {
      fs.mkdirSync(path.dirname(path.join(plugin, f)), { recursive: true });
      fs.writeFileSync(path.join(plugin, f), '# Not used. The version before this one looks for this file when it updates.\r\n');
    }
  }
  return dir;
}

const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]));

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

// A small zip writer, so nothing extra has to be installed. files: paths inside dir.
function writeZip(target, dir, files) {
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const rel of files) {
    const data = fs.readFileSync(path.join(dir, rel)), name = Buffer.from(rel), body = zlib.deflateRawSync(data, { level: 9 });
    const head = Buffer.alloc(26); // the fields both headers share
    [20, 0x0800, 8, time, date].forEach((v, i) => head.writeUInt16LE(v, i * 2)); // version, utf-8 names, deflate
    [crc32(data), body.length, data.length].forEach((v, i) => head.writeUInt32LE(v, 10 + i * 4));
    head.writeUInt16LE(name.length, 22);
    const where = Buffer.alloc(14);
    where.writeUInt32LE(offset, 10);
    parts.push(Buffer.from('PK\x03\x04'), head, name, body);
    central.push(Buffer.from('PK\x01\x02\x14\x00'), head, where, name);
    offset += 30 + name.length + body.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06');
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(target, Buffer.concat([...parts, list, end]));
}

function release() {
  const version = versionOf(BUILT);
  if (require('../package.json').version !== version) throw new Error(`package.json does not say ${version}`);
  // notes: the first bullet of this version in CHANGELOG.md
  const section = fs.readFileSync(path.join(HOME, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n').split(/^## /m).find((s) => s.startsWith(version + ' '));
  const bullet = section && /^- (.+)$/m.exec(section);
  if (!bullet) throw new Error(`CHANGELOG.md has no notes for ${version}`);

  const out = path.join(HOME, 'releases'), zip = path.join(out, `${config.id}-${version}.zip`);
  // A published zip must never change: installed copies check its sha256.
  if (fs.existsSync(zip) && !process.argv.includes('--replace')) throw new Error(`${path.basename(zip)} exists already. Raise the version, or add --replace if it was never pushed.`);
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'release-'));
  try { stage(tmp, { old: config.release.old }); writeZip(zip, tmp, walk(tmp)); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  // Source zip: what is in git here, plus new files that are not ignored.
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter((f) => f && fs.existsSync(path.join(ROOT, f)));
  writeZip(zip.replace(/\.zip$/, '-source.zip'), ROOT, [...new Set(files)].sort());

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  fs.writeFileSync(path.join(HOME, 'latest.json'), JSON.stringify({ version, sha256, notes: bullet[1].replace(/[`*]/g, '') }, null, 2) + '\n');
  console.log(`${config.id} ${version}: both zips and latest.json written`);
}

module.exports = { BUNDLE, compile, addUpdater, stage, versionOf, writeZip, walk };
if (require.main === module) release();

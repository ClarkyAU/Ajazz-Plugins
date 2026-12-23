'use strict';
// Runs installer/install.ps1 (needs PowerShell: set PWSH=/path/to/pwsh) against
// a pretend Stream Dock folder holding a copy of a real profile with old keys,
// and checks the result matches the tested Node migration (src/migrate.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { migrateProfile } = require('../src/migrate');

const ROOT = path.resolve(__dirname, '..');
const PWSH = process.env.PWSH || (process.platform === 'win32' ? 'powershell' : 'pwsh');
process.env.PSExecutionPolicyPreference = 'Bypass';
let failures = 0;
const check = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) failures++; };

const OLD = { textStyle: 'stacked', textSize: 'large', scrollSpeed: 'normal', titleColor: '#ffffff', artistColor: '#b4b4c0', textBackground: 'tinted', artGap: 20, artPress: 'none', controlColor: 'art', customColor: '#7888ff', controlStyle: 'glow', keyLayout: 'auto' };

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'np-install-'));
  const sd = path.join(base, 'StreamDock');
  const plugins = path.join(sd, 'plugins');
  const music = path.join(sd, 'profiles', 'Y4H3TLL8-YJOQ-0305-27IJ-HRWC82WPU1II.sdProfile');
  const other = path.join(sd, 'profiles', 'OTHER000-0000-0000-0000-000000000000.sdProfile');
  fs.mkdirSync(music, { recursive: true }); fs.mkdirSync(other, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'music-profile.json'), path.join(music, 'manifest.json'));
  fs.writeFileSync(path.join(other, 'manifest.json'), JSON.stringify({ Name: 'Other', Actions: { '0,0': { UUID: 'com.example.x', Settings: { a: 1 } } } }, null, 4));
  const old = path.join(plugins, 'dev.nowplaying.deck.sdPlugin');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'manifest.json'), JSON.stringify({ Actions: [{ UUID: 'dev.nowplaying.deck.art' }] }));
  fs.writeFileSync(path.join(old, 'nowplaying.log'), `2026-10-18T10:00:00.000Z settings {"textSize":"small"}\n2026-10-18T10:21:36.874Z settings ${JSON.stringify(OLD)}\n`);
  // the package as users get it
  const pkg = path.join(base, 'NowPlaying');
  fs.mkdirSync(pkg);
  fs.cpSync(path.join(ROOT, 'plugin', 'com.clarkyau.nowplaying.sdPlugin'), path.join(pkg, 'com.clarkyau.nowplaying.sdPlugin'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'installer', 'install.ps1'), path.join(pkg, 'install.ps1'));
  return { base, plugins, music, other, pkg, old };
}

const run = (pkg, plugins, extra = []) =>
  execFileSync(PWSH, ['-NoProfile', '-File', path.join(pkg, 'install.ps1'), '-PluginsDir', plugins, '-NoRestart', '-Yes', ...extra], { encoding: 'utf8' });

console.log('Installer (PowerShell)');
const t = setup();
const before = JSON.parse(fs.readFileSync(path.join(t.music, 'manifest.json'), 'utf8'));
const otherBefore = fs.readFileSync(path.join(t.other, 'manifest.json'), 'utf8');
const out = run(t.pkg, t.plugins);
const after = JSON.parse(fs.readFileSync(path.join(t.music, 'manifest.json'), 'utf8'));
const expected = migrateProfile(before, OLD).manifest;
check(fs.existsSync(path.join(t.plugins, 'com.clarkyau.nowplaying.sdPlugin', 'plugin', 'index.js')), 'plugin copied into the plugins folder');
check(!fs.existsSync(t.old), 'previous version removed');
check(/Moved 14 key/.test(out), 'reports 14 keys moved (original v1 page)');
let same = true;
for (const [pos, a] of Object.entries(expected.Actions)) {
  const b = after.Actions[pos];
  const pick = (x) => JSON.stringify({ UUID: x.UUID, Name: x.Name, ActionID: x.ActionID, Controller: x.Controller, Settings: x.Settings, States: x.States });
  if (pick(a) !== pick(b)) { same = false; console.log('    differs at', pos, pick(a), '\n             vs', pick(b)); }
}
check(same, 'every key matches the tested Node migration (positions, IDs, settings)');
check(!JSON.stringify(after).includes('dev.nowplaying.deck'), 'no old keys left on the page');
check(fs.readFileSync(path.join(t.other, 'manifest.json'), 'utf8') === otherBefore, 'pages without old keys are untouched');
const backup = path.join(t.plugins, 'com.clarkyau.nowplaying.sdPlugin', 'migration-backup', 'Y4H3TLL8-YJOQ-0305-27IJ-HRWC82WPU1II.sdProfile', 'manifest.json');
check(fs.existsSync(backup) && JSON.stringify(JSON.parse(fs.readFileSync(backup, 'utf8'))) === JSON.stringify(before), 'original page backed up');
const raw = fs.readFileSync(path.join(t.music, 'manifest.json'));
check(raw[0] !== 0xef, 'page saved without a byte-order mark');
// running again (update) keeps everything
run(t.pkg, t.plugins);
check(fs.existsSync(backup), 'updating keeps the migration backup');
check(JSON.stringify(JSON.parse(fs.readFileSync(path.join(t.music, 'manifest.json'), 'utf8'))) === JSON.stringify(after), 'updating leaves keys and settings alone');
run(t.pkg, t.plugins, ['-Uninstall']);
check(!fs.existsSync(path.join(t.plugins, 'com.clarkyau.nowplaying.sdPlugin')), 'uninstall removes the plugin');
// v2 page (one "Now Playing" action) -> separate actions
const t2 = setup();
fs.rmSync(t2.old, { recursive: true, force: true });
fs.copyFileSync(path.join(__dirname, 'fixtures', 'music-profile-v2.json'), path.join(t2.music, 'manifest.json'));
const before2 = JSON.parse(fs.readFileSync(path.join(t2.music, 'manifest.json'), 'utf8'));
const out2 = run(t2.pkg, t2.plugins);
const after2 = JSON.parse(fs.readFileSync(path.join(t2.music, 'manifest.json'), 'utf8'));
const expected2 = migrateProfile(before2, null).manifest;
let same2 = true;
for (const [pos, a] of Object.entries(expected2.Actions)) {
  const b = after2.Actions[pos];
  const pick = (x) => JSON.stringify({ UUID: x.UUID, Name: x.Name, ActionID: x.ActionID, Settings: x.Settings, States: x.States });
  if (pick(a) !== pick(b)) { same2 = false; console.log('    differs at', pos, pick(a), '\n             vs', pick(b)); }
}
check(/Moved 9 key/.test(out2) && same2, 'current v2 page: 9 keys become Album Art / Track Info / Time / Progress Bar, same as the Node migration');
// a page that cannot be read: the old version stays, because its keys may be there
const t3 = setup();
fs.writeFileSync(path.join(t3.other, 'manifest.json'), '{"Actions":{"0,0":{"UUID":"dev.nowplaying.deck.art","Settings":{"":1}} BROKEN');
const out3 = run(t3.pkg, t3.plugins);
check(/Skipped/.test(out3) && fs.existsSync(t3.old), 'the previous version is kept when a page had to be skipped');
// a file in use: the installed version stays complete
if (process.platform === 'win32') {
  const dest = path.join(t3.plugins, 'com.clarkyau.nowplaying.sdPlugin');
  const list = () => fs.readdirSync(dest, { recursive: true }).sort().join();
  const files = list();
  const q = (s) => `'${s.replace(/'/g, "''")}'`;
  const locked = `$f=[IO.File]::Open(${q(path.join(dest, 'plugin', 'media.ps1'))},'Open','Read','None'); & ${q(path.join(t3.pkg, 'install.ps1'))} -PluginsDir ${q(t3.plugins)} -NoRestart -Yes; $c=$LASTEXITCODE; $f.Close(); exit $c`;
  let code = 0;
  try { execFileSync(PWSH, ['-NoProfile', '-Command', locked], { encoding: 'utf8' }); } catch (e) { code = e.status; }
  check(code === 1 && list() === files && !fs.existsSync(dest + '.new') && !fs.existsSync(dest + '.old'), 'when a file is in use, the install fails and the old version stays complete');
  // cut off halfway last time: the old folder's backups are not lost
  fs.mkdirSync(path.join(dest, 'migration-backup'), { recursive: true });
  fs.writeFileSync(path.join(dest, 'migration-backup', 'keep.txt'), 'x');
  fs.renameSync(dest, dest + '.old');
  run(t3.pkg, t3.plugins);
  check(fs.existsSync(path.join(dest, 'migration-backup', 'keep.txt')) && !fs.existsSync(dest + '.old'), 'an install that was cut off is repaired by the next one');
  // which programs are closed (made-up process lists; nothing is really stopped)
  const probe = `$ErrorActionPreference='Stop'; $ast=[Management.Automation.Language.Parser]::ParseFile(${q(path.join(ROOT, 'installer', 'install.ps1'))},[ref]$null,[ref]$null)
$ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -like 'Select-*'},$true) | % { Invoke-Expression $_.Extent.Text }
$data='C:\\U\\Roaming\\HotSpot\\StreamDock'; $dest="$data\\plugins\\com.clarkyau.nowplaying.sdPlugin"; $oldDir="$data\\plugins\\dev.nowplaying.deck.sdPlugin"
$mk={param($n,$p) [pscustomobject]@{ProcessName=$n;Path=$p}}
$a=Select-AppProcess @((& $mk 'Stream Dock AJAZZ' 'C:\\PF\\Stream Dock AJAZZ Global\\Stream Dock AJAZZ.exe'),(& $mk 'node20' 'C:\\PF\\Stream Dock AJAZZ Global\\node\\node20.exe'),(& $mk 'app' "$data\\plugins\\x\\app.exe"),(& $mk 'media' "$data\\plugins\\com.clarkyau.nowplaying.sdPlugin\\plugin\\media.exe"),(& $mk 'esbuild' 'C:\\U\\My Drive\\Stream Dock\\esbuild.exe'),(& $mk 'System' $null)) $data
$c={param($i,$n,$l) [pscustomobject]@{ProcessId=$i;Name=$n;CommandLine=$l}}
$b=Select-PluginProcess @((& $c 1 'node20.exe' "node20 $($dest.Replace('\\','/'))/plugin/index.js"),(& $c 2 'powershell.exe' "powershell -File $dest\\plugin\\media.ps1"),(& $c 3 'notepad.exe' "notepad $dest\\README.txt"),(& $c 4 'node.exe' 'node server.js com.clarkyau.nowplaying'),(& $c 5 'powershell.exe' "powershell -File C:\\T\\update.ps1 -PluginsDir $data\\plugins"))
"$(@($a.all).ProcessName -join '|') / $(@($a.exes).Count) / $(@($b).ProcessId -join '|')"`.replace(/\\\\/g, '\\');
  const got = execFileSync(PWSH, ['-NoProfile', '-Command', probe], { encoding: 'utf8' }).trim();
  check(got === 'Stream Dock AJAZZ|node20|app|media / 1 / 1|2', 'only the software, its plugins and this plugin are closed (' + got + ')');
}
for (const x of [t, t2, t3]) fs.rmSync(x.base, { recursive: true, force: true });
console.log(failures ? `${failures} installer check(s) FAILED` : 'All installer checks passed');
process.exit(failures ? 1 : 0);

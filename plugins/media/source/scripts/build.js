// Bundles src/ (with ws and the resvg loader) into the single
// file the Stream Dock software runs (plugin/index.js), and on Windows compiles
// helper/media.cs to plugin/media.exe with the C# compiler that is part of Windows.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
esbuild.buildSync({
  entryPoints: [path.join(root, 'src/index.js')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  external: ['bufferutil', 'utf-8-validate'],
  outfile: path.join(root, 'plugin/com.clarkyau.nowplaying.sdPlugin/plugin/index.js'),
  minifySyntax: true, minifyWhitespace: true, // names are kept, so errors in plugin.log stay readable
  logLevel: 'warning'
});
console.log('Built plugin/com.clarkyau.nowplaying.sdPlugin/plugin/index.js');

if (process.platform === 'win32') {
  const net = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const winmd = path.join(process.env.SystemRoot, 'System32', 'WinMetadata');
  const refs = [
    ...['Windows.Foundation', 'Windows.Media', 'Windows.Storage'].map((n) => path.join(winmd, n + '.winmd')),
    ...['System.Runtime', 'System.Runtime.InteropServices.WindowsRuntime'].map((n) => path.join(net, n + '.dll')),
    ...['PresentationCore', 'WindowsBase'].map((n) => path.join(net, 'WPF', n + '.dll')), path.join(net, 'System.Xaml.dll')
  ].filter((f) => fs.existsSync(f));
  try {
    execFileSync(path.join(net, 'csc.exe'), ['/nologo', '/optimize+', '/target:exe', ...refs.map((r) => '/r:' + r),
      '/out:' + path.join(root, 'plugin/com.clarkyau.nowplaying.sdPlugin/plugin/media.exe'), path.join(root, 'helper/media.cs')], { encoding: 'utf8' });
  } catch (e) { console.error(e.stdout || e.message); process.exit(1); }
  require('../updater/release').addUpdater(path.join(root, 'plugin/com.clarkyau.nowplaying.sdPlugin'));
  console.log('Built plugin/com.clarkyau.nowplaying.sdPlugin/plugin/media.exe and update.exe');
}

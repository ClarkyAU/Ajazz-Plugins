'use strict';
// Builds dist/com.clarkyau.smarthome.sdPlugin: the plugin in one plugin/index.js, resvg and the fonts next to it, the
// settings panel, the manifest and the icons (drawn by the plugin's own renderer). updater/release.js makes the zips.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const raster = require('../src/raster');
const R = require('../src/render');
const { BUNDLE, addUpdater } = require('../updater/release');

const ROOT = path.resolve(__dirname, '..');
const VERSION = require('../package.json').version;
const ID = 'com.clarkyau.smarthome', NAME = 'Smart Home';
const OUT = path.join(ROOT, 'dist', `${ID}.sdPlugin`);
const DESCRIPTION = 'Control Smart Life / Tuya Wi-Fi plugs, switches and lights (Arlec Grid Connect, Brilliant, Mirabella and more) straight over your home network.';

const bolt = [[0.12, -1], [-0.55, 0.12], [-0.02, 0.12], [-0.14, 1], [0.55, -0.16], [0.02, -0.16]].map(([x, y]) => `${(72 + x * 34).toFixed(1)},${(62 + y * 34).toFixed(1)}`).join(' ');
const amber = R.rgb(R.AMBER);
// id, name, tooltip, icon
const ACTIONS = [
  ['setup', 'Setup', 'Your Tuya account. Shows the connection status. Press to open Tuya (not set up yet) or to reconnect.', R.icon('home', 72, 70, 40, R.AMBER)],
  ['switch', 'Switch', 'Turn a smart plug or switch on and off. Keys side by side for the same device join into one display.', R.icon('power', 72, 76, 34, R.AMBER)],
  ['light', 'Light', "Turn a smart light on and off. Glows in the bulb's own colour.", R.icon('bulb', 72, 74, 42, [255, 196, 110], true, 0.8)],
  ['brightness', 'Brightness', 'Light brightness. One key steps 25/50/75/100%. Keys side by side make a slider: each key jumps to its level.',
    `<rect x="20" y="58" width="104" height="22" rx="11" fill="rgb(46,46,56)"/><rect x="20" y="58" width="68" height="22" rx="11" fill="${amber}"/>${R.text(72, 118, '60%', 30, R.TEXT, 700)}`],
  ['power', 'Power Use', 'Live watts from a plug with an energy meter. Keys side by side add a graph.',
    `<polygon points="${bolt}" fill="${amber}" fill-opacity="0.18" stroke="${amber}" stroke-width="4.9" stroke-linejoin="round"/>${R.text(72, 126, 'W', 30, R.TEXT, 700)}`],
];

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const dir of ['plugin', 'static']) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  esbuild.buildSync({ ...BUNDLE, entryPoints: [path.join(ROOT, 'src', 'index.js')], outfile: path.join(OUT, 'plugin', 'index.js') });
  fs.cpSync(path.join(ROOT, 'src', 'assets'), path.join(OUT, 'plugin', 'assets'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'propertyInspector'), path.join(OUT, 'propertyInspector'), { recursive: true });

  await raster.init();
  const icon = (name, drawing) => fs.writeFileSync(path.join(OUT, 'static', `${name}.png`), raster.toPng(R.svgDoc(R.backdrop({ color: R.AMBER, glow: 0.8, cy: 72 }) + drawing)));
  icon('plugin', R.icon('plug', 72, 72, 40, R.AMBER, true));
  for (const [id, , , drawing] of ACTIONS) icon(id, drawing);

  const json = (file, data) => fs.writeFileSync(path.join(OUT, file), JSON.stringify(data, null, 2) + '\n');
  json('manifest.json', {
    Actions: ACTIONS.map(([id, Name, Tooltip]) => ({
      UUID: `${ID}.${id}`,
      Name,
      Tooltip,
      Icon: `static/${id}.png`,
      States: [{ Image: `static/${id}.png`, TitleAlignment: 'bottom', FontSize: '10', ShowTitle: false }],
      Controllers: [],
      Settings: {},
      DisableAutomaticStates: true,
      SupportedInMultiActions: false,
      UserTitleEnabled: false,
      VisibleInActionsList: true,
      PropertyInspectorPath: 'propertyInspector/index.html',
    })),
    SDKVersion: 1,
    Author: 'clarkyau',
    Name: NAME,
    Icon: 'static/plugin.png',
    CodePathWin: 'plugin/index.js',
    Description: DESCRIPTION,
    Category: NAME,
    CategoryIcon: 'static/plugin.png',
    Version: VERSION,
    URL: 'https://iot.tuya.com/',
    OS: [{ Platform: 'windows', MinimumVersion: '10' }],
    Software: { MinimumVersion: '3.10.188.226' },
    Nodejs: { Version: '20' },
  });
  json('en.json', { Name: NAME, Description: DESCRIPTION, Category: NAME, ...Object.fromEntries(ACTIONS.map(([id, Name, Tooltip]) => [`${ID}.${id}`, { Name, Tooltip }])) });
  addUpdater(OUT);
  console.log(`Built ${VERSION} -> ${OUT}`);
}

main().catch((e) => { console.error(e); process.exit(1); });

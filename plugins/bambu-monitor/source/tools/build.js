'use strict';
// Builds the plugin into dist/com.clarkyau.bambumonitor.sdPlugin. updater/release.js makes the zips.
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const { BUNDLE, addUpdater } = require('../updater/release');

const ROOT = path.join(__dirname, '..');
const VERSION = require('../package.json').version;
const ID = 'com.clarkyau.bambumonitor', NAME = 'Bambu Monitor';
const OUT = path.join(ROOT, 'dist', `${ID}.sdPlugin`);
const OLD_KEY = 'Kept for keys made with version 1. Use the actions above for new keys.';

// id, name, tooltip, icon (hidden from the list of actions when it isn't the id)
const ACTIONS = [
  ['setup', 'Setup', 'Sign in to your Bambu account. Shows the connection; press to refresh or retry.'],
  ['print', 'Print', 'Progress, time left, finish time, status, layer or job. Neighbouring Print keys join up.'],
  ['temp', 'Temperature', 'Nozzle, bed and chamber temperatures, or a temperature graph across keys.'],
  ['filament', 'Filament', 'Filament in use, AMS slots, external spool and humidity.'],
  ['controls', 'Controls', 'Pause / resume, stop, light and print speed.'],
  ['progress', 'Print progress (old)', OLD_KEY, 'print'],
  ['time', 'Time left (old)', OLD_KEY, 'print'],
  ['status', 'Printer status (old)', OLD_KEY, 'print'],
  ['infoboard', 'Info board (old)', OLD_KEY, 'print'],
  ['ams', 'AMS slot (old)', OLD_KEY, 'filament'],
  ['external', 'External spool (old)', OLD_KEY, 'filament'],
  ['amsunit', 'Whole AMS (old)', OLD_KEY, 'filament'],
  ['pause', 'Pause / Resume (old)', OLD_KEY, 'controls'],
  ['stop', 'Stop print (old)', OLD_KEY, 'controls'],
  ['light', 'Chamber light (old)', OLD_KEY, 'controls'],
  ['speed', 'Print speed (old)', OLD_KEY, 'controls'],
  ['pagejump', 'Go to page (internal)', 'Used by "Go to a page".', 'print'],
];

const manifest = {
  Actions: ACTIONS.map(([id, Name, Tooltip, icon = id]) => ({
    UUID: `${ID}.${id}`,
    Name,
    Tooltip,
    Icon: `static/actions/${icon}.png`,
    States: [{ Image: `static/keys/${icon}.png`, ShowTitle: false, TitleAlignment: 'bottom', FontSize: '10' }],
    Controllers: ['Keypad', 'Information'],
    UserTitleEnabled: false,
    SupportedInMultiActions: false,
    DisableAutomaticStates: true,
    VisibleInActionsList: icon === id,
    PropertyInspectorPath: 'pi/index.html',
    Settings: {},
  })),
  SDKVersion: 1,
  Author: 'clarkyau',
  Name: NAME,
  Description: 'Live Bambu Lab printer status and controls: progress, time, temperatures, AMS filament, alerts. Uses your Bambu cloud account.',
  Icon: 'static/plugin.png',
  Category: NAME,
  CategoryIcon: 'static/category.png',
  CodePathWin: 'plugin/index.js',
  Version: VERSION,
  OS: [{ Platform: 'windows', MinimumVersion: '10' }],
  Software: { MinimumVersion: '3.10.188.226' },
  Nodejs: { Version: '20' },
};

fs.rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true });
const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(OUT, to), { recursive: true });
copy('pi', 'pi');
copy('src/schema.js', 'pi/schema.js'); // the panel makes its form from the same list of settings
copy('static', 'static');
copy('src/assets', 'plugin/assets');
copy('LICENSES.txt', 'LICENSES.txt');
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
esbuild.buildSync({ ...BUNDLE, entryPoints: [path.join(ROOT, 'src', 'index.js')], outfile: path.join(OUT, 'plugin', 'index.js') });
addUpdater(OUT);
console.log(`Built ${VERSION} -> ${OUT}`);

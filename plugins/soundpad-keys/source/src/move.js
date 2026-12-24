'use strict';
// Moves the keys of the Ajazz store's Soundpad plugin to this one, and back. A key keeps its place, title, picture and
// settings: only the name of its action changes in the page's file. The Ajazz software has those files open, so
// move.exe closes it, changes them and opens it again.
//
// Files are read with the ...Sync functions: the others start four helper threads that stay and reserve 32 MB.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ID = 'com.clarkyau.soundpad';
const ACTIONS = { soundpadplay: 'play', soundpadplayrand: 'random', soundpadpause: 'pause', soundpadstop: 'stop', soundpadrecordptt: 'record' };
const NAMES = Object.entries(ACTIONS).map(([old, mine]) => ['com.hotspot.' + old, `${ID}.${mine}`]);
const [OLD, MINE] = [0, 1].map((i) => new RegExp(`"UUID"\\s*:\\s*"(${NAMES.map((pair) => pair[i].replace(/\./g, '\\.')).join('|')})"`, 'g')); // as move.exe does
const EXE = path.join(os.tmpdir(), 'soundpad-keys-move.exe'); // outside the plugins folder, because everything in there is stopped

class Moving {
  constructor(pluginDir) {
    this.plugins = path.dirname(pluginDir);
    this.profiles = path.join(this.plugins, '..', 'profiles');
    this.backup = path.join(pluginDir, 'moved-keys');
    this.result = path.join(pluginDir, 'moved.json');
    try { fs.rmSync(EXE, { force: true }); } catch (_) { /* from the last time, and still busy */ }
  }

  // How many keys there are of the old plugin and of this one, and how the last move went.
  async view() {
    const view = { old: 0, oldPages: 0, mine: 0, last: null, canGoBack: fs.existsSync(path.join(this.plugins, 'com.hotspot.soundpad.sdPlugin')) };
    for (const folders = [this.profiles]; folders.length; await new Promise(setImmediate)) { // so a key that is pressed meanwhile doesn't wait
      const folder = folders.pop();
      let text = '';
      try {
        for (const f of fs.readdirSync(folder, { withFileTypes: true })) if (f.isDirectory()) folders.push(path.join(folder, f.name));
        text = fs.readFileSync(path.join(folder, 'manifest.json'), 'latin1');
      } catch (_) { /* no page */ }
      const count = (names) => (text.match(names) || []).length;
      const old = count(OLD);
      view.old += old;
      view.oldPages += old ? 1 : 0;
      view.mine += count(MINE);
    }
    try { view.last = JSON.parse(fs.readFileSync(this.result, 'utf8')); } catch (_) { /* nothing was moved yet */ }
    return view;
  }

  start(back) {
    fs.copyFileSync(path.join(__dirname, 'move.exe'), EXE);
    const names = NAMES.flatMap(([old, mine]) => (back ? [mine, old] : [old, mine]));
    return new Promise((resolve, reject) => {
      // "detached", so it carries on when the software and this plugin stop.
      const p = spawn(EXE, [this.plugins, this.profiles, this.backup, this.result, back ? 'back' : 'here', ...names], { cwd: os.tmpdir(), detached: true, stdio: 'ignore', windowsHide: true });
      p.once('error', reject).once('spawn', () => { p.unref(); resolve(); });
    });
  }
}

module.exports = { Moving, NAMES };

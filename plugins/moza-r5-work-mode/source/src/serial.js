'use strict';
// Switches the base with moza.exe (helper/moza.cs), which runs only for this.
const { execFile } = require('child_process');
const path = require('path');

// target: null = the other mode; 0 = Work; 1 = Standby. relaunch: start Pit House afterwards.
// Resolves to { ok, before, after, error, ... } and never rejects.
function run({ target, relaunch }) {
  const args = [target === null ? 'toggle' : target === 1 ? 'standby' : 'work', relaunch ? 'open' : 'close'];
  const [exe, ...first] = process.env.MOZA_TEST_HELPER ? JSON.parse(process.env.MOZA_TEST_HELPER) : [path.join(__dirname, 'moza.exe')];
  return new Promise((resolve) => {
    execFile(exe, [...first, ...args], { windowsHide: true, timeout: 90000 }, (err, stdout) => {
      try { resolve(JSON.parse(stdout)); } catch (_) { resolve({ ok: false, error: err ? err.message : 'moza.exe gave no answer' }); }
    });
  });
}
module.exports = { run };

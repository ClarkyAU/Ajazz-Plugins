'use strict';
// Stands in for moza.exe in tests: notes what it was asked in MOZA_TEST_LOG and answers like a base would.
// The file MOZA_TEST_LOG.how can hold "crash", "nobase" or "slow".
const fs = require('fs');
const [target, open] = process.argv.slice(2);
const log = process.env.MOZA_TEST_LOG;
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
if (!log || read(log + '.how') === 'crash') process.exit(3);
const before = Number(read(log + '.mode') || 0);
const after = target === 'toggle' ? 1 - before : target === 'standby' ? 1 : 0;
fs.appendFileSync(log, `${target} ${open}\n`);
setTimeout(() => {
  if (read(log + '.how') === 'nobase') return console.log(JSON.stringify({ ok: false, error: 'The base was not found on USB' }));
  fs.writeFileSync(log + '.mode', String(after));
  console.log(JSON.stringify({ ok: true, port: 'COM3', error: null, replies: null, before, after }));
}, read(log + '.how') === 'slow' ? 2500 : 250);

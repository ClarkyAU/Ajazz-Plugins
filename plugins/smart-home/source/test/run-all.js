'use strict';
// node test/run-all.js: every test of the built plugin (npm run build), at the same time. "npm test" uses Node 20.8.1,
// the version inside the Ajazz software. The simulators need Python with tinytuya and tuya-connector-python
// (another Python: set PYTHON).
const { spawn } = require('child_process');
const path = require('path');
const TESTS = {
  'protocol 3.3, 3.4 and 3.5 (against tinytuya)': 'test/protocol.test.js',
  "cloud (signatures checked with Tuya's own code)": 'test/cloud.test.js',
  'devices, connections and the cloud together': 'test/hub.test.js',
  'the whole plugin in a pretend Ajazz host': 'test/e2e.test.js',
  'Update button': 'updater/update-test.js',
};
console.log(`Node ${process.version}${process.version === 'v20.8.1' ? '' : '  (the Ajazz software uses v20.8.1: run "npm test")'}`);
const run = ([name, file]) => new Promise((done) => {
  let output = '';
  const child = spawn(process.execPath, [file], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output += d; });
  child.on('close', (code) => {
    console.log(`\n=== ${name}${code ? ': FAILED' : ''} ===\n${output.trim()}`);
    done(code !== 0);
  });
});
Promise.all(Object.entries(TESTS).map(run)).then((failed) => {
  const n = failed.filter(Boolean).length;
  console.log(n ? `\n${n} of ${failed.length} test groups failed` : `\nAll ${failed.length} test groups passed`);
  process.exit(n ? 1 : 0);
});

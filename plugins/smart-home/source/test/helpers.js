'use strict';
// Shared by the tests: checks, waiting, simulated devices and a pretend Tuya cloud. Every test program has its own UDP
// ports, so they can run at the same time, and next to an installed plugin.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'); // with tinytuya and tuya-connector-python
const CREDS = { accessId: 'testaccessid1234', accessSecret: 'testsecret0987654321abcdef' };

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
  return !!ok;
}
function summary() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 5000, step = 50) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

const temp = [];
const tempDir = (name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  temp.push(dir);
  return dir;
};
const cleanTemp = () => { for (const dir of temp) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); };

/** The plugin's own files log to memory and save in a temporary folder. Call this before loading them. */
function captureLog() {
  const lines = [], dir = tempDir('smarthome-data-');
  const file = require.resolve('../src/log');
  require.cache[file] = { id: file, filename: file, loaded: true, exports: { log: (m) => lines.push(m), dir } };
  return { lines, dir };
}

/** A Python program that prints a line of JSON for everything that happens. */
function python(script, args) {
  const proc = spawn(PYTHON, [path.join(__dirname, 'sim', script), ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
  proc.on('error', (e) => console.log(`${PYTHON} does not start: ${e.message}`));
  const events = [];
  let buf = '';
  proc.stdout.on('data', (d) => {
    const lines = (buf + d).split('\n');
    buf = lines.pop();
    for (const line of lines) events.push(JSON.parse(line));
  });
  return { proc, events, stop: () => proc.kill() };
}

function jsonFile(data) {
  const file = path.join(tempDir('smarthome-test-'), 'devices.json');
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

/** Simulated devices. send({ id, dps }): switched elsewhere. send({ id, mode }): see tuya_sim.py. */
function startSim(devices) {
  const sim = python('tuya_sim.py', [jsonFile(devices)]);
  return {
    ...sim,
    send: (obj) => sim.proc.stdin.write(JSON.stringify(obj) + '\n'),
    ready: () => waitFor(() => sim.events.filter((e) => e.event === 'listening').length >= devices.length, 15000),
  };
}

/** A pretend Tuya cloud. reqs: every request it got. mode({ delay, error }): how it answers from now on. */
async function startCloud(devices) {
  const cloud = python('fake_cloud.py', [CREDS.accessId, CREDS.accessSecret, jsonFile(devices)]);
  const { port } = await waitFor(() => cloud.events[0], 15000) || {};
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    get reqs() { return cloud.events.slice(1); },
    stop: cloud.stop,
    mode: (m) => new Promise((done) => http.get(`${url}/mode?${encodeURIComponent(JSON.stringify(m))}`, (res) => res.resume().on('end', done))),
  };
}

module.exports = { CREDS, check, summary, sleep, waitFor, tempDir, cleanTemp, captureLog, startSim, startCloud };

'use strict';
// Runs icue.exe, which reads the devices, and starts it again when it stops. It stops by itself when we are gone.
const { spawn } = require('child_process');
const path = require('path');
const log = require('./log');

module.exports = (onState, onStopped) => {
  let child = null, timer = null, delay = 2000;
  const settings = {}; // told again to a new icue.exe

  function onLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch (e) { return log.warn('icue.exe said: ' + line.slice(0, 300)); }
    if (msg.type === 'state') { delay = 2000; onState(msg); }
    else log[msg.level]('icue.exe: ' + msg.msg);
  }

  function start() {
    clearTimeout(timer);
    const [exe, args] = process.env.ICUEBATTERY_HELPER_CMD ? JSON.parse(process.env.ICUEBATTERY_HELPER_CMD) : [path.join(__dirname, 'icue.exe'), []]; // the tests use their own
    let p;
    const stopped = (why) => {
      if (child !== p) return; // said already
      child = null;
      log.warn('icue.exe stopped (' + why + ')');
      timer = setTimeout(start, delay);
      delay = Math.min(delay * 2, 30000);
      onStopped();
    };
    try { p = child = spawn(exe, args, { windowsHide: true }); } catch (e) { child = p; return stopped(e.message); }
    let rest = '';
    p.stdout.setEncoding('utf8').on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      lines.forEach(onLine);
    });
    p.stderr.on('data', (d) => log.warn('icue.exe: ' + String(d).trim().slice(0, 500)));
    p.stdin.on('error', () => { }); // it has stopped: see exit
    p.on('error', (e) => stopped(e.message));
    p.on('exit', (code) => stopped('exit code ' + code));
    for (const name in settings) tell(name + ' ' + settings[name]);
  }

  function tell(line) { if (child) child.stdin.write(line + '\n'); }

  return {
    start, tell,
    set(name, value) { if (settings[name] !== value) { settings[name] = value; tell(name + ' ' + value); } },
    rescan() { if (child) tell('rescan'); else { delay = 2000; start(); } },
  };
};

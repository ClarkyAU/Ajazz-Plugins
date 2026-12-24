"use strict";
// Runs vitals.exe, which reads this PC, and starts it again when it stops. It stops by itself when we are gone.
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");
const log = require("./log");

const DELAYS = [2, 5, 15, 30, 60]; // seconds before another try

// onMessage gets every line it says; onStatus is called when `status` changed.
module.exports = (onMessage, onStatus) => {
  let child = null;
  let timer = null;
  let tries = 0;
  let startedAt = 0;
  let needs = "";
  const helper = { status: "starting", statusText: "Starting…", start, need, stop };

  function setStatus(status, text) {
    if (helper.status === status && helper.statusText === text) return;
    helper.status = status; // starting | running | error
    helper.statusText = text;
    onStatus();
  }

  function onLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch (_) { return log.warn("vitals.exe said: " + line.slice(0, 300)); }
    if (msg.type === "log") return log[msg.level]("vitals.exe: " + msg.msg);
    if (msg.type === "sample") setStatus("running", "");
    onMessage(msg);
  }

  function start() {
    const [exe, ...args] = process.env.SYSVITALS_COLLECTOR ? JSON.parse(process.env.SYSVITALS_COLLECTOR) : [path.join(__dirname, "vitals.exe")]; // the tests use their own
    let p;
    startedAt = Date.now();
    const stopped = (why) => {
      if (child !== p) return; // said already
      child = null;
      log.warn(`vitals.exe stopped (${why})`);
      setStatus("error", "Restarting…");
      if (Date.now() - startedAt > 60000) tries = 0;
      timer = setTimeout(start, DELAYS[Math.min(tries++, DELAYS.length - 1)] * 1000);
    };
    try { p = child = spawn(exe, args, { windowsHide: true }); } catch (e) { child = p; return stopped(e.message); }
    readline.createInterface({ input: p.stdout }).on("line", onLine);
    p.stderr.on("data", (d) => log.warn("vitals.exe: " + String(d).trim().slice(0, 500)));
    p.stdin.on("error", () => {}); // it has stopped: see exit
    p.on("error", (e) => stopped(e.message));
    p.on("exit", (code) => stopped("exit code " + code));
    if (needs) p.stdin.write(needs + "\n");
  }

  // Tells it what the keys show now.
  function need(list) {
    const line = ["need", ...list].join(" ");
    if (line === needs) return;
    needs = line;
    if (child) child.stdin.write(line + "\n");
  }

  function stop() {
    clearTimeout(timer);
    if (child) child.stdin.end();
    child = null;
  }

  return helper;
};

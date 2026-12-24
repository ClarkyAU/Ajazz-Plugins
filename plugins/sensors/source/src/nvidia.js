"use strict";
// For NVIDIA cards whose driver library vitals.exe could not use: reads nvidia-smi, which comes with every driver.
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");
const log = require("./log");

const FULL = ["pci.bus_id", "temperature.gpu", "power.draw", "power.limit", "fan.speed", "clocks.gr", "clocks.mem"];
const BASIC = ["pci.bus_id", "temperature.gpu", "power.draw", "fan.speed", "clocks.gr"]; // very old drivers
const NAMES = { "temperature.gpu": "temp", "power.draw": "power", "power.limit": "powerLimit", "fan.speed": "fanPct", "clocks.gr": "clock", "clocks.mem": "memClock" };

function find() {
  const system = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
  const drivers = path.join(system, "DriverStore", "FileRepository");
  const folders = [system, path.join(process.env.ProgramFiles || "C:\\Program Files", "NVIDIA Corporation", "NVSMI")];
  try { folders.push(...fs.readdirSync(drivers).filter((d) => /^nv/i.test(d)).map((d) => path.join(drivers, d))); } catch (_) {}
  return folders.map((f) => path.join(f, "nvidia-smi.exe")).find((f) => fs.existsSync(f));
}

// "00000000:01:00.0, 45, 30.12, 200.00, [N/A], 210, 405"
function parseLine(line, fields) {
  const parts = line.split(",");
  const bus = /^[0-9a-f]+:([0-9a-f]+):/i.exec(parts[0]);
  if (!bus || parts.length < fields.length) return null;
  const card = { bus: parseInt(bus[1], 16), at: Date.now() };
  fields.forEach((f, i) => { if (Number.isFinite(parseFloat(parts[i])) && NAMES[f]) card[NAMES[f]] = parseFloat(parts[i]); });
  return card;
}

class NvidiaSmi {
  constructor() {
    this.fields = FULL;
    this.cards = new Map(); // by bus number
    this.failures = 0;
  }

  setWanted(on) {
    if (on === !!this.wanted) return;
    this.wanted = on;
    if (on) this.start();
    else if (this.proc) this.proc.kill();
  }

  start() {
    if (this.proc || !this.wanted) return;
    const [exe, ...args] = process.env.SYSVITALS_NVIDIA_SMI ? JSON.parse(process.env.SYSVITALS_NVIDIA_SMI) : [find()]; // the tests use their own
    log.info(exe ? "Using nvidia-smi for NVIDIA readings" : "nvidia-smi was not found");
    if (!exe) return;
    const fields = this.fields;
    let worked = false;
    let said = "";
    const proc = (this.proc = spawn(exe, [...args, "--query-gpu=" + fields.join(","), "--format=csv,noheader,nounits", "-lms", "1000"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
    readline.createInterface({ input: proc.stdout }).on("line", (line) => {
      const card = parseLine(line, fields);
      if (!card) return (said = line);
      worked = true;
      this.failures = 0;
      this.cards.set(card.bus, card);
    });
    proc.on("error", (e) => log.warn("nvidia-smi did not start: " + e.message));
    proc.on("close", () => {
      this.proc = null;
      if (!this.wanted) return;
      log.warn("nvidia-smi stopped: " + said.slice(0, 300));
      if (!worked) this.fields = BASIC;
      if (++this.failures < 6) setTimeout(() => this.start(), 2000 * this.failures);
    });
  }

  get(bus) {
    const card = this.cards.get(bus);
    return card && Date.now() - card.at < 5000 ? card : null;
  }
  any() {
    for (const bus of this.cards.keys()) if (this.get(bus)) return this.get(bus);
    return null;
  }
}

module.exports = { NvidiaSmi, parseLine, FULL };

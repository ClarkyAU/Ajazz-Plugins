"use strict";
// LibreHardwareMonitor. The Setup key chooses how to read it: through its web server (which only this PC can reach), or
// from the log file it writes. Also installs it, changes how it shares its readings, and starts it.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const web = require("../updater/web");
const log = require("./log");
const openWithWindows = require("./open");

// What it calls a kind of sensor -> our type and the unit
const KINDS = {
  temperature: ["temp", "°C"], fan: ["fan", "RPM"], voltage: ["volt", "V"], power: ["power", "W"], clock: ["clock", "MHz"],
  load: ["usage", "%"], control: ["usage", "%"], level: ["usage", "%"], humidity: ["usage", "%"], current: ["current", "A"],
  frequency: ["clock", "Hz"], throughput: ["rate", "B/s"], data: ["data", "GB"], smalldata: ["smalldata", "MB"],
  energy: ["energy", "mWh"], noise: ["noise", "dBA"], flow: ["flow", "L/h"], factor: ["other", ""], timespan: ["other", "s"],
};
function sensor(id, hw, name, kind, v) {
  const [type, unit] = KINDS[String(kind).toLowerCase()] || ["other", ""];
  return { id, hw, name, type, unit, v };
}

// The tree from its web server as a list of sensors.
function parseTree(node, hw = "", list = []) {
  if (node.HardwareId) hw = node.Text;
  if (node.SensorId) {
    const v = typeof node.RawValue === "number" ? node.RawValue : parseFloat(String(node.Value).replace(",", "."));
    if (Number.isFinite(v)) list.push(sensor("lhm:" + node.SensorId, hw, node.Text, node.Type, v));
  }
  for (const child of node.Children || []) parseTree(child, hw, list);
  return list;
}

// One line of its log file; a name with a comma is in quotes.
const csvSplit = (line) => [...`,${line}`.matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] != null ? m[1].replace(/""/g, '"') : m[2]));

// The log file has no names for the hardware, so they come from the ids: /lpc/nct6798d/0/fan/1
const HARDWARE = [[/cpu$/, "CPU"], [/^gpu/, "GPU"], [/ram$/, "Memory"], [/^nic$/, "Network"], [/^battery$/, "Battery"], [/^psu$/, "Power supply"]];
function hardwareName([kind = "other", part]) {
  if (/^(lpc|motherboard)$/.test(kind)) return part ? `Motherboard (${part.toUpperCase()})` : "Motherboard";
  if (/^(nvme|hdd|ssd|storage)/.test(kind)) return `Drive ${part || ""}`.trim();
  const known = HARDWARE.find(([test]) => test.test(kind));
  return known ? known[1] : kind[0].toUpperCase() + kind.slice(1);
}

// The first two lines of the log file (ids and names) and its last one.
function parseLog(ids, names, values) {
  names = csvSplit(names);
  values = csvSplit(values);
  return csvSplit(ids).map((id, i) => {
    const parts = id.toLowerCase().split("/").filter(Boolean);
    return i && id && sensor("lhm:" + id, hardwareName(parts), names[i] || id, parts[parts.length - 2], parseFloat(values[i]));
  }).filter((s) => s && Number.isFinite(s.v));
}

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

class Lhm {
  // onReadings gets a list of sensors; onChange is called when anything else here changed.
  constructor(onReadings, onChange) {
    this.onReadings = onReadings;
    this.onChange = onChange;
    this.port = 8085;
    this.mode = "web"; // web | log
    this.connected = false;
    this.error = "";
    this.installing = null; // { apply, step, done, error, at }
    this.dir = process.env.SYSVITALS_LHM_DIR || path.join(process.env.ProgramW6432 || "C:\\Program Files", "LibreHardwareMonitor");
    this.exe = path.join(this.dir, "LibreHardwareMonitor.exe");
  }

  get installed() {
    return fs.existsSync(this.exe);
  }

  // How it is set to share its readings. The file can be large, so it is only read again when it changed.
  get config() {
    const file = path.join(this.dir, "LibreHardwareMonitor.config");
    try {
      const { mtimeMs } = fs.statSync(file);
      if (mtimeMs !== this.configAt) {
        const xml = fs.readFileSync(file, "utf8");
        const get = (key) => (new RegExp(`key="${key}"\\s+value="([^"]*)"`).exec(xml) || [])[1];
        this.lastConfig = { web: get("runWebServerMenuItem") === "true", log: get("logSensorsMenuItem") === "true", port: Number(get("listenerPort") || 8085) };
        this.configAt = mtimeMs;
      }
      return this.lastConfig;
    } catch (_) {
      return null; // not started yet
    }
  }

  // wanted: a key needs it. running: the program was seen running.
  configure({ port, mode, wanted, running }) {
    const asked = [port, mode, wanted].join();
    if (asked !== this.asked) {
      Object.assign(this, { asked, port, mode, wanted, running, logFile: null });
      this.setConnected(false, "");
      this.pollIn(0);
    } else if (running !== this.running) {
      this.running = running;
      if (running) this.pollIn(0);
    }
  }

  pollIn(ms) {
    clearTimeout(this.timer);
    if (this.wanted) this.timer = setTimeout(() => this.poll(), ms);
  }

  async poll() {
    const { asked } = this;
    let list = null;
    let error = "";
    try {
      list = this.mode === "log" ? this.readLog() : await this.readWeb();
    } catch (e) {
      error = e.message;
    }
    if (asked !== this.asked) return; // it was set to something else meanwhile
    this.setConnected(!!list, error, list);
    if (list) this.onReadings(list);
    this.pollIn(list ? 2000 : this.running ? 5000 : 30000);
  }

  setConnected(connected, error, list) {
    if (connected === this.connected && error === this.error) return;
    Object.assign(this, { connected, error });
    const how = this.mode === "log" ? "log file" : `web server on port ${this.port}`;
    if (connected) log.info(`LibreHardwareMonitor connected through its ${how} (${list.length} sensors)`);
    else if (error) log.info(`LibreHardwareMonitor's ${how}: ${error}`);
    this.onChange();
  }

  async readWeb() {
    const { status, body } = await web.get(`http://127.0.0.1:${this.port}/data.json`, { limit: 32 * 1024 * 1024, timeout: 1500 }).catch((e) => {
      throw e.code === "ECONNREFUSED" ? new Error("not running or web server off") : e;
    });
    if (status !== 200) throw new Error(status === 401 ? "the web server asks for a password" : `it answered ${status}`);
    return parseTree(JSON.parse(body));
  }

  // The last line of the newest log file. Only its first and last part are read: it can be large.
  readLog() {
    if (!fs.existsSync(this.dir)) throw new Error("its folder was not found");
    const files = fs.readdirSync(this.dir).filter((f) => /^LibreHardwareMonitorLog-.*\.csv$/i.test(f)).map((name) => ({ name, ...fs.statSync(path.join(this.dir, name)) }));
    if (!files.length) throw new Error("no log file yet (logging off?)");
    const { name, mtimeMs, size } = files.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a));
    if (Date.now() - mtimeMs > 15000) throw new Error("log file not updating (not running?)");
    const file = fs.openSync(path.join(this.dir, name));
    try {
      const read = (from, length) => {
        const part = Buffer.alloc(length);
        return part.toString("utf8", 0, fs.readSync(file, part, 0, length, from)).replace(/^\uFEFF/, "").split(/\r?\n/);
      };
      if (!this.logFile || this.logFile.name !== name) {
        const [ids, names, first] = read(0, Math.min(size, 512 * 1024));
        if (!first) throw new Error("log file has no readings yet");
        this.logFile = { name, ids, names };
      }
      const tail = Math.min(size, 64 * 1024);
      const last = read(size - tail, tail).filter((l) => l.trim()).pop();
      return parseLog(this.logFile.ids, this.logFile.names, last);
    } finally {
      fs.closeSync(file);
    }
  }

  // Its startup task starts it with admin rights without asking.
  start() {
    log.info("Starting LibreHardwareMonitor");
    const itself = () => this.installed && openWithWindows(this.exe);
    spawn("schtasks.exe", ["/Run", "/TN", "LibreHardwareMonitor"], { windowsHide: true, stdio: "ignore" })
      .on("error", itself)
      .on("exit", (code) => code && itself());
  }

  // Installs or updates it, or with `apply` only switches it to the chosen way of sharing. Windows asks for permission.
  install(apply) {
    if (this.installing && !this.installing.done) return;
    const set = (state) => {
      if (this.installing && this.installing.step === state.step && this.installing.done === state.done) return;
      this.installing = { apply, step: state.step, done: state.done, error: state.error || "", at: Date.now() };
      this.onChange();
    };
    // The script lies in the plugin's folder, where any program can change it while Windows asks for permission. So what gets
    // permission is this command: it reads the script once and runs what it read, if that is the text this plugin holds.
    const text = require("../helper/install-lhm.ps1"); // the build puts its text here
    const script = path.join(log.dir, "runtime", "install-lhm.ps1");
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, text);
    const hash = crypto.createHash("sha256").update(text).digest("hex");
    const user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
    const run = `$b = [IO.File]::ReadAllBytes(${quote(script)}); ` +
      `if ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)).Replace('-', '') -ne '${hash}') { exit 9 }; ` +
      `& ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($b))) -Port ${this.port} -Mode ${this.mode} -User ${quote(user)}${apply ? " -ConfigOnly" : ""}`;
    const system = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const [exe, ...args] = process.env.SYSVITALS_INSTALL_SHELL ? JSON.parse(process.env.SYSVITALS_INSTALL_SHELL) : [system]; // the tests use their own
    const command = `exit (Start-Process -FilePath ${quote(system)} -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList ${quote(`-NoProfile -ExecutionPolicy Bypass -Command "${run}"`)}).ExitCode`;
    log.info(`${apply ? "Switching" : "Installing"} LibreHardwareMonitor (${this.mode}), asking Windows for permission`);
    set({ step: "Waiting for Windows permission", done: false });

    // The script says how far it is in a file, in a folder that only administrators can write to.
    const started = Date.now();
    const read = () => {
      try {
        const state = JSON.parse(fs.readFileSync(path.join(this.dir + ".setup", "status.json"), "utf8"));
        if (state.at >= started) set(state);
      } catch (_) {} // not there yet, or half written
    };
    const watch = setInterval(read, 500);
    let errors = "";
    const ended = (why) => {
      clearInterval(watch);
      fs.rmSync(path.dirname(script), { recursive: true, force: true });
      read();
      if (!this.installing.done) set({ step: "Failed", done: true, error: /cancel/i.test(errors) ? "Windows permission was not given" : (errors.trim().split("\n")[0] || why).slice(0, 200) });
      if (this.installing.error) log.warn("LibreHardwareMonitor was not " + (apply ? "switched: " : "installed: ") + this.installing.error);
      else log.info("LibreHardwareMonitor was " + (apply ? "switched" : "installed") + " and started");
      this.logFile = null;
      this.pollIn(3000);
      setTimeout(this.onChange, 60500); // an error is not shown for ever
    };
    const shell = spawn(exe, [...args, "-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    shell.stderr.on("data", (d) => (errors += d));
    shell.on("error", (e) => ended(e.message));
    shell.on("close", (code) => ended(code === 9 ? "another program changed the installer" : `stopped (code ${code})`));
  }
}

module.exports = { Lhm, parseTree, parseLog, csvSplit, sensor };

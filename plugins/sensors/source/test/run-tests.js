"use strict";
// End-to-end tests: runs the built plugin against a fake Ajazz host, with made-up readings instead of vitals.exe. Checks
// every key picture against what the software can draw, checks what the settings panel is told, and writes pictures of
// the whole deck to test/out/. The scenarios run at the same time.

const fs = require("fs");
const net = require("net");
const path = require("path");
const { FakeHost, sleep, reportedPosition } = require("./fake-host");
const { checkImage } = require("./check-svg");
const { writePreview } = require("./preview");
const { startFakeLhm, tree } = require("./fake-lhm");
const { realPosition, buildGroups } = require("../src/layout");
const { parseLine, FULL } = require("../src/nvidia");
const { Store, HIST, pickCpuSensor, CPU_TEMP_PREFS } = require("../src/store");
const { resample } = require("../src/render");
const { Lhm, parseTree, parseLog, csvSplit } = require("../src/lhm");

// A fake LibreHardwareMonitor log file, written the way its Logger writes it.
function startFakeLog(dir) {
  const ids = ["/amdcpu/0/temperature/2", "/amdcpu/0/power/0", "/lpc/nct6798d/0/fan/1", "/lpc/nct6798d/0/voltage/0", "/gpu-amd/0/temperature/0"];
  const names = ["Core (Tctl/Tdie)", "Package", "Fan #2", "Vcore", "GPU Core"];
  const d = new Date();
  const file = path.join(dir, `LibreHardwareMonitorLog-${d.toISOString().slice(0, 10)}.csv`);
  fs.writeFileSync(file, "," + ids.join(",") + "\r\n" + "Time," + names.map((n) => `"${n}"`).join(",") + "\r\n");
  const row = () => {
    const t = Date.now() / 1000;
    const v = [55 + 10 * Math.sin(t / 7), 48 + 20 * Math.sin(t / 5), 950 + 120 * Math.sin(t / 9), 1.2 + 0.1 * Math.sin(t), 52];
    fs.appendFileSync(file, new Date().toLocaleString("en-US") + "," + v.map((x) => String(x)).join(",") + "\r\n");
  };
  row();
  const timer = setInterval(row, 1000);
  return { file, stop: () => clearInterval(timer) };
}
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) fs.unlinkSync(path.join(OUT, f));

let failures = 0;
const results = [];
function ok(name, cond, detail) {
  results.push(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? "\n      " + detail : ""}`);
  if (!cond) failures++;
}

// ------------------------------------------------------------------ unit checks
function unitTests() {
  // key positions: the hardware order quirk, both directions
  let roundTrip = true;
  for (let col = 0; col < 6; col++)
    for (let row = 0; row < 3; row++) {
      const p = realPosition(reportedPosition(col, row));
      if (p.col !== col || p.row !== row) roundTrip = false;
    }
  ok("key position mapping round-trips for all 18 keys", roundTrip);
  ok("reported {column:2,row:0} is real column 5 row 3 (as seen in the TrueNAS log)", JSON.stringify(realPosition({ column: 2, row: 0 })) === JSON.stringify({ col: 4, row: 2 }));
  ok("side screen is reported normally", JSON.stringify(realPosition({ column: 5, row: 1 })) === JSON.stringify({ col: 5, row: 1 }));

  // grouping never joins the main keys and the side screen
  const g = buildGroups([
    { context: "a", device: "d", col: 4, row: 0, joinKey: "cpu" },
    { context: "b", device: "d", col: 5, row: 0, joinKey: "cpu" },
  ]);
  ok("main keys and side screen never join", g.length === 2);
  const at = (col, row, more) => ({ context: `${col},${row}`, device: "d", col, row, joinKey: "cpu", ...more });
  const shape = (keys) => buildGroups(keys).map((x) => `${x.keys[0].context} ${x.w}x${x.h}`).join(" / ");
  ok("an L of keys splits into the largest rectangle and the rest", shape([at(0, 0), at(0, 1), at(0, 2), at(1, 0), at(1, 1), at(1, 2), at(2, 0)]) === "0,0 2x3 / 2,0 1x1");
  ok("a key that must not join stays alone", shape([at(0, 0), at(1, 0, { solo: true }), at(2, 0)]) === "0,0 1x1 / 1,0 1x1 / 2,0 1x1");

  // nvidia-smi output parsing
  const d = parseLine("00000000:0A:00.0, 45, 30.12, 200.00, [N/A], 210, 405", FULL);
  ok("nvidia-smi line parses (bus, temp, power, N/A fan)", d && d.bus === 10 && d.temp === 45 && d.power === 30.12 && d.fanPct === undefined && d.memClock === 405);

  // CPU temperature sensor picking
  const temp = (id, hw, name) => ({ id, hw, name, type: "temp", v: 60 });
  const pick = (...list) => (pickCpuSensor(list, "temp", CPU_TEMP_PREFS) || {}).id;
  const board = temp("hwi:1", "ASUS PRIME B550 (Nuvoton NCT6798D)", "CPU");
  const tdie = temp("hwi:2", "CPU [#0]: AMD Ryzen 5 5600X: Enhanced", "CPU (Tctl/Tdie)");
  ok("CPU temperature prefers HWiNFO's Tctl/Tdie over the motherboard CPU reading", pick(board, tdie, temp("hwi:3", "GPU [#0]: NVIDIA GeForce RTX 3070", "GPU Temperature")) === "hwi:2");
  ok("CPU temperature picks LibreHardwareMonitor's CPU Package", pick(temp("a", "Intel Core i7-12700K", "Core Max"), temp("b", "Intel Core i7-12700K", "CPU Package")) === "b");
  const amd = temp("amd:cpu-temp", "CPU (AMD driver)", "CPU Temperature");
  ok("CPU temperature from the AMD graphics driver is used when nothing better is running", pick(amd) === "amd:cpu-temp");
  ok("HWiNFO's CPU reading wins over the AMD driver's", pick(amd, tdie) === "hwi:2");

  // LibreHardwareMonitor web server tree
  const lr = parseTree(tree());
  const tctl = lr.find((r) => r.id === "lhm:/amdcpu/0/temperature/2");
  ok("LibreHardwareMonitor data.json is read (CPU Tctl under the CPU)", tctl && tctl.hw === "AMD Ryzen 7 5700X" && tctl.type === "temp" && tctl.v > 0, JSON.stringify(tctl));
  ok("LibreHardwareMonitor sub-hardware names are kept (fan under the Nuvoton chip)", lr.some((r) => r.type === "fan" && r.hw === "Nuvoton NCT6798D"));

  // LibreHardwareMonitor log file
  ok("log CSV split keeps quoted commas", JSON.stringify(csvSplit('Time,"Fan, front","CPU"')) === JSON.stringify(["Time", "Fan, front", "CPU"]));
  const lg = parseLog(",/amdcpu/0/temperature/2,/lpc/nct6798d/0/fan/1,/nvme/0/load/30", 'Time,"Core (Tctl/Tdie)","Fan #2","Used Space"', "10/19/2026 13:40:01,61.25,1012,");
  ok("log line is read (temperature, fan; empty value skipped)", lg.length === 2 && lg[0].type === "temp" && lg[0].v === 61.25 && lg[0].hw === "CPU" && lg[1].type === "fan" && /Motherboard/.test(lg[1].hw), JSON.stringify(lg));
  ok("log and web server give the same sensor ids (Sensor keys keep working when switching)", lg[0].id === "lhm:/amdcpu/0/temperature/2" && tctl.id === lg[0].id);

  // history resampling
  const r = resample([1, 1, 3, 3, NaN, NaN], 3);
  ok("graph resampling averages buckets and keeps gaps", r[0] === 1 && r[1] === 3 && Number.isNaN(r[2]));

  // store: drive letters map to physical disks; "All" sums
  const s = new Store();
  const sample = { cpu: { load: 10, cores: [10] }, mem: { total: 100, avail: 40 }, disks: [{ id: "0 C:", act: 5, rd: 10, wr: 1 }, { id: "1 D: E:", act: 50, rd: 20, wr: 2 }], net: {} };
  s.add(sample);
  ok("drive E: maps to physical disk '1 D: E:'", s.diskFor("E:").id === "1 D: E:");
  const all = s.diskFor("*");
  ok("All drives: busiest activity, summed speeds", all.act === 50 && all.rd === 30 && all.wr === 3);

  // history
  s.series("sensor:hwi:1", 60);
  s.addSensors([{ id: "hwi:1", hw: "", name: "Fan", type: "fan", unit: "RPM", v: 900 }, { id: "hwi:2", hw: "", name: "Fan 2", type: "fan", unit: "RPM", v: 100 }]);
  for (let i = 0; i < 10; i++) s.add({ ...sample, cpu: { load: i }, disks: i < 5 ? sample.disks : sample.disks.slice(0, 1) });
  ok("history keeps the newest values in order", s.series("cpu", 4).join() === "6,7,8,9");
  ok("the cores stay known while no key asks for them", s.cur.cpu.cores.length === 1 && s.cur.cpu.load === 9);
  ok("a disk that goes away leaves a gap, not a flat line", s.series("disk:1 D: E::rd", 7).join() === "20,20,NaN,NaN,NaN,NaN,NaN");
  ok("only sensors on a key are remembered", s.series("sensor:hwi:1", 2).join() === "900,900" && !s.hist.has("sensor:hwi:2"));
  for (let i = 0; i < HIST + 10; i++) s.add({ ...sample, disks: sample.disks.slice(0, 1) });
  ok("the history of something that is gone is thrown away in the end", !s.hist.has("disk:1 D: E::rd") && s.series("cpu", HIST).every((v) => v === 10));
}

// The settings file of LibreHardwareMonitor can be large, so it must not be read again and again.
function configTest() {
  const lhm = new Lhm(() => {}, () => {});
  lhm.dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "sysvitals-test-"));
  const file = path.join(lhm.dir, "LibreHardwareMonitor.config");
  const write = (port, seconds) => { fs.writeFileSync(file, `<add key="runWebServerMenuItem" value="true" /><add key="listenerPort" value="${port}" />`); fs.utimesSync(file, seconds, seconds); };
  const none = lhm.config;
  write(8085, 1000);
  const real = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (...a) => { reads++; return real(...a); };
  const first = [lhm.config, lhm.config, lhm.config].pop().port;
  write(9000, 2000);
  const second = [lhm.config, lhm.config].pop();
  fs.readFileSync = real;
  fs.rmSync(lhm.dir, { recursive: true });
  ok("LibreHardwareMonitor's settings are read once, and again when they changed", none === null && first === 8085 && second.port === 9000 && second.web && !second.log && reads === 2, `${reads} reads`);
}

// ------------------------------------------------------------------ scenarios
const row = (action, r, cols, settings) => cols.map((c) => ({ action, col: c, row: r, settings: typeof settings === "function" ? settings(c) : settings || {} }));

// The text by which a picture is recognised, which can have another text to its right
const SHOWS = {
  load: "CPU|GPU|iGPU", temp: "TEMP", clock: "CLOCK", vram: "VRAM|SHARED", power: "POWER", fan: "FAN", down: "DOWN", up: "UP", activity: "DISK", read: "READ", uptime: "UPTIME",
  used: "RAM", amount: "USED", battery: "BATTERY", space: "SPACE", top: "TOP", cores: "CORES|CORE \\d+|\\d+–\\d+", status: "SETUP", summary: "CPU \\| \\d+ \\| RAM", both: "[\\d.]+ \\| [KMG]b/s", rw: "[\\d.]+ \\| [KMG]B/s",
};
const isGraph = (image) => image.includes("<polyline") && !image.includes('x="72"'); // single values are centred

const SCENARIOS = [
  {
    name: "1-automatic-rows",
    title: "Automatic layouts: one row per key type (desktop, NVIDIA + HWiNFO)",
    profile: "desktop",
    keys: [...row("cpu", 0, [0, 1, 2, 3, 4]), ...row("gpu", 1, [0, 1, 2, 3, 4]), ...row("network", 2, [0, 1]), ...row("disk", 2, [2, 3, 4]), ...row("system", 0, [5]), ...row("system", 1, [5]), ...row("system", 2, [5])],
    expect: { "0,0": "load", "1,0": "temp", "2,0": "clock", "3,0": "graph", "4,0": "graph", "0,1": "load", "1,1": "temp", "2,1": "vram", "0,2": "down", "1,2": "up", "2,2": "activity", "3,2": "read", "4,2": "graph", "5,0": "summary", "5,1": "uptime", "5,2": "graph" },
  },
  {
    name: "2-blocks-laptop",
    title: "Blocks: CPU 3x3, memory 2x2, network row (laptop, AMD + Intel graphics, battery)",
    profile: "laptop",
    keys: [
      ...row("cpu", 0, [0, 1, 2]),
      ...row("cpu", 1, [0, 1, 2]),
      ...row("cpu", 2, [0, 1, 2]),
      ...row("memory", 0, [3, 4]),
      ...row("memory", 1, [3, 4]),
      ...row("network", 2, [3, 4]),
      { action: "system", col: 5, row: 0, settings: { show: "battery" } },
      { action: "gpu", col: 5, row: 1, settings: { show: "temp" } },
      { action: "disk", col: 5, row: 2, settings: { show: "space" } },
    ],
    expect: { "0,0": "load", "1,0": "temp", "2,0": "clock", "0,1": "graph", "0,2": "cores", "3,0": "used", "4,0": "amount", "3,1": "graph", "5,0": "battery", "5,1": "temp", "5,2": "space" },
  },
  {
    name: "3-every-choice",
    title: "Chosen per key: GPU details, disks, network, apps, sensors",
    profile: "desktop",
    keys: [
      { action: "gpu", col: 0, row: 0, settings: { show: "power" } },
      { action: "gpu", col: 1, row: 0, settings: { show: "fan" } },
      { action: "gpu", col: 2, row: 0, settings: { show: "clock" } },
      { action: "gpu", col: 3, row: 0, settings: { show: "vram", gpu: "00000000_0000E1A2" } },
      { action: "gpu", col: 4, row: 0, settings: { show: "temp", tempUnit: "F" } },
      { action: "disk", col: 0, row: 1, settings: { show: "free", drive: "D:" } },
      { action: "disk", col: 1, row: 1, settings: { show: "rw" } },
      { action: "disk", col: 2, row: 1, settings: { show: "write", drive: "*" } },
      { action: "network", col: 3, row: 1, settings: { show: "link" } },
      { action: "network", col: 4, row: 1, settings: { show: "ip" } },
      { action: "cpu", col: 0, row: 2, settings: { show: "top" } },
      { action: "memory", col: 1, row: 2, settings: { show: "top" } },
      { action: "sensor", col: 2, row: 2, settings: { sensor: "hwi:E0001-0-3000000" } },
      { action: "sensor", col: 3, row: 2, settings: { sensor: "hwi:E0001-0-2000003" } },
      { action: "sensor", col: 4, row: 2, settings: { sensor: "hwi:F0000300-0-7000000", join: false } },
      { action: "cpu", col: 5, row: 0, settings: { show: "power" } },
      { action: "cpu", col: 5, row: 1, settings: { show: "cores" } },
      { action: "memory", col: 5, row: 2, settings: { show: "commit" } },
    ],
    expect: { "0,0": "power", "1,0": "fan", "3,0": "vram", "1,1": "rw", "0,2": "top", "2,2": /RPM/, "3,2": "graph", "4,2": /W$|W \|/, "5,1": "cores" },
    during: async (host, sc) => {
      sc.panels = {};
      for (const [name, col, row] of [["gpu", 0, 0], ["disk", 0, 1], ["network", 3, 1], ["sensor", 2, 2], ["cpu", 0, 2]]) {
        host.piMessages = [];
        host.openPI(host.contextAt(col, row));
        await sleep(700);
        sc.panels[name] = host.piMessages;
      }
    },
  },
  {
    name: "4-graphs",
    title: "Wide graphs: 5-key CPU cores, 4-key network graph, 3-key GPU graph, sensor graph",
    profile: "desktop",
    keys: [
      ...row("cpu", 0, [0, 1, 2, 3, 4], { show: "cores" }),
      { action: "network", col: 0, row: 1, settings: { show: "both" } },
      ...row("network", 1, [1, 2, 3, 4], { show: "graph", graphTime: "60" }),
      ...row("gpu", 2, [0, 1, 2], { show: "graph" }),
      ...row("sensor", 2, [3, 4], { show: "graph", sensor: "hwi:F0000300-0-1000000", label: "CPU" }),
      ...row("system", 0, [5]),
      { action: "system", col: 5, row: 1, settings: { show: "procs" } },
      { action: "system", col: 5, row: 2, settings: { show: "battery" } },
    ],
    expect: { "0,0": "cores", "4,0": "cores", "0,1": "both", "1,1": "graph", "0,2": "graph", "4,2": "graph", "5,2": /^No battery/ }, // 4,2: the newest values; a sensor is remembered from when its key is shown
    // all keys go away, as when another page is shown
    during: async (host, sc) => {
      const before = host.events.length;
      for (const context of host.keys.keys()) host.hide(context);
      await sleep(700);
      sc.sentHidden = host.events.slice(before + 5).filter((e) => e.event === "setImage").length;
    },
  },
  {
    name: "5-no-sensors-nvidia-smi",
    title: "Older PC: no sensor app, NVIDIA readings through nvidia-smi",
    profile: "bare",
    keys: [...row("cpu", 0, [0, 1, 2, 3, 4], (c) => ({ show: ["load", "temp", "power", "clock", "graph"][c] })), ...row("gpu", 1, [0, 1, 2, 3, 4], (c) => ({ show: ["load", "temp", "power", "fan", "clock"][c] })), ...row("sensor", 2, [0]), ...row("disk", 2, [1, 2], (c) => ({ show: c === 1 ? "space" : "free", drive: "F:" })), ...row("memory", 2, [3, 4])],
    expect: { "1,0": /^Add the/, "0,2": /^Add the/, "3,2": "used" },
    pi: [0, 0],
  },
  {
    name: "7-setup-lhm",
    title: "Setup key: LibreHardwareMonitor connected (your Ryzen 7 5700X + RX 9070 XT)",
    profile: "ryzen",
    env: { FAKE_APPS: '{"lhm":true}' },
    before: async (sc) => {
      sc.server = await startFakeLhm(0);
      sc.globals = { source: "auto", lhmPort: sc.server.address().port };
    },
    after: async (sc) => sc.server.close(),
    keys: [
      ...row("cpu", 0, [0, 1, 2, 3, 4]),
      ...row("gpu", 1, [0, 1, 2], (c) => ({ show: ["load", "temp", "hot"][c] })),
      ...row("sensor", 1, [3, 4], (c) => ({ sensor: "lhm:/lpc/nct6798d/0/fan/1", label: c === 3 ? "CPU fan" : "" })),
      ...row("memory", 2, [0, 1]),
      ...row("network", 2, [2, 3, 4]),
      { action: "setup", col: 5, row: 0 },
      { action: "cpu", col: 5, row: 1, settings: { show: "temp" } },
      { action: "cpu", col: 5, row: 2, settings: { show: "power" } },
    ],
    expect: { "0,0": "load", "1,0": "temp", "2,0": "clock", "3,0": "graph", "5,0": "status", "5,1": "temp", "3,1": /^CPU fan .*rpm/i, "4,1": "graph" },
    pi: [5, 0],
    waitMs: 6000,
  },
  {
    name: "8-setup-install",
    title: "Setup key: LibreHardwareMonitor not set up, then installed from the settings panel",
    profile: "ryzen",
    before: async (sc) => {
      sc.port = await freePort();
      sc.globals = { source: "lhm", lhmPort: sc.port };
    },
    during: async (host, sc) => {
      const setupCtx = host.contextAt(5, 0);
      sc.textBefore = host.textOf(setupCtx);
      sc.tempBefore = host.textOf(host.contextAt(0, 0));
      host.openPI(setupCtx);
      await sleep(600);
      host.toPlugin(setupCtx, { type: "lhm-install" });
      await sleep(400);
      sc.textDuring = host.textOf(setupCtx);
      await sleep(1500);
      sc.server = await startFakeLhm(sc.port); // "LibreHardwareMonitor started"
      await sleep(4500);
      sc.textAfter = host.textOf(setupCtx);
      sc.tempAfter = host.textOf(host.contextAt(0, 0));
    },
    after: async (sc) => sc.server && sc.server.close(),
    keys: [{ action: "cpu", col: 0, row: 0, settings: { show: "temp" } }, { action: "sensor", col: 1, row: 0 }, { action: "setup", col: 5, row: 0 }],
    expect: {},
    waitMs: 3500,
  },
  {
    name: "9-no-setup-key",
    title: "No Setup key yet: keys that need a sensor app say so",
    profile: "ryzen",
    keys: [{ action: "cpu", col: 0, row: 0, settings: { show: "temp" } }, { action: "cpu", col: 1, row: 0, settings: { show: "power" } }, { action: "sensor", col: 2, row: 0 }],
    expect: {},
    waitMs: 3500,
  },
  {
    name: "10-setup-lhm-log",
    title: "Setup key: LibreHardwareMonitor read through its log file, then switched to the web server",
    profile: "ryzen",
    before: async (sc) => {
      sc.port = await freePort();
      sc.globals = { source: "lhm", lhmMode: "log", lhmPort: sc.port };
    },
    env: { FAKE_APPS: '{"lhm":true}' },
    ready: (host, sc) => {
      fs.mkdirSync(host.lhmDir);
      fs.writeFileSync(path.join(host.lhmDir, "LibreHardwareMonitor.exe"), "");
      fs.writeFileSync(path.join(host.lhmDir, "LibreHardwareMonitor.config"), '<?xml version="1.0" encoding="utf-8"?><configuration><appSettings><add key="logSensorsMenuItem" value="true" /><add key="runWebServerMenuItem" value="false" /></appSettings></configuration>');
      sc.fake = startFakeLog(host.lhmDir);
    },
    during: async (host, sc) => {
      const setupCtx = host.contextAt(5, 0);
      sc.textLog = host.textOf(setupCtx);
      sc.tempLog = host.textOf(host.contextAt(0, 0));
      host.openPI(setupCtx);
      await sleep(800);
      sc.stLog = host.piMessages.filter((p) => p.type === "state").pop();
      // switch to the web server: the panel saves the global setting, then Apply
      const g = { source: "lhm", lhmMode: "web", lhmPort: sc.port };
      host.send({ event: "didReceiveGlobalSettings", payload: { settings: g } });
      await sleep(600);
      sc.stSwitched = host.piMessages.filter((p) => p.type === "state").pop();
      host.toPlugin(setupCtx, { type: "lhm-apply" });
      await sleep(1500);
      sc.server = await startFakeLhm(sc.port);
      await sleep(4000);
      sc.textWeb = host.textOf(setupCtx);
    },
    after: async (sc) => {
      sc.fake.stop();
      if (sc.server) sc.server.close();
    },
    keys: [{ action: "cpu", col: 0, row: 0, settings: { show: "temp" } }, { action: "sensor", col: 1, row: 0, settings: { sensor: "lhm:/lpc/nct6798d/0/fan/1" } }, { action: "setup", col: 5, row: 0 }],
    expect: {},
    waitMs: 4000,
  },
  {
    name: "11-older-lhm",
    title: "An older LibreHardwareMonitor without a web server, read through Windows",
    profile: "wmi",
    env: { FAKE_APPS: '{"lhm":true}' },
    keys: [{ action: "cpu", col: 0, row: 0, settings: { show: "temp" } }, { action: "gpu", col: 1, row: 0 }, { action: "sensor", col: 2, row: 0, settings: { sensor: "lhm:/lpc/nct6798d/0/fan/1" } }, { action: "setup", col: 5, row: 0 }],
    expect: { "0,0": "temp", "1,0": /^No GPU/, "2,0": /RPM/i, "5,0": /via Windows/ },
  },
  {
    name: "12-permission-refused",
    title: "Setup key: the user answered No when Windows asked for permission",
    profile: "ryzen",
    env: { FAKE_INSTALL_CANCEL: "1" },
    during: async (host, sc) => {
      host.openPI(host.contextAt(5, 0));
      host.toPlugin(host.contextAt(5, 0), { type: "lhm-install" });
      await sleep(1200);
      sc.panel = host.piMessages[host.piMessages.length - 1];
    },
    keys: [{ action: "setup", col: 5, row: 0 }],
    expect: { "5,0": /Install failed/ },
  },
  {
    name: "6-no-readings",
    title: "vitals.exe stops at once: keys say so",
    profile: "crash",
    keys: [...row("cpu", 0, [0, 1]), ...row("gpu", 1, [0])],
    expect: { "0,0": /Restarting.*See plugin log/, "0,1": /Restarting/ },
    waitMs: 3500,
  },
];

async function runScenario(sc) {
  sc.globals = { lhmPort: await freePort() }; // not the LibreHardwareMonitor of this PC
  if (sc.before) await sc.before(sc);
  const host = (sc.host = new FakeHost({ profile: sc.profile, env: sc.env, globals: sc.globals }));
  if (sc.ready) sc.ready(host, sc);
  await host.start();
  host.place(sc.keys);
  await sleep(sc.waitMs || 4500);
  if (sc.pi) host.openPI(host.contextAt(...sc.pi));
  if (sc.during) await sc.during(host, sc);
  await sleep(1000);
  await host.stop();
  if (sc.after) await sc.after(sc);
}

function checkScenario({ name, title, expect, host }) {
  const missing = [...host.keys.keys()].filter((c) => !host.images.has(c));
  ok(`${name}: every key has an image`, missing.length === 0, missing.join(", "));

  // every picture that was ever sent, not just the last
  const problems = new Set();
  const last = new Map();
  let count = 0;
  for (const { event, context, payload } of host.events) {
    if (event !== "setImage") continue;
    count++;
    const k = host.keys.get(context);
    const label = `${k.action} @ col ${k.col + 1} row ${k.row + 1}`;
    checkImage(payload.image, { label }).forEach((p) => problems.add(p));
    if (last.get(context) === payload.image) problems.add(label + ": the same picture was sent again");
    last.set(context, payload.image);
  }
  ok(`${name}: all ${count} key images can be drawn`, problems.size === 0, [...problems].slice(0, 12).join("\n      "));
  writePreview(path.join(OUT, `${name}.png`), host.keys, host.images, title);

  for (const [pos, want] of Object.entries(expect)) {
    const [c, r] = pos.split(",").map(Number);
    const context = host.contextAt(c, r);
    const shown = host.textOf(context);
    ok(`${name}: key at col ${c + 1} row ${r + 1} shows ${want}`, want === "graph" ? isGraph(host.images.get(context)) : (SHOWS[want] ? new RegExp(`^([^|]* \\| )?(${SHOWS[want]})( \\||$)`) : want).test(shown), shown);
  }
  const errors = host.finalLog.split("\n").filter((l) => /\[ERROR\]/.test(l)).join("\n      ");
  ok(`${name}: no errors in the plugin log`, !errors && !host.errors, errors + host.errors);
}

const CHECKS = {
  "1-automatic-rows": (sc, log) => {
    ok("only what the keys show is read: graphics card and sensors, not the busiest apps", /got: need gpu sensors hwinfo( wmi apps)?$/m.test(log) && !/got: need.* (top|cores|procs|drives)/.test(log), (log.match(/got: .*/g) || []).join(" / "));
  },
  "3-every-choice": (sc, log) => {
    ok("busiest apps, cores and drives are read for the keys that show them", /got: need gpu cores top drives sensors hwinfo/.test(log), (log.match(/got: .*/g) || []).join(" / "));
    const { gpu, disk, network, sensor, cpu } = Object.fromEntries(Object.entries(sc.panels).map(([k, list]) => [k, list[list.length - 1] || {}]));
    ok("settings panel gets the GPU list", gpu.gpus && gpu.gpus.length === 2 && gpu.gpus[0].name.includes("RTX") && gpu.gpus[0].temp === "nvidia", JSON.stringify(gpu.gpus));
    ok("settings panel gets the sensor list", sensor.sensors && sensor.sensors.length >= 10 && sensor.sensors.every((s) => s.src === "HWiNFO"));
    ok("settings panel gets drives and adapters", disk.drives && disk.drives.length === 3 && network.adapters && network.adapters.length === 3);
    ok("settings panel says where the CPU temperature comes from", cpu.cpuTemp === "HWiNFO" && cpu.cpu.threads === 16, JSON.stringify(cpu));
    ok("settings panel is only told about changes", Object.values(sc.panels).every((list) => list.length >= 1 && list.length <= 2), Object.entries(sc.panels).map(([k, l]) => k + " " + l.length).join(", "));
  },
  "4-graphs": (sc, log) => {
    ok("Automatic adapter skips the virtual WSL adapter", /Mb\/s/.test(sc.host.textOf(sc.host.contextAt(0, 1))), sc.host.textOf(sc.host.contextAt(0, 1)));
    ok("hidden keys get no pictures", sc.sentHidden === 0, sc.sentHidden + " sent");
    ok("while the graphs are hidden, their readings go on", /got: need gpu sensors hwinfo( wmi apps)?$/.test(log.match(/got: .*/g).pop()), log.match(/got: .*/g).pop());
  },
  "5-no-sensors-nvidia-smi": (sc, log) => {
    ok("nvidia-smi is used when the driver library is missing", /Using nvidia-smi/.test(log));
    ok("GPU temperature arrives through nvidia-smi", /^TEMP \| (4|5|6)\d/.test(sc.host.textOf(sc.host.contextAt(1, 1))), sc.host.textOf(sc.host.contextAt(1, 1)));
    const st = sc.host.piMessages.pop();
    ok("settings panel says CPU temperature is not available", st && st.cpuTemp === null, JSON.stringify(st));
  },
  "7-setup-lhm": (sc, log) => {
    const text = (col, r) => sc.host.textOf(sc.host.contextAt(col, r));
    ok("Setup key shows LibreHardwareMonitor connected", /Connected.*LibreHWM.*sensors/.test(text(5, 0)), text(5, 0));
    ok("CPU temperature and power come from LibreHardwareMonitor", /^TEMP \| \d/.test(text(5, 1)) && /^POWER \| \d/.test(text(5, 2)), text(5, 1) + " / " + text(5, 2));
    ok("web server used, so the slower WMI route is switched off", /got: need gpu sensors hwinfo apps$/.test(log.match(/got: .*/g).pop()), log.match(/got: .*/g).pop());
    const st = sc.host.piMessages.pop();
    ok("Setup settings panel gets the LibreHardwareMonitor status", st && st.lhm.connected === true && st.lhm.count === 6, JSON.stringify(st && st.lhm));
  },
  "8-setup-install": (sc, log) => {
    ok("before install: Setup key says not set up", /Not set up.*LibreHWM/.test(sc.textBefore), sc.textBefore);
    ok("before install: CPU temperature key says Finish the Setup key", /Finish the.*Setup key/.test(sc.tempBefore), sc.tempBefore);
    ok("during install: Setup key shows progress", /Installing/.test(sc.textDuring), sc.textDuring);
    ok("install asks Windows for permission and reports success", /asking Windows for permission/.test(log) && /was installed and started/.test(log), (log.match(/.*LibreHardwareMonitor.*/g) || []).join("\n      "));
    ok("after install: Setup key shows connected", /Connected/.test(sc.textAfter), sc.textAfter);
    ok("after install: CPU temperature shows a value", /TEMP/.test(sc.tempAfter), sc.tempAfter);
  },
  "10-setup-lhm-log": (sc, log) => {
    ok("log file: Setup key shows connected (log)", /Connected.*via log file/.test(sc.textLog), sc.textLog);
    ok("log file: CPU temperature shows a value", /^TEMP \| \d/.test(sc.tempLog), sc.tempLog);
    ok("log file: settings panel reports LibreHardwareMonitor's own setting", sc.stLog && sc.stLog.lhm.config && sc.stLog.lhm.config.log === true, JSON.stringify(sc.stLog && sc.stLog.lhm));
    ok("switching to web server shows the mismatch (so the panel offers Apply)", sc.stSwitched && sc.stSwitched.global.lhmMode === "web" && sc.stSwitched.lhm.config.web === false, JSON.stringify(sc.stSwitched && sc.stSwitched.lhm));
    ok("Apply asks Windows for permission with the new setting", /Switching LibreHardwareMonitor \(web\)/.test(log) && /was switched and started/.test(log), (log.match(/.*LibreHardwareMonitor.*/g) || []).join("\n      "));
    ok("after Apply: connected through the web server", /Connected.*sensors/.test(sc.textWeb), sc.textWeb);
  },
  "9-no-setup-key": (sc) => {
    for (const col of [0, 1, 2]) ok("without a Setup key, keys that need a sensor app say Add the Setup key", /^Add the.*Setup key/.test(sc.host.textOf(sc.host.contextAt(col, 0))), sc.host.textOf(sc.host.contextAt(col, 0)));
  },
  "12-permission-refused": (sc) => {
    ok("settings panel says that permission was not given", sc.panel && sc.panel.lhm.installing.error === "Windows permission was not given", JSON.stringify(sc.panel && sc.panel.lhm));
  },
  "6-no-readings": (sc, log) => {
    ok("vitals.exe is started again, each time after a longer wait", (log.match(/vitals\.exe stopped \(exit code 3\)/g) || []).length === 2, log);
  },
};

async function main() {
  unitTests();
  configTest();
  await Promise.all(SCENARIOS.map(runScenario));
  for (const sc of SCENARIOS) {
    checkScenario(sc);
    fs.writeFileSync(path.join(OUT, `${sc.name}.log`), sc.host.finalLog);
    if (CHECKS[sc.name]) CHECKS[sc.name](sc, sc.host.finalLog);
  }
  console.log(results.join("\n"));
  console.log(`\n${results.length - failures} passed, ${failures} failed. Pictures in ${path.relative(process.cwd(), OUT)}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

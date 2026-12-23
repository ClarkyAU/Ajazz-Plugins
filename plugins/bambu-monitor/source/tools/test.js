// Runs every scenario at once against dist/ (npm run build first), then the state checks. Takes about 30 seconds.
const { execFile } = require("child_process");
const assert = require("assert");
const path = require("path");

const EXPECT = {
  gone: (o) => assert.deepStrictEqual(o.cmds, []), // chosen printer left the account: Stop sends nothing
  chosen: (o) => assert.deepStrictEqual(o.cmds, ["B:stop"]),
  offline: (o) => assert(o.connected),
  refresh503: (o) => assert(o.kept && o.connected),
  expired: (o) => assert(o.signedOut),
  stale: (o) => assert(o.connected && o.refreshes === 1),
  brokerdeny: (o) => assert(o.error && o.refreshes === 1),
  busybroker: (o) => assert(o.connected),
  wake: (o) => assert(o.connected && o.clients === 1),
  logout: (o) => assert(!o.token && o.clients === 0 && /signedOut/.test(o.lastStatus)),
  cfheaders: (o) => assert(o.connected), // must not pose as Bambu's own software
  cfall: (o) => assert(o.kept && /300s/.test(o.retry)),
  errorcleared: ({ failed, afterClearing }) => assert(failed && !afterClearing), // printer clears its error without announcing it
  alerts: ({ errors, ...o }) => assert.deepStrictEqual(o, { newAlert: true, silenced: false, afterFinish: false, running: false, pausedToo: true, pauseSilenced: false, resumed: false, pausedAgain: true, secondCode: true }),
};

let failed = 0;
const report = (name, fn) => {
  try { fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "-", e.message); }
};

const { createState, applyReport } = require("../src/printer-state");
const { stateInfo } = require("../src/render");
report("an AMS slot reported with only its id becomes empty", () => {
  const s = createState("x"), tray = (t) => { applyReport(s, { print: { ams: { ams: [{ id: "0", tray: [t] }] } } }); return s.ams[0].trays[0]; };
  tray({ id: "0", tray_type: "PLA", tray_color: "FF0000FF", remain: 50 });
  assert(tray({ id: "0", remain: 49 }).present);
  assert(!tray({ id: "0" }).present);
});
report("FAILED only counts while the printer still has an error", () => {
  const run = (...reports) => { const s = createState("x"); for (const print of reports) applyReport(s, { print }); return s.gcodeState; };
  const F = { gcode_state: "FAILED" }, err = { print_error: 50348044 }, ok = { print_error: 0, hms: [] }, running = { gcode_state: "RUNNING", ...ok };
  assert.strictEqual(run({ ...F, ...err }), "FAILED");
  assert.strictEqual(run({ ...F, ...err }, ok), "IDLE");
  assert.strictEqual(run({ ...F, ...err }, ok, F), "IDLE"); // still says FAILED afterwards
  assert.strictEqual(run({ ...F, ...ok }), "IDLE"); // cleared before the plugin started
  assert.strictEqual(run(F), "FAILED"); // error code not known yet
  assert.strictEqual(run(running, F), "FAILED"); // fresh failure, code still to come
  assert.strictEqual(run(running, F, err, ok), "IDLE");
  assert.strictEqual(run(running, F, err, ok, running, F), "FAILED"); // next failure counts again
});
report("a quiet offline printer shows Offline mid-print", () => {
  const word = (online, quietMs) => stateInfo({ ...createState("x"), gotReport: true, gcodeState: "RUNNING", cloudOnline: online, heardAt: Date.now() - quietMs }, "#0f0").word;
  assert.deepStrictEqual([word(true, 0), word(false, 5e3), word(false, 3e5)], ["Printing", "Printing", "Offline"]);
});

Promise.all(Object.entries(EXPECT).map(([name, check]) => new Promise((done) => {
  execFile(process.execPath, [path.join(__dirname, "scenario.js"), name], { timeout: 60000 }, (err, stdout, stderr) => {
    report(name, () => { if (err) throw new Error(stderr || err.message); const o = JSON.parse(stdout); check(o); assert.strictEqual(o.errors, 0, "plugin logged errors"); });
    done();
  });
}))).then(() => { console.log(failed ? failed + " failed" : "All passed"); process.exit(failed ? 1 : 0); });

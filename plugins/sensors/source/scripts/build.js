"use strict";
// Builds dist/com.clarkyau.sysvitals.sdPlugin: the plugin in one plugin/index.js, vitals.exe, the settings panel, the
// icons and the manifest. updater/release.js makes the zips.

const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");
const { Resvg } = require("@resvg/resvg-js");
const { BUNDLE, compile, addUpdater } = require("../updater/release");

const ROOT = path.resolve(__dirname, "..");
const ID = "com.clarkyau.sysvitals";
const OUT = path.join(ROOT, "dist", ID + ".sdPlugin");
const pkg = require(path.join(ROOT, "package.json"));
const S = require(path.join(ROOT, "src", "svg.js"));

const ACTIONS = [
  ["setup", "Setup", "Choose and set up the sensor app (LibreHardwareMonitor or HWiNFO) and see if it is working", "sliders", S.C.sys],
  ["cpu", "CPU", "CPU load, temperature, clock speed, cores and busiest app", "cpu", S.C.cpu],
  ["memory", "Memory", "Memory used, free, committed and biggest app", "ram", S.C.mem],
  ["gpu", "GPU", "Graphics card load, temperature, video memory, power, fan and clock (NVIDIA, AMD, Intel)", "gpu", S.C.nvidia],
  ["disk", "Disk", "Drive activity, read and write speed, space used and free", "disk", S.C.disk],
  ["network", "Network", "Download and upload speed, adapter, link speed and IP address", "net", S.C.down],
  ["system", "System", "Overview, uptime, battery and number of processes", "monitor", S.C.sys],
  ["sensor", "Sensor", "Any reading from HWiNFO or LibreHardwareMonitor: temperatures, fans, voltages", "sensor", S.C.sensor],
];

const svg = (content) => `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">${content}</svg>`;
// An icon for the list of actions, or with a label the picture of a new key.
function iconSvg(name, color, label) {
  if (!label) return svg(S.icon(name, 24, 24, 96, color, 2.2));
  const words = `<text x="72" y="122" font-family="Inter" font-size="22" font-weight="700" fill="${S.C.muted}" text-anchor="middle">${label.toUpperCase()}</text>`;
  return svg(S.rect(0, 0, 144, 144, S.C.bg) + S.icon(name, 40, 22, 64, color, 2.2) + words);
}
// a heartbeat line over a chip: "vitals"
const PLUGIN_ICON = svg('<rect width="144" height="144" rx="30" fill="rgb(18,20,25)"/><rect x="30" y="30" width="84" height="84" rx="14" fill="none" stroke="rgb(54,58,67)" stroke-width="6"/><path d="M14 80h26l12-30 18 56 14-40 10 14h36" fill="none" stroke="rgb(45,212,191)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>');

fs.rmSync(OUT, { recursive: true, force: true });
for (const dir of ["plugin", "pi", "static/actions", "static/keys"]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
esbuild.buildSync({ ...BUNDLE, entryPoints: [path.join(ROOT, "src", "index.js")], outfile: path.join(OUT, "plugin", "index.js"), loader: { ".ps1": "text" } });
compile(path.join(OUT, "plugin", "vitals.exe"), [path.join(ROOT, "helper", "vitals.cs")], { refs: ["System", "System.Core", "System.Management"] });
fs.copyFileSync(path.join(ROOT, "template", "pi", "index.html"), path.join(OUT, "pi", "index.html"));

const manifest = {
  Actions: ACTIONS.map(([id, name, tip]) => ({
    UUID: `${ID}.${id}`,
    Name: name,
    Tooltip: tip,
    Icon: `static/actions/${id}.png`,
    PropertyInspectorPath: "pi/index.html",
    DisableAutomaticStates: true,
    UserTitleEnabled: false,
    SupportedInMultiActions: false,
    Controllers: ["Keypad", "Information"],
    Settings: {},
    States: [{ Image: `static/keys/${id}.png`, TitleAlignment: "bottom", FontSize: "10", ShowTitle: false }],
  })),
  SDKVersion: 1,
  Author: "clarkyau",
  Name: "System Vitals",
  Description: "Live CPU, memory, GPU (NVIDIA, AMD, Intel), disk, network and sensor readings for this PC.",
  Icon: "static/plugin.png",
  Category: "System Vitals",
  CategoryIcon: "static/category.png",
  CodePathWin: "plugin/index.js",
  Version: pkg.version,
  URL: "https://github.com/clarkyau",
  OS: [{ Platform: "windows", MinimumVersion: "10" }],
  Software: { MinimumVersion: "3.10.188.226" },
  Nodejs: { Version: "20" },
};
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

const en = { Name: manifest.Name, Description: manifest.Description, Category: manifest.Category };
for (const [id, name, tip] of ACTIONS) en[`${ID}.${id}`] = { Name: name, Tooltip: tip };
en.Localization = {};
fs.writeFileSync(path.join(OUT, "en.json"), JSON.stringify(en, null, 2) + "\n");

const save = (file, svg, width) => fs.writeFileSync(file, new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng());
for (const [id, name, , iconName, color] of ACTIONS) {
  save(path.join(OUT, "static", "actions", `${id}.png`), iconSvg(iconName, color), 72);
  // The key pictures have text, so drawing them needs the Inter font. Builds use the ones in
  // scripts/key-images, which look the same on every computer; --draw-keys draws those again.
  const stored = path.join(__dirname, "key-images", `${id}.png`);
  if (process.argv.includes("--draw-keys")) save(stored, iconSvg(iconName, color, name), 144);
  fs.copyFileSync(stored, path.join(OUT, "static", "keys", `${id}.png`));
}
save(path.join(OUT, "static", "plugin.png"), PLUGIN_ICON, 144);
save(path.join(OUT, "static", "category.png"), PLUGIN_ICON, 56);
addUpdater(OUT);
console.log(`Built ${pkg.version} -> ${OUT}`);

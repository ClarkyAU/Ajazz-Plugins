// Bundles the plugin into dist/<plugin folder>. updater/release.js makes the zips.
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

const root = path.join(__dirname, "..");
const { version } = require("../package.json");
const name = "com.clarkyau.bambumonitor.sdPlugin";
const dist = path.join(root, "dist");
const out = path.join(dist, name);

fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "plugin-template"), out, { recursive: true });
fs.cpSync(path.join(root, "assets"), path.join(out, "plugin/assets"), { recursive: true });

// package.json holds the only version number to change
const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
manifest.Version = version;
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

esbuild.buildSync({
  absWorkingDir: root,
  entryPoints: ["src/index.js"],
  outfile: path.join(out, "plugin/index.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  loader: { ".gz": "binary" },
  define: { PLUGIN_USER_AGENT: JSON.stringify(`BambuMonitor-StreamDock/${version}`) },
  external: ["bufferutil", "utf-8-validate"],
  legalComments: "none",
  logLevel: "warning",
});
require("../updater/release").addUpdater(out);
console.log(`Built ${name} ${version}`);

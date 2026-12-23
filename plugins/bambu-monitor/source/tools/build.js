// Bundles the plugin into dist/<plugin folder>, then makes the install zip and the source zip in out/. Works on Windows, Mac and Linux.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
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
fs.cpSync(path.join(root, "installer"), dist, { recursive: true });

// Zip to a temporary name first, so a failure never costs you the previous zip
function zip(file, cwd, entries) {
  const target = path.join(root, "out", file);
  const tmp = path.join(root, "out", "building.zip");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.rmSync(tmp, { force: true });
  if (process.platform === "win32") {
    execFileSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-a", "-cf", tmp, "-C", cwd, ...entries]);
  } else {
    execFileSync("zip", ["-qr", tmp, ...entries], { cwd });
  }
  fs.renameSync(tmp, target);
  console.log("Made out/" + file);
}
zip(`com.clarkyau.bambumonitor-${version}.zip`, dist, fs.readdirSync(dist));
zip(`com.clarkyau.bambumonitor-${version}-source.zip`, root, fs.readdirSync(root).filter((f) => !["node_modules", "dist", "out"].includes(f)));

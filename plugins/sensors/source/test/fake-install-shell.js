// Stands in for PowerShell in tests of the sensor installer: checks the command that would ask for permission, then says
// how far it is in the same file as the real script.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const command = process.argv[process.argv.indexOf("-Command") + 1] || "";
const stop = (code, why) => { process.stderr.write(why + "\n"); process.exit(code); };
if (process.env.FAKE_INSTALL_CANCEL) stop(1, "Start-Process : This command cannot be run due to the error: The operation was canceled by the user.");
const wanted = /^exit \(Start-Process -FilePath '[^']+powershell\.exe' -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile -ExecutionPolicy Bypass -Command "(.+)"'\)\.ExitCode$/.exec(command);
if (!wanted) stop(2, "unexpected command: " + command);
const run = wanted[1].replace(/''/g, "'");
const script = fs.readFileSync(/ReadAllBytes\('([^']+)'\)/.exec(run)[1]);
if (!run.includes(`-ne '${crypto.createHash("sha256").update(script).digest("hex")}'`)) stop(9, "the script is not the one that was checked");
if (!/-Port \d+ -Mode (web|log) -User '[^']+\\[^']+'( -ConfigOnly)?$/.test(run)) stop(2, "unexpected settings: " + run);
const configOnly = /-ConfigOnly$/.test(run);
const dir = process.env.SYSVITALS_LHM_DIR + ".setup";
fs.mkdirSync(dir, { recursive: true });
const say = (step, done = false) => fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ step, done, error: "", at: Date.now() }));
const steps = configOnly ? ["Stopping LibreHardwareMonitor", "Turning on its web server", "Starting LibreHardwareMonitor"] : ["Downloading LibreHardwareMonitor", "Unpacking", "Copying to Program Files", "Installing PawnIO", "Starting LibreHardwareMonitor"];
const next = () => {
  if (!steps.length) { say(configOnly ? "Applied" : "Installed", true); return setTimeout(() => process.exit(0), 700); }
  say(steps.shift());
  setTimeout(next, 200);
};
next();

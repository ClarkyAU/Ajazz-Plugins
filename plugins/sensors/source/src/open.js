"use strict";
// Opens a program, folder or Windows settings page, the way a double-click does.
const { spawn } = require("child_process");
const log = require("./log");

module.exports = (...target) => {
  const p = spawn("cmd.exe", ["/c", "start", "", ...target], { detached: true, windowsHide: true, stdio: "ignore" });
  p.on("error", (e) => log.warn(`Could not open ${target[0]}: ${e.message}`));
  p.unref();
};

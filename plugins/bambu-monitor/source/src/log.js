"use strict";
var fs = require("fs");
var path = require("path");
var MAX_BYTES = 512 * 1024;
function createLogger(dir) {
  const file = path.join(dir, "plugin.log");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
  }
  const write = (level, args) => {
    const line = `${(/* @__PURE__ */ new Date()).toISOString()} ${level} ${args.map((a) => a instanceof Error ? a.stack : typeof a === "object" ? JSON.stringify(a) : String(a)).join(" ")}
`;
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, file + ".1");
      fs.appendFileSync(file, line);
    } catch {
    }
    if (process.env.BAMBU_DOCK_DEBUG) process.stderr.write(line);
  };
  return {
    info: (...a) => write("INFO", a),
    warn: (...a) => write("WARN", a),
    error: (...a) => write("ERROR", a)
  };
}
module.exports = { createLogger };

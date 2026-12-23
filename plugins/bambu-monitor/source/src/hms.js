"use strict";
var fs = require("fs");
var path = require("path");
var zlib = require("zlib");
var table = null;
function rawTable() {
  try {
    return require("../assets/hms_en.json.gz");
  } catch {
  }
  return fs.readFileSync(path.join(__dirname, "../assets/hms_en.json.gz"));
}
function load() {
  if (table) return table;
  try {
    table = JSON.parse(zlib.gunzipSync(rawTable()).toString("utf8"));
  } catch {
    table = { hms: {}, err: {} };
  }
  return table;
}
var hex8 = (n) => (n >>> 0).toString(16).toUpperCase().padStart(8, "0");
var SEVERITY = { 1: "fatal", 2: "serious", 3: "common", 4: "info" };
function describe(list) {
  if (!Array.isArray(list)) return [];
  const t = load();
  const out = [];
  for (const h of list) {
    const attr = Number(h?.attr), code = Number(h?.code);
    if (!attr || !code) continue;
    const key = hex8(attr) + hex8(code);
    const text = t.hms[key];
    const severity = SEVERITY[code >>> 16] || "unknown";
    if (!text || severity === "info") continue;
    out.push({ code: key.replace(/(.{4})(?=.)/g, "$1_"), severity, text });
  }
  return out;
}
function printErrorText(code) {
  code = Number(code);
  if (!code || code === 50348044) return "";
  return load().err[hex8(code)] || "";
}
module.exports = { describe, printErrorText };

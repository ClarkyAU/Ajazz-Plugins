(function(root) {
  "use strict";
  const isOn = (v) => v === true || v === "true";
  const JOIN = { key: "join", label: "Join with neighbouring keys", type: "toggle", default: true, group: "look", hint: "Off: this key stands alone even next to keys of the same type." };
  const IDLE = {
    key: "idle",
    label: "When not printing",
    type: "select",
    default: "normal",
    group: "look",
    options: [["normal", "Show normally"], ["dim", "Dim the key"], ["blank", "Blank"]]
  };
  const TITLE = { key: "showTitle", label: "Show the title", type: "toggle", default: true, group: "look", hint: 'The small heading at the top, e.g. "PROGRESS".' };
  const subField = (roles) => ({ key: "showSub", label: "Show the small line underneath", type: "toggle", default: true, group: "look", show: (s, role) => roles.includes(role) });
  const PAGE_OPTION = ["page", "Go to a page (experimental)"];
  const PAGE = { key: "pageTarget", label: "Page", type: "select", options: "pages", default: "", show: (s) => s.press === "page", hint: "Experimental: opens that page as a folder. Use the page's own back key to return. Changes you make while it's open this way are not kept." };
  const PRESS_REFRESH = { key: "press", label: "On press", type: "select", default: "refresh", options: [["refresh", "Refresh"], PAGE_OPTION, ["none", "Do nothing"]] };
  const KINDS = {
    setup: {
      shows: [],
      fields: []
    },
    print: {
      shows: [
        ["", "Automatic"],
        ["status", "Status"],
        ["progress", "Progress"],
        ["time", "Time left"],
        ["finish", "Finish time"],
        ["elapsed", "Time elapsed"],
        ["layer", "Layer"],
        ["job", "Job name"],
        ["speed", "Speed mode"],
        ["alerts", "Alerts"],
        ["bar", "Progress bar (spans keys)"]
      ],
      auto: ["status", "progress", "time", "finish", "layer"],
      sub: ["status", "finish", "layer", "speed"],
      single: "progress",
      span: ["bar"],
      hint: "<b>Automatic</b>: one key shows the progress. A row shows status, progress, time left, finish time and layer; rows underneath share one progress bar.",
      fields: [
        { key: "clock", label: "Clock", type: "select", default: "system", options: [["system", "Windows setting"], ["12", "12-hour"], ["24", "24-hour"]] },
        { key: "flashOnAlert", label: "Flash on alert", type: "toggle", default: false, hint: "Blinks red while the printer needs attention. Press any flashing key to silence that alert." },
        { key: "alertLevel", label: "Alert means", type: "select", default: "any", options: [["any", "Errors, alerts and paused prints"], ["errors", "Errors and alerts only"]], show: (s) => isOn(s.flashOnAlert) },
        { key: "flashFor", label: "Stop flashing after", type: "select", default: "0", options: [["0", "Never"], ["1", "1 minute"], ["5", "5 minutes"], ["15", "15 minutes"]], show: (s) => isOn(s.flashOnAlert) },
        { key: "showBar", label: "Show the progress bar", type: "toggle", default: (role) => role === "progress", group: "look", show: (s, role) => role === "progress" || role === "time" },
        { key: "press", label: "On press", type: "select", default: "refresh", options: [["refresh", "Refresh"], ["studio", "Open Bambu Studio"], ["url", "Open a web page"], PAGE_OPTION, ["none", "Do nothing"]] },
        { key: "pressUrl", label: "Web page", type: "text", default: "", placeholder: "https://\u2026", show: (s) => s.press === "url" },
        PAGE
      ]
    },
    temp: {
      shows: [["", "Automatic"], ["nozzle2", "Left nozzle (dual-nozzle printers)"], ["nozzle", "Nozzle (right nozzle on dual-nozzle printers)"], ["bed", "Bed"], ["chamber", "Chamber"], ["graph", "Graph (spans keys)"]],
      auto: ["nozzle2", "nozzle", "bed", "chamber"],
      single: "nozzle",
      span: ["graph"],
      sub: ["nozzle", "nozzle2", "bed", "chamber"],
      hint: "<b>Automatic</b>: one key shows the nozzle. A row shows nozzle, bed and chamber (left then right nozzle on dual-nozzle printers); rows underneath share one temperature graph.",
      fields: [
        { key: "unit", label: "Units", type: "select", default: "C", options: [["C", "\xB0C"], ["F", "\xB0F"]] },
        { key: "warnAbove", label: "Amber above", type: "number", temp: true, default: "", placeholder: "off", hint: "The key turns amber or red above these temperatures. Leave blank for off." },
        { key: "alertAbove", label: "Red above", type: "number", temp: true, default: "", placeholder: "off" },
        { key: "flashAtTarget", label: "Flash when target reached", type: "toggle", default: false },
        { key: "graphTime", label: "Graph shows", type: "select", default: "30", options: [["10", "Last 10 minutes"], ["30", "Last 30 minutes"], ["60", "Last hour"]], show: (s, role) => role === "graph" },
        PRESS_REFRESH,
        PAGE
      ]
    },
    filament: {
      shows: [["", "Automatic"], ["inuse", "Filament in use"], ["slot", "AMS slot"], ["ext", "External spool"], ["ext2", "External spool 2 (dual-nozzle)"], ["humidity", "AMS humidity"], ["whole", "Whole AMS (one key)"]],
      single: "inuse",
      sub: ["humidity"],
      hint: "<b>Automatic</b>: one key shows the filament in use. Keys side by side show the AMS slots one per key (A1, A2, \u2026), then the external spool. A column shows the filament in use, the external spool and humidity.",
      fields: [
        { key: "amsUnit", label: "AMS", type: "select", default: "0", options: [["0", "AMS A"], ["1", "AMS B"], ["2", "AMS C"], ["3", "AMS D"]], show: (s, role) => role === "slot" || role === "humidity" || role === "whole" },
        { key: "amsSlot", label: "Slot", type: "select", default: "0", options: [["0", "1"], ["1", "2"], ["2", "3"], ["3", "4"]], show: (s, role) => s.show === "slot" },
        { key: "showRemain", label: "Show how much is left", type: "toggle", default: true, group: "look", show: (s, role) => role !== "humidity" },
        { key: "inUse", label: "When in use", type: "select", default: "key", options: [["key", "Green outline round the key"], ["spool", "Ring round the spool"], ["off", "No highlight"]], show: (s, role) => role !== "humidity" && role !== "whole" },
        { key: "brand", label: "Show brand name", type: "toggle", default: false, hint: 'e.g. "PLA Basic" instead of "PLA".', show: (s, role) => role !== "humidity" && role !== "whole" },
        PRESS_REFRESH,
        PAGE
      ]
    },
    controls: {
      shows: [["", "Automatic"], ["pause", "Pause / Resume"], ["stop", "Stop print"], ["light", "Light"], ["speed", "Print speed"]],
      auto: ["pause", "stop", "light", "speed"],
      single: "pause",
      sub: ["pause", "light", "speed"],
      hint: "<b>Automatic</b>: one key is Pause / Resume. A row adds Stop, Light and Print speed. Stop needs two presses within 3 seconds.",
      fields: [
        {
          key: "lightNode",
          label: "Light",
          type: "select",
          default: "chamber_light",
          options: [["chamber_light", "Chamber light"], ["chamber_light2", "Chamber light 2"], ["heatbed_light", "Heatbed light"]],
          show: (s, role) => role === "light"
        },
        { key: "speedPress", label: "On press", type: "select", default: "up", options: [["up", "Next mode"], ["down", "Previous mode"], ["set", "Set a mode"]], show: (s, role) => role === "speed" },
        { key: "speedLevel", label: "Mode", type: "select", default: "2", options: [["1", "Silent"], ["2", "Standard"], ["3", "Sport"], ["4", "Ludicrous"]], show: (s, role) => role === "speed" && s.speedPress === "set" }
      ]
    }
  };
  const LEGACY = {
    progress: (s) => ({ kind: "print", show: "progress" }),
    time: (s) => ({ kind: "print", show: s.main === "eta" ? "finish" : s.main === "elapsed" ? "elapsed" : "time" }),
    status: () => ({ kind: "print", show: "status" }),
    infoboard: (s) => ({ summary: { kind: "print", show: "" }, temps: { kind: "temp", show: "" }, ams: { kind: "filament", show: "" }, job: { kind: "print", show: "job" }, alerts: { kind: "print", show: "alerts" } })[s.show || "summary"] || { kind: "print", show: "" },
    temp: (s) => ({ kind: "temp", show: s.sensor || "nozzle" }),
    ams: () => ({ kind: "filament", show: "slot" }),
    external: (s) => ({ kind: "filament", show: s.spool === "ext2" ? "ext2" : "ext" }),
    amsunit: () => ({ kind: "filament", show: "whole" }),
    pause: () => ({ kind: "controls", show: "pause" }),
    stop: () => ({ kind: "controls", show: "stop" }),
    light: () => ({ kind: "controls", show: "light" }),
    speed: (s) => ({ kind: "controls", show: "speed", speedPress: s.press && s.press !== "none" ? s.press : void 0, speedLevel: s.level })
  };
  function normalise(id, settings) {
    settings = settings || {};
    if (settings.show === "strip") settings = { ...settings, show: settings.v === 2 && id === "amsunit" ? "whole" : "" };
    if (KINDS[id] && id !== "temp") return { kind: id, settings, legacy: false };
    if (settings.v === 2 && KINDS[settings.kind]) return { kind: settings.kind, settings, legacy: true };
    if (id === "temp") {
      if (settings.show !== void 0 || !settings.sensor) return { kind: "temp", settings, legacy: false };
      return { kind: "temp", settings: { ...settings, show: settings.sensor, unit: settings.unit || settings.units, v: 2, kind: "temp" }, legacy: true };
    }
    const m = LEGACY[id];
    if (!m) return { kind: null, settings, legacy: false };
    const mapped = m(settings);
    const out = { ...settings, show: mapped.show, v: 2, kind: mapped.kind };
    if (mapped.kind === "temp" && settings.units) out.unit = settings.units;
    if (id === "infoboard") out.flashOnAlert = settings.flashOnAlert === void 0 ? true : settings.flashOnAlert;
    if (mapped.speedPress) out.speedPress = mapped.speedPress;
    if (mapped.speedLevel) out.speedLevel = mapped.speedLevel;
    if (id === "ams" || id === "external") out.inUse = settings.inUse === "both" ? "key" : settings.inUse;
    if (id === "ams" && settings.showBrand !== void 0 && out.brand === void 0) out.brand = settings.showBrand;
    if (id === "external" && settings.extLine === "brand") out.brand = true;
    return { kind: mapped.kind, settings: out, legacy: true };
  }
  function fieldsFor(kind) {
    const k = KINDS[kind];
    if (!k || kind === "setup") return [];
    const look = kind === "controls" ? [subField(k.sub)] : [TITLE, subField(k.sub)];
    return [...k.fields, ...look, IDLE, JOIN];
  }
  const defaultFor = (f, role) => typeof f.default === "function" ? f.default(role) : f.default;
  function flag(o, key, role, kind) {
    const v = o ? o[key] : void 0;
    if (v === void 0 || v === null || v === "") {
      const f = fieldsFor(kind).find((x) => x.key === key);
      return f ? isOn(defaultFor(f, role)) : true;
    }
    return isOn(v);
  }
  function resolve(kind, settings) {
    const out = { show: "" };
    for (const f of fieldsFor(kind)) {
      if (typeof f.default === "function") {
        out[f.key] = settings ? settings[f.key] : void 0;
        continue;
      }
      out[f.key] = settings && settings[f.key] !== void 0 && settings[f.key] !== null && settings[f.key] !== "" ? settings[f.key] : f.default;
    }
    for (const k of Object.keys(settings || {})) if (!(k in out) || out[k] === void 0) out[k] = settings[k];
    if (settings && settings.show !== void 0) out.show = settings.show;
    return out;
  }
  const api = { KINDS, LEGACY, isOn, normalise, fieldsFor, resolve, flag, defaultFor };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BAMBU_SCHEMA = api;
})(typeof window !== "undefined" ? window : exports);

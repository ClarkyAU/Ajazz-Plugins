"use strict";
var hms = require("./hms");
var STAGES = {
  1: "Bed leveling",
  2: "Preheating bed",
  3: "Vibration comp.",
  4: "Changing filament",
  5: "M400 pause",
  6: "Filament runout",
  7: "Heating nozzle",
  8: "Calibrating extrusion",
  9: "Scanning bed",
  10: "First layer check",
  11: "Identifying plate",
  12: "Calibrating lidar",
  13: "Homing",
  14: "Cleaning nozzle",
  15: "Checking temps",
  16: "Paused by you",
  17: "Front cover fell",
  18: "Calibrating lidar",
  19: "Flow calibration",
  20: "Nozzle temp fault",
  21: "Bed temp fault",
  22: "Unloading filament",
  23: "Skipped step",
  24: "Loading filament",
  25: "Motor noise cal.",
  26: "AMS lost",
  27: "Heatbreak fan slow",
  28: "Chamber temp fault",
  29: "Cooling chamber",
  30: "Paused (G-code)",
  31: "Motor noise demo",
  32: "Nozzle clump found",
  33: "Cutter error",
  34: "First layer error",
  35: "Nozzle clog",
  39: "Nozzle offset cal.",
  40: "Hot bed leveling",
  41: "Check quick release",
  42: "Check door & cover",
  47: "Bed leveling 1",
  48: "Bed leveling 2",
  49: "Heating chamber",
  50: "Cooling bed",
  51: "Calibration lines",
  52: "Checking material",
  54: "Waiting for bed",
  55: "Checking material",
  57: "Measuring surface",
  58: "Thermal precond.",
  63: "Chamber settling",
  64: "Preparing hotend",
  66: "Purifying air",
  69: "Cooling nozzle",
  72: "Detecting hotend",
  76: "Pre-extrusion",
  77: "Preparing AMS"
};
var SPEEDS = { 1: "Silent", 2: "Standard", 3: "Sport", 4: "Ludicrous" };
function emptyTray() {
  return { present: false, seen: false, type: "", color: null, remain: -1, name: "" };
}
function createState(serial) {
  return {
    serial,
    name: "",
    model: "",
    cloudOnline: null,
    heardAt: 0, // epoch ms of the last message from the printer
    // from device list
    gotReport: false,
    gcodeState: "",
    // IDLE | PREPARE | RUNNING | PAUSE | FINISH | FAILED | SLICING
    percent: null,
    remainingMin: null,
    layer: null,
    totalLayers: null,
    stage: null,
    jobName: "",
    startedAt: null,
    // epoch ms
    pausedAt: null,
    // epoch ms when we saw the print pause (null if paused before we connected)
    errorCode: null, // raw print_error, null until the printer has told us
    failure: null, // while the printer says FAILED: { live, hadError, hadAlert }
    printError: 0,
    // only codes Bambu documents as real errors
    hmsCount: 0,
    hmsAlerts: [],
    // [{ code, severity, text }] that the printer displays
    nozzle: { cur: null, target: null },
    nozzle2: { cur: null, target: null },
    bed: { cur: null, target: null },
    chamber: { cur: null, target: null },
    ams: {},
    // id -> { humidity, humidityLevel, temp, dryMin, trays: [tray x4] }
    amsReported: false,
    // printer has told us its AMS list (possibly empty = no AMS)
    externals: [emptyTray(), emptyTray()],
    // [external spool 1, external spool 2 (dual-nozzle)]
    activeAms: null,
    // AMS index, 'ext' (external 1), 'ext2' (external 2), or null
    activeTray: null,
    trayNowSlot: null,
    // from ams.tray_now (single-nozzle printers)
    trayNowSeen: false,
    nozzleSlots: [null, null],
    // per nozzle, from extruder "snow" (dual-nozzle printers)
    snowSeen: false,
    activeNozzle: 0,
    nozzleCount: 1,
    lights: {},
    // node -> true/false
    history: [],
    // [{ t, nozzle, nozzle2, bed, chamber }] sampled every HISTORY_STEP_MS for the temperature graph
    speedLevel: null,
    speedPct: null
  };
}
var num = (v) => v === void 0 || v === null || v === "" || Number.isNaN(Number(v)) ? void 0 : Number(v);
var packedCur = (v) => v & 65535;
var packedTarget = (v) => v >>> 16 & 65535;
function parseColor(hex) {
  if (typeof hex !== "string" || hex.length < 6) return null;
  const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
  const a = hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) : 255;
  if ([r, g, b].some(Number.isNaN)) return null;
  return { r, g, b, a };
}
function applyTray(tray, t, { external = false } = {}) {
  if (!t || typeof t !== "object") return tray;
  // An AMS slot reported with nothing but its id is empty.
  if (!external && Object.keys(t).length === 1 && "id" in t) return { ...emptyTray(), seen: true };
  const next = { ...tray, seen: true };
  if ("tray_type" in t || "tray_color" in t) {
    next.type = t.tray_type || "";
    next.present = !!t.tray_type;
    next.color = parseColor(t.tray_color);
    next.name = t.tray_sub_brands || "";
  }
  if ("nozzle_temp_min" in t) next.tempMin = num(t.nozzle_temp_min) ?? null;
  if ("nozzle_temp_max" in t) next.tempMax = num(t.nozzle_temp_max) ?? null;
  if (external) next.remain = -1;
  else if ("remain" in t) next.remain = num(t.remain) ?? -1;
  return next;
}
function decodeSnow(snow) {
  if ((snow & 255) === 255) return null;
  const ams = snow >> 8 & 255;
  if (ams === 255) return { unit: "ext", tray: 0 };
  if (ams === 254) return { unit: "ext2", tray: 0 };
  if (ams >= 128) return { unit: ams, tray: 0 };
  return { unit: ams, tray: snow & 3 };
}
function applyReport(state, msg) {
  const p = msg && msg.print;
  if (!p || typeof p !== "object") return false;
  const before = JSON.stringify(state);
  const prevGcode = state.gcodeState;
  state.gotReport = true;
  if (typeof p.gcode_state === "string" && p.gcode_state) state.gcodeState = p.gcode_state;
  if (num(p.mc_percent) !== void 0) state.percent = num(p.mc_percent);
  if (num(p.mc_remaining_time) !== void 0) state.remainingMin = num(p.mc_remaining_time);
  if (num(p.layer_num) !== void 0) state.layer = num(p.layer_num);
  if (num(p.total_layer_num) !== void 0) state.totalLayers = num(p.total_layer_num);
  if (num(p.stg_cur) !== void 0) state.stage = num(p.stg_cur);
  if (typeof p.subtask_name === "string") state.jobName = p.subtask_name;
  if (num(p.print_error) !== void 0) {
    state.errorCode = num(p.print_error);
    state.printError = hms.printErrorText(num(p.print_error)) ? num(p.print_error) : 0;
  }
  if (Array.isArray(p.hms)) {
    state.hmsAlerts = hms.describe(p.hms);
    state.hmsCount = state.hmsAlerts.length;
  }
  if (typeof p.gcode_state === "string" && p.gcode_state) state.failure = p.gcode_state === "FAILED" ? state.failure || { live: prevGcode !== "", hadError: false, hadAlert: false } : null;
  if (state.failure) {
    // Printers keep saying FAILED until the next print, even after you clear the error on the screen.
    // So go by the error itself: once it's gone (or was already gone when we connected), the printer is idle.
    const f = state.failure;
    if (state.errorCode) f.hadError = true;
    if (state.hmsCount) f.hadAlert = true;
    const cleared = state.errorCode === 0 && (f.hadError || !f.live || f.hadAlert && !state.hmsCount);
    state.gcodeState = cleared ? "IDLE" : "FAILED";
  }
  if (num(p.spd_lvl) !== void 0) state.speedLevel = num(p.spd_lvl);
  if (num(p.spd_mag) !== void 0) state.speedPct = num(p.spd_mag);
  const gst = num(p.gcode_start_time);
  if (gst && gst > 1e9) state.startedAt = gst * 1e3;
  const active = ["RUNNING", "PREPARE", "PAUSE"].includes(state.gcodeState);
  const wasActive = ["RUNNING", "PREPARE", "PAUSE"].includes(prevGcode);
  if (state.gcodeState === "PAUSE" && prevGcode !== "PAUSE") state.pausedAt = prevGcode === "" ? null : Date.now();
  if (state.gcodeState !== "PAUSE") state.pausedAt = null;
  if (active && !wasActive && prevGcode !== "" && !(gst && gst > 1e9)) state.startedAt = Date.now();
  const dev = p.device || {};
  const ext = dev.extruder?.info;
  if (Array.isArray(ext)) {
    for (const e of ext) {
      if (num(e.temp) === void 0) continue;
      const slot2 = e.id === 1 ? state.nozzle2 : e.id === 0 ? state.nozzle : null;
      if (slot2) {
        slot2.cur = packedCur(e.temp);
        slot2.target = packedTarget(e.temp);
      }
    }
  } else {
    if (num(p.nozzle_temper) !== void 0) state.nozzle.cur = Math.round(num(p.nozzle_temper));
    if (num(p.nozzle_target_temper) !== void 0) state.nozzle.target = Math.round(num(p.nozzle_target_temper));
  }
  if (num(dev.bed?.info?.temp) !== void 0) {
    state.bed.cur = packedCur(dev.bed.info.temp);
    state.bed.target = packedTarget(dev.bed.info.temp);
  } else {
    if (num(p.bed_temper) !== void 0) state.bed.cur = Math.round(num(p.bed_temper));
    if (num(p.bed_target_temper) !== void 0) state.bed.target = Math.floor(num(p.bed_target_temper));
  }
  if (num(dev.ctc?.info?.temp) !== void 0) {
    state.chamber.cur = packedCur(dev.ctc.info.temp);
    state.chamber.target = packedTarget(dev.ctc.info.temp) || null;
  } else if (num(p.chamber_temper) !== void 0) {
    state.chamber.cur = Math.round(num(p.chamber_temper));
  }
  if (Array.isArray(p.lights_report)) {
    for (const l of p.lights_report) if (l && l.node) state.lights[l.node] = l.mode === "on" || l.mode === "flashing";
  }
  const amsBlock = p.ams;
  if (amsBlock && typeof amsBlock === "object") {
    if (Array.isArray(amsBlock.ams)) {
      state.amsReported = true;
      for (const unit of amsBlock.ams) {
        const id = num(unit.id);
        if (id === void 0) continue;
        const cur = state.ams[id] || { humidity: null, humidityLevel: null, temp: null, dryMin: 0, trays: [emptyTray(), emptyTray(), emptyTray(), emptyTray()] };
        const hum = num(unit.humidity_raw);
        if (hum !== void 0 && hum >= 1 && hum <= 100) cur.humidity = hum;
        const lvl = num(unit.humidity);
        if (lvl !== void 0 && lvl >= 1 && lvl <= 5) cur.humidityLevel = lvl;
        const t = num(unit.temp);
        if (t !== void 0 && t > 0 && t <= 100) cur.temp = t;
        if (num(unit.dry_time) !== void 0) cur.dryMin = num(unit.dry_time);
        if (Array.isArray(unit.tray)) {
          for (const tr of unit.tray) {
            const tid = num(tr.id);
            if (tid === void 0 || tid < 0 || tid > 3) continue;
            cur.trays[tid] = applyTray(cur.trays[tid], tr);
          }
        }
        state.ams[id] = cur;
      }
    }
    const trayNow = num(amsBlock.tray_now);
    if (trayNow !== void 0) {
      state.trayNowSeen = true;
      if (trayNow === 255) state.trayNowSlot = null;
      else if (trayNow === 254) state.trayNowSlot = { unit: "ext", tray: 0 };
      else if (trayNow >= 128) state.trayNowSlot = { unit: trayNow, tray: 0 };
      else state.trayNowSlot = { unit: trayNow >> 2, tray: trayNow & 3 };
    }
  }
  const extState = num(dev.extruder?.state);
  if (extState !== void 0) {
    state.activeNozzle = extState >> 4 & 15;
    if ((extState & 15) > 0) state.nozzleCount = extState & 15;
  }
  if (Array.isArray(ext)) {
    for (const e of ext) {
      if (e.id !== 0 && e.id !== 1 || num(e.snow) === void 0) continue;
      state.nozzleSlots[e.id] = decodeSnow(e.snow);
      state.snowSeen = true;
      if (e.id === 1) state.nozzleCount = Math.max(state.nozzleCount, 2);
    }
  }
  const usePerNozzle = state.snowSeen && (state.nozzleCount > 1 || !state.trayNowSeen);
  const slot = usePerNozzle ? state.nozzleSlots[state.activeNozzle] ?? null : state.trayNowSlot;
  state.activeAms = slot ? slot.unit : null;
  state.activeTray = slot ? slot.tray : null;
  if (p.vt_tray && typeof p.vt_tray === "object") {
    state.externals[0] = applyTray(state.externals[0], p.vt_tray, { external: true });
  }
  if (Array.isArray(p.vir_slot)) {
    const slots = p.vir_slot.filter((s) => s && typeof s === "object");
    if (slots.length === 1) {
      state.externals[0] = applyTray(state.externals[0], slots[0], { external: true });
    } else {
      for (const s of slots) {
        const idx = num(s.id) === 254 ? 1 : 0;
        state.externals[idx] = applyTray(state.externals[idx], s, { external: true });
      }
    }
  }
  return JSON.stringify(state) !== before;
}
function activeSlot(state) {
  if (state.activeAms !== null && state.activeAms !== void 0) return { unit: state.activeAms, tray: state.activeTray };
  const printing = ["RUNNING", "PREPARE", "PAUSE"].includes(state.gcodeState);
  if (state.amsReported && Object.keys(state.ams).length === 0 && printing) return { unit: "ext", tray: 0 };
  return { unit: null, tray: null };
}
function stageText(state) {
  if (state.stage === null || state.stage === void 0 || state.stage < 0 || state.stage === 255) return "";
  if (state.stage === 0) return "";
  return STAGES[state.stage] || `Stage ${state.stage}`;
}
var HISTORY_STEP_MS2 = 15e3;
var HISTORY_KEEP_MS = 65 * 6e4;
function sampleHistory(state, now = Date.now()) {
  if (!state.gotReport) return false;
  const last = state.history[state.history.length - 1];
  if (last && now - last.t < HISTORY_STEP_MS2) return false;
  state.history.push({ t: now, nozzle: state.nozzle.cur, nozzle2: state.nozzle2.cur, bed: state.bed.cur, chamber: state.chamber.cur });
  while (state.history.length && now - state.history[0].t > HISTORY_KEEP_MS) state.history.shift();
  return true;
}
function otherNozzleSlots(state) {
  if (!state.snowSeen || state.nozzleCount < 2) return [];
  return state.nozzleSlots.map((slot, nozzle) => slot && nozzle !== state.activeNozzle ? { ...slot, nozzle } : null).filter(Boolean);
}
function alertState(state, level = "any") {
  let reason = null;
  if (state.hmsCount) reason = "alert";
  else if (state.printError) reason = "error";
  else if (state.gcodeState === "FAILED") reason = "failed";
  else if (level === "any" && state.gcodeState === "PAUSE") reason = "paused";
  if (!reason) return null;
  // Every separate thing wrong right now, so silencing one doesn't hide (or re-flash because of) another.
  const parts = state.hmsAlerts.map((a) => `hms:${a.code}`);
  if (state.printError) parts.push(`error:${state.printError}`);
  if (state.gcodeState === "FAILED") parts.push("failed");
  if (level === "any" && state.gcodeState === "PAUSE") parts.push("paused");
  return { reason, parts };
}
function externalDebug(msg) {
  const p = msg?.print;
  if (!p) return null;
  const out = {};
  if (p.vt_tray) out.vt_tray = { id: p.vt_tray.id, type: p.vt_tray.tray_type, color: p.vt_tray.tray_color, remain: p.vt_tray.remain };
  if (Array.isArray(p.vir_slot)) out.vir_slot = p.vir_slot.map((s) => ({ id: s?.id, type: s?.tray_type, color: s?.tray_color }));
  if (p.ams && p.ams.tray_now !== void 0) out.tray_now = p.ams.tray_now;
  if (p.ams && Array.isArray(p.ams.ams)) out.ams_units = p.ams.ams.map((a) => a.id);
  const snow = p.device?.extruder?.info;
  if (Array.isArray(snow)) out.snow = snow.map((e) => [e.id, e.snow]);
  if (p.device?.extruder?.state !== void 0) out.extruder_state = p.device.extruder.state;
  return Object.keys(out).length ? out : null;
}
module.exports = { createState, applyReport, sampleHistory, HISTORY_STEP_MS: HISTORY_STEP_MS2, activeSlot, otherNozzleSlots, alertState, stageText, externalDebug, SPEEDS };

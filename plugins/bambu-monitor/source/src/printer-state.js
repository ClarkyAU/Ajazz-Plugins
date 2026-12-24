'use strict';
// What is known about a printer, kept up to date from its reports. Printers send everything when asked ("pushall") and
// after that only what changed.
const errors = require('./errors');

const STAGES = {
  1: 'Bed leveling', 2: 'Preheating bed', 3: 'Vibration comp.', 4: 'Changing filament', 5: 'M400 pause', 6: 'Filament runout',
  7: 'Heating nozzle', 8: 'Calibrating extrusion', 9: 'Scanning bed', 10: 'First layer check', 11: 'Identifying plate',
  12: 'Calibrating lidar', 13: 'Homing', 14: 'Cleaning nozzle', 15: 'Checking temps', 16: 'Paused by you', 17: 'Front cover fell',
  18: 'Calibrating lidar', 19: 'Flow calibration', 20: 'Nozzle temp fault', 21: 'Bed temp fault', 22: 'Unloading filament',
  23: 'Skipped step', 24: 'Loading filament', 25: 'Motor noise cal.', 26: 'AMS lost', 27: 'Heatbreak fan slow', 28: 'Chamber temp fault',
  29: 'Cooling chamber', 30: 'Paused (G-code)', 31: 'Motor noise demo', 32: 'Nozzle clump found', 33: 'Cutter error',
  34: 'First layer error', 35: 'Nozzle clog', 39: 'Nozzle offset cal.', 40: 'Hot bed leveling', 41: 'Check quick release',
  42: 'Check door & cover', 47: 'Bed leveling 1', 48: 'Bed leveling 2', 49: 'Heating chamber', 50: 'Cooling bed', 51: 'Calibration lines',
  52: 'Checking material', 54: 'Waiting for bed', 55: 'Checking material', 57: 'Measuring surface', 58: 'Thermal precond.',
  63: 'Chamber settling', 64: 'Preparing hotend', 66: 'Purifying air', 69: 'Cooling nozzle', 72: 'Detecting hotend', 76: 'Pre-extrusion',
  77: 'Preparing AMS',
};
const SPEEDS = { 1: 'Silent', 2: 'Standard', 3: 'Sport', 4: 'Ludicrous' };

const emptyTray = () => ({ present: false, seen: false, type: '', color: null, remain: -1, name: '' });
const temp = () => ({ cur: null, target: null });

const createState = (serial) => ({
  serial,
  name: '',
  model: '',
  cloudOnline: null, // what the cloud's list says
  heardAt: 0, // time of the last report
  known: '', // everything below as text, to see whether a report changes anything
  gotReport: false,
  gcodeState: '', // IDLE, PREPARE, RUNNING, PAUSE, FINISH, FAILED or SLICING
  percent: null,
  remainingMin: null,
  layer: null,
  totalLayers: null,
  stage: null,
  jobName: '',
  startedAt: null,
  pausedAt: null, // null as well if it was paused before we connected
  errorCode: null, // print_error, null until the printer has told us
  printError: 0, // the same, but only codes that Bambu documents as errors
  failure: null, // while the printer says FAILED: { live, hadError, hadAlert }
  alerts: [], // health messages that the printer shows: { code, text }
  nozzle: temp(), // the right one on printers with two
  nozzle2: temp(),
  bed: temp(),
  chamber: temp(),
  ams: {}, // id: { humidity, dryMin, trays: [4] }
  amsReported: false, // whether the printer has told us which AMS units it has
  externals: [emptyTray(), emptyTray()], // external spools; the second one only with two nozzles
  slot: null, // the spool in use: { unit: AMS id, 'ext' or 'ext2', tray }
  trayNow: undefined, // the spool in use on printers with one nozzle
  nozzleSlots: [undefined, undefined], // the spool of each nozzle on printers with two
  activeNozzle: 0,
  nozzleCount: 1,
  lights: {}, // name: on or off
  speedLevel: null,
  speedPct: null,
  history: [], // temperatures for the graph: { t, nozzle, nozzle2, bed, chamber }
});

/** The objects of a list, if it is one. */
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
/** A number, or undefined for anything else. */
const num = (v) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

function parseColor(hex) {
  const [r, g, b] = (/^[0-9a-f]{6}/i.exec(hex) ? hex.match(/../g) : []).map((x) => parseInt(x, 16));
  return b === undefined ? null : { r, g, b };
}

function applyTray(tray, t, external) {
  if (!external && Object.keys(t).length === 1) return { ...emptyTray(), seen: true }; // an AMS slot with only its id is empty
  const next = { ...tray, seen: true };
  if ('tray_type' in t || 'tray_color' in t) Object.assign(next, { type: t.tray_type || '', present: !!t.tray_type, color: parseColor(t.tray_color), name: t.tray_sub_brands || '' });
  if (!external && 'remain' in t) next.remain = num(t.remain) ?? -1;
  return next;
}

// The spool a nozzle is connected to, packed in one number.
function decodeSnow(snow) {
  const unit = snow >> 8 & 255;
  if ((snow & 255) === 255) return null;
  return unit === 255 ? { unit: 'ext', tray: 0 } : unit === 254 ? { unit: 'ext2', tray: 0 } : { unit, tray: unit >= 128 ? 0 : snow & 3 };
}
function decodeTrayNow(n) {
  if (n === 255) return null;
  return n === 254 ? { unit: 'ext', tray: 0 } : n >= 128 ? { unit: n, tray: 0 } : { unit: n >> 2, tray: n & 3 };
}

/** Takes in a report. Returns whether anything changed. */
function applyReport(state, msg) {
  const p = msg.print;
  if (!p || typeof p !== 'object') return false;
  const was = state.gcodeState, says = p.gcode_state;
  const take = (key, value) => { if (num(value) !== undefined) state[key] = num(value); };
  state.gotReport = true;
  if (says) state.gcodeState = says;
  take('percent', p.mc_percent);
  take('remainingMin', p.mc_remaining_time);
  take('layer', p.layer_num);
  take('totalLayers', p.total_layer_num);
  take('stage', p.stg_cur);
  take('speedLevel', p.spd_lvl);
  take('speedPct', p.spd_mag);
  if (typeof p.subtask_name === 'string') state.jobName = p.subtask_name;

  // Problems. Printers keep saying FAILED until the next print, even after you clear the error on their screen. So go by
  // the error itself: once it's gone (or was already gone when we connected), the printer is idle.
  take('errorCode', p.print_error);
  if (num(p.print_error) !== undefined) state.printError = errors.isPrintError(state.errorCode) ? state.errorCode : 0;
  if (Array.isArray(p.hms)) state.alerts = errors.describe(list(p.hms));
  if (says) state.failure = says === 'FAILED' ? state.failure || { live: was !== '', hadError: false, hadAlert: false } : null;
  if (state.failure) {
    const f = state.failure;
    if (state.errorCode) f.hadError = true;
    if (state.alerts.length) f.hadAlert = true;
    const cleared = state.errorCode === 0 && (f.hadError || !f.live || (f.hadAlert && !state.alerts.length));
    state.gcodeState = cleared ? 'IDLE' : 'FAILED';
  }

  // Times
  const busy = (s) => s === 'RUNNING' || s === 'PREPARE' || s === 'PAUSE', started = num(p.gcode_start_time);
  if (started > 1e9) state.startedAt = started * 1000;
  else if (busy(state.gcodeState) && !busy(was) && was) state.startedAt = Date.now();
  if (state.gcodeState !== 'PAUSE') state.pausedAt = null;
  else if (was !== 'PAUSE') state.pausedAt = was ? Date.now() : null;

  // Temperatures. Newer printers pack the temperature and what it's set to in one number.
  const { extruder, bed, ctc } = p.device || {}, nozzles = list(extruder?.info).filter((n) => n.id === 0 || n.id === 1);
  const read = (sensor, packed, cur, target) => {
    if (num(packed) !== undefined) Object.assign(sensor, { cur: packed & 65535, target: packed >>> 16 });
    else {
      if (num(cur) !== undefined) sensor.cur = Math.round(num(cur));
      if (num(target) !== undefined) sensor.target = Math.round(num(target));
    }
  };
  if (nozzles.length) for (const n of nozzles) read(n.id ? state.nozzle2 : state.nozzle, n.temp);
  else read(state.nozzle, undefined, p.nozzle_temper, p.nozzle_target_temper);
  read(state.bed, bed?.info?.temp, p.bed_temper, p.bed_target_temper);
  read(state.chamber, ctc?.info?.temp, p.chamber_temper);

  for (const { node, mode } of list(p.lights_report)) state.lights[node] = mode === 'on' || mode === 'flashing';

  // Filament
  const { ams: units, tray_now: trayNow } = p.ams || {};
  if (Array.isArray(units)) {
    state.amsReported = true;
    for (const u of list(units)) {
      const id = num(u.id), humidity = num(u.humidity_raw);
      if (id === undefined) continue;
      const ams = (state.ams[id] = state.ams[id] || { humidity: null, dryMin: 0, trays: [0, 1, 2, 3].map(emptyTray) });
      if (humidity >= 1 && humidity <= 100) ams.humidity = humidity;
      ams.dryMin = num(u.dry_time) ?? ams.dryMin;
      for (const t of list(u.tray)) if (ams.trays[t.id]) ams.trays[t.id] = applyTray(ams.trays[t.id], t);
    }
  }
  if (num(trayNow) !== undefined) state.trayNow = decodeTrayNow(num(trayNow));
  if (num(extruder?.state) !== undefined) {
    state.activeNozzle = extruder.state >> 4 & 15;
    state.nozzleCount = extruder.state & 15 || state.nozzleCount;
  }
  for (const { id, snow } of nozzles) {
    if (num(snow) === undefined) continue;
    state.nozzleSlots[id] = decodeSnow(snow);
    if (id === 1) state.nozzleCount = Math.max(state.nozzleCount, 2);
  }
  const perNozzle = state.nozzleSlots.some((s) => s !== undefined) && (state.nozzleCount > 1 || state.trayNow === undefined);
  state.slot = (perNozzle ? state.nozzleSlots[state.activeNozzle] : state.trayNow) || null;

  const spools = list(p.vir_slot), two = spools.length > 1 || state.nozzleCount > 1;
  for (const s of list([p.vt_tray, ...spools])) {
    const i = two && s !== p.vt_tray && num(s.id) === 254 ? 1 : 0;
    state.externals[i] = applyTray(state.externals[i], s, true);
  }
  const { history, heardAt, known, ...rest } = state;
  state.known = JSON.stringify(rest);
  return state.known !== known;
}

const isPrinting = ({ gcodeState }) => ['RUNNING', 'PREPARE', 'PAUSE', 'SLICING'].includes(gcodeState);

/** The spool in use: { unit, tray }, or null. A printer without an AMS prints from the external spool. */
function activeSlot(state) {
  const noAms = state.amsReported && !Object.keys(state.ams).length;
  return state.slot || (noAms && isPrinting(state) && state.gcodeState !== 'SLICING' ? { unit: 'ext', tray: 0 } : null);
}

/** 'L' or 'R' if this spool is loaded in the nozzle that isn't printing now. */
function otherNozzle({ nozzleCount, nozzleSlots, activeNozzle }, { unit, tray }) {
  const i = nozzleCount < 2 ? -1 : nozzleSlots.findIndex((s, n) => s && n !== activeNozzle && s.unit === unit && s.tray === tray);
  return i < 0 ? '' : i ? 'L' : 'R';
}

const stageText = ({ stage }) => (stage > 0 && stage !== 255 ? STAGES[stage] || `Stage ${stage}` : '');

/**
 * What needs attention: { reason, parts }, or null. level: 'any' (paused prints too) or 'errors'. parts: every separate
 * thing that is wrong, so that silencing one doesn't hide another.
 */
function alertState({ alerts, printError, gcodeState }, level) {
  const parts = alerts.map((a) => `hms:${a.code}`);
  if (printError) parts.push(`error:${printError}`);
  if (gcodeState === 'FAILED') parts.push('failed');
  if (gcodeState === 'PAUSE' && level === 'any') parts.push('paused');
  return parts.length ? { reason: alerts.length ? 'alert' : printError ? 'error' : parts[0], parts } : null;
}

const HISTORY_STEP_MS = 15000, HISTORY_KEEP_MS = 65 * 60000;
/** Remembers the temperatures for the graph, every 15 seconds at most. */
function sampleHistory(state) {
  const { history } = state, t = Date.now(), last = history[history.length - 1];
  if (!state.gotReport || (last && t - last.t < HISTORY_STEP_MS)) return;
  history.push({ t, nozzle: state.nozzle.cur, nozzle2: state.nozzle2.cur, bed: state.bed.cur, chamber: state.chamber.cur });
  if (t - history[0].t > HISTORY_KEEP_MS) history.shift();
}

module.exports = { createState, applyReport, sampleHistory, HISTORY_STEP_MS, isPrinting, activeSlot, otherNozzle, alertState, stageText, SPEEDS };

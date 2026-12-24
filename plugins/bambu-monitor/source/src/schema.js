// The settings of a key: used by the plugin (defaults, what Automatic shows) and by the settings panel (its form).
// Every setting is saved with its key; only the Setup key saves something for all keys: the Bambu sign-in.
(function (exports) {
  'use strict';
  // Fields: { key, label, type, default, options, hint, show(settings, role): whether the panel shows it }. role: what the key shows.
  const toggle = (key, label, on, more) => ({ key, label, type: 'toggle', default: on, ...more });
  const select = (key, label, options, more) => ({ key, label, type: 'select', options, default: options[0][0], ...more });

  const JOIN = toggle('join', 'Join with neighbouring keys', true, { hint: 'Off: this key stands alone even next to keys of the same type.' });
  const IDLE = select('idle', 'When not printing', [['normal', 'Show normally'], ['dim', 'Dim the key'], ['blank', 'Blank']]);
  const TITLE = toggle('showTitle', 'Show the title', true, { hint: 'The small heading at the top, e.g. "PROGRESS".' });
  const subLine = (roles) => toggle('showSub', 'Show the small line underneath', true, { show: (s, role) => roles.includes(role) });
  // "Go to a page" uses the Ajazz software's folders for plugins (its official page switch does nothing in 3.10.200).
  const press = (...more) => select('press', 'On press', [['refresh', 'Refresh'], ...more, ['page', 'Go to a page (experimental)'], ['none', 'Do nothing']]);
  const PAGE = {
    key: 'pageTarget', label: 'Page', type: 'select', options: 'pages', default: '', show: (s) => s.press === 'page',
    hint: "Experimental: opens that page as a folder. Use the page's own back key to return. Changes you make while it's open this way are not kept.",
  };

  // shows: the choices of "Shows"; auto: what Automatic shows along a row, single: on one key, span: shared by rows underneath
  const KINDS = {
    setup: { shows: [], fields: [] },
    print: {
      shows: [['', 'Automatic'], ['status', 'Status'], ['progress', 'Progress'], ['time', 'Time left'], ['finish', 'Finish time'], ['elapsed', 'Time elapsed'],
        ['layer', 'Layer'], ['job', 'Job name'], ['speed', 'Speed mode'], ['alerts', 'Alerts'], ['bar', 'Progress bar (spans keys)']],
      auto: ['status', 'progress', 'time', 'finish', 'layer'],
      single: 'progress',
      span: 'bar',
      hint: '<b>Automatic</b>: one key shows the progress. A row shows status, progress, time left, finish time and layer; rows underneath share one progress bar.',
      fields: [
        select('clock', 'Clock', [['system', 'Windows setting'], ['12', '12-hour'], ['24', '24-hour']]),
        toggle('flashOnAlert', 'Flash on alert', false, { hint: 'Blinks red while the printer needs attention. Press any flashing key to silence that alert.' }),
        select('alertLevel', 'Alert means', [['any', 'Errors, alerts and paused prints'], ['errors', 'Errors and alerts only']], { show: (s) => s.flashOnAlert }),
        select('flashFor', 'Stop flashing after', [['0', 'Never'], ['1', '1 minute'], ['5', '5 minutes'], ['15', '15 minutes']], { show: (s) => s.flashOnAlert }),
        toggle('showBar', 'Show the progress bar', (role) => role === 'progress', { show: (s, role) => role === 'progress' || role === 'time' }),
        press(['studio', 'Open Bambu Studio'], ['url', 'Open a web page']),
        { key: 'pressUrl', label: 'Web page', type: 'text', default: '', placeholder: 'https://…', show: (s) => s.press === 'url' },
        PAGE, TITLE, subLine(['status', 'finish', 'layer', 'speed']), IDLE, JOIN,
      ],
    },
    temp: {
      shows: [['', 'Automatic'], ['nozzle2', 'Left nozzle (dual-nozzle printers)'], ['nozzle', 'Nozzle (right nozzle on dual-nozzle printers)'], ['bed', 'Bed'], ['chamber', 'Chamber'], ['graph', 'Graph (spans keys)']],
      auto: ['nozzle2', 'nozzle', 'bed', 'chamber'],
      single: 'nozzle',
      span: 'graph',
      hint: '<b>Automatic</b>: one key shows the nozzle. A row shows nozzle, bed and chamber (left then right nozzle on dual-nozzle printers); rows underneath share one temperature graph.',
      fields: [
        select('unit', 'Units', [['C', '°C'], ['F', '°F']]),
        { key: 'warnAbove', label: 'Amber above', type: 'number', temp: true, default: '', placeholder: 'off', hint: 'The key turns amber or red above these temperatures. Leave blank for off.' },
        { key: 'alertAbove', label: 'Red above', type: 'number', temp: true, default: '', placeholder: 'off' },
        toggle('flashAtTarget', 'Flash when target reached', false),
        select('graphTime', 'Graph shows', [['10', 'Last 10 minutes'], ['30', 'Last 30 minutes'], ['60', 'Last hour']], { default: '30', show: (s, role) => role === 'graph' }),
        press(), PAGE, TITLE, subLine(['nozzle', 'nozzle2', 'bed', 'chamber']), IDLE, JOIN,
      ],
    },
    filament: {
      shows: [['', 'Automatic'], ['inuse', 'Filament in use'], ['slot', 'AMS slot'], ['ext', 'External spool'], ['ext2', 'External spool 2 (dual-nozzle)'], ['humidity', 'AMS humidity'], ['whole', 'Whole AMS (one key)']],
      single: 'inuse',
      hint: '<b>Automatic</b>: one key shows the filament in use. Keys side by side show the AMS slots one per key (A1, A2, …), then the external spool. A column shows the filament in use, the external spool and humidity.',
      fields: [
        select('amsUnit', 'AMS', [['0', 'AMS A'], ['1', 'AMS B'], ['2', 'AMS C'], ['3', 'AMS D']], { show: (s, role) => ['slot', 'humidity', 'whole'].includes(role) }),
        select('amsSlot', 'Slot', [['0', '1'], ['1', '2'], ['2', '3'], ['3', '4']], { show: (s) => s.show === 'slot' }),
        toggle('showRemain', 'Show how much is left', true, { show: (s, role) => role !== 'humidity' }),
        select('inUse', 'When in use', [['key', 'Green outline round the key'], ['spool', 'Ring round the spool'], ['off', 'No highlight']], { show: (s, role) => role !== 'humidity' && role !== 'whole' }),
        toggle('brand', 'Show brand name', false, { hint: 'e.g. "PLA Basic" instead of "PLA".', show: (s, role) => role !== 'humidity' && role !== 'whole' }),
        press(), PAGE, TITLE, subLine(['humidity']), IDLE, JOIN,
      ],
    },
    controls: {
      shows: [['', 'Automatic'], ['pause', 'Pause / Resume'], ['stop', 'Stop print'], ['light', 'Light'], ['speed', 'Print speed']],
      auto: ['pause', 'stop', 'light', 'speed'],
      single: 'pause',
      hint: '<b>Automatic</b>: one key is Pause / Resume. A row adds Stop, Light and Print speed. Stop needs two presses within 3 seconds.',
      fields: [
        select('lightNode', 'Light', [['chamber_light', 'Chamber light'], ['chamber_light2', 'Chamber light 2'], ['heatbed_light', 'Heatbed light']], { show: (s, role) => role === 'light' }),
        select('speedPress', 'On press', [['up', 'Next mode'], ['down', 'Previous mode'], ['set', 'Set a mode']], { show: (s, role) => role === 'speed' }),
        select('speedLevel', 'Mode', [['1', 'Silent'], ['2', 'Standard'], ['3', 'Sport'], ['4', 'Ludicrous']], { default: '2', show: (s, role) => role === 'speed' && s.speedPress === 'set' }),
        subLine(['pause', 'light', 'speed']), IDLE, JOIN,
      ],
    },
  };

  // Keys made with version 1 are hidden from the list of actions and work as one of the new kinds.
  const BOARDS = { temps: ['temp', ''], ams: ['filament', ''], job: ['print', 'job'], alerts: ['print', 'alerts'] };
  const OLD = {
    progress: () => ['print', 'progress'],
    time: (s) => ['print', { eta: 'finish', elapsed: 'elapsed' }[s.main] || 'time'],
    status: () => ['print', 'status'],
    infoboard: (s) => BOARDS[s.show] || ['print', ''],
    temp: (s) => ['temp', s.sensor],
    ams: () => ['filament', 'slot'],
    external: (s) => ['filament', s.spool === 'ext2' ? 'ext2' : 'ext'],
    amsunit: () => ['filament', 'whole'],
    pause: () => ['controls', 'pause'],
    stop: () => ['controls', 'stop'],
    light: () => ['controls', 'light'],
    speed: () => ['controls', 'speed'],
  };

  /** The last part of an action's id and the saved settings -> { kind, settings, old }. Old settings are translated once and then marked v: 2. */
  function normalise(id, s) {
    if (s.show === 'strip') s = { ...s, show: s.v === 2 && id === 'amsunit' ? 'whole' : '' }; // 2.0.0 had an AMS across keys
    if (KINDS[id] && (id !== 'temp' || (s.v !== 2 && (s.show !== undefined || !s.sensor)))) return { kind: id, settings: s, old: false };
    if (s.v === 2 && KINDS[s.kind]) return { kind: s.kind, settings: s, old: true };
    if (!OLD[id]) return {};
    const [kind, show] = OLD[id](s), settings = { ...s, show, v: 2, kind };
    if (kind === 'temp' && (s.unit || s.units)) settings.unit = s.unit || s.units;
    if (id === 'infoboard' && s.flashOnAlert === undefined) settings.flashOnAlert = true;
    if (id === 'speed') Object.assign(settings, s.press && s.press !== 'none' && { speedPress: s.press }, s.level && { speedLevel: s.level });
    if (kind === 'filament' && s.inUse === 'both') settings.inUse = 'key';
    if (id === 'ams' && s.showBrand !== undefined && s.brand === undefined) settings.brand = s.showBrand;
    if (id === 'external' && s.extLine === 'brand') settings.brand = true;
    return { kind, settings, old: true };
  }

  /** A field's value for a key. A default can depend on what the key shows: undefined without a role. */
  function valueOf(field, settings, role) {
    let v = settings[field.key];
    if (v === undefined || v === null || v === '') v = typeof field.default === 'function' ? role && field.default(role) : field.default;
    return field.type === 'toggle' && v !== undefined ? v === true || v === 'true' : v;
  }
  /** All settings of a key, with defaults. */
  function resolve(kind, settings) {
    const all = { ...settings, show: settings.show || '' };
    for (const f of KINDS[kind].fields) all[f.key] = valueOf(f, settings);
    return all;
  }

  Object.assign(exports, { KINDS, normalise, valueOf, resolve });
})(typeof window === 'undefined' ? exports : (window.BAMBU_SCHEMA = {}));

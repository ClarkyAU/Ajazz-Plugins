'use strict';
// Moves keys from earlier versions to the current actions inside a Stream Dock
// profile manifest, keeping each key's place and turning old settings into
// each key's own settings:
//   v1  dev.nowplaying.deck.*              -> art / info / buttons
//   v2  com.clarkyau.nowplaying.display    -> art / info / time / progress
// Used by tools/migrate-profile.js and the tests; installer/install.ps1 does
// the same steps in PowerShell.

const { ID, OLD_ID, CONTROLS, INFO_SHOWS, cleanKeySettings } = require('./settings');

// v1: dev.nowplaying.deck.<action> with one set of shared settings.
function fromV1(oldAction, old) {
  const o = old && typeof old === 'object' ? old : {};
  const look = {
    size: o.textSize, scroll: o.scrollSpeed, titleColor: o.titleColor, artistColor: o.artistColor,
    background: o.textBackground, press: o.artPress,
    style: o.controlStyle, color: o.controlColor, customColor: o.customColor
  };
  const info = (show) => ({ action: 'info', settings: cleanKeySettings('info', { ...look, show }) });
  switch (oldAction) {
    case 'art': return { action: 'art', settings: cleanKeySettings('art', look) };
    case 'title': return info('title');
    case 'artist': return info('artist');
    case 'combined': return info('auto');
    default:
      return CONTROLS.includes(oldAction) ? { action: oldAction, settings: cleanKeySettings(oldAction, look) } : null;
  }
}

// v2: com.clarkyau.nowplaying.display, with "show" (auto = what it showed then).
function fromV2(settings, resolved) {
  const s = settings && typeof settings === 'object' ? settings : {};
  let show = s.show === 'auto' ? (resolved || 'art') : s.show;
  if (show === 'art') return { action: 'art', settings: cleanKeySettings('art', s) };
  if (show === 'time') return { action: 'time', settings: cleanKeySettings('time', s) };
  if (show === 'progress') return { action: 'progress', settings: cleanKeySettings('progress', s) };
  if (!INFO_SHOWS.includes(show)) show = 'auto';
  return { action: 'info', settings: cleanKeySettings('info', { ...s, show }) };
}

const NAMES = {
  art: 'Album Art', info: 'Track Info', time: 'Time', progress: 'Progress Bar',
  playpause: 'Play / Pause', prev: 'Previous Track', next: 'Next Track',
  voldown: 'Volume Down', volup: 'Volume Up', mute: 'Mute'
};

// The v1 plugin logged its settings each time they changed; the last line wins.
function oldSettingsFromLog(logText) {
  let found = null;
  for (const line of String(logText || '').split(/\r?\n/)) {
    const m = / settings (\{.*\})\s*$/.exec(line);
    if (m) { try { found = JSON.parse(m[1]); } catch (_) { /* skip */ } }
  }
  return found;
}

// v1Settings: the old shared settings (or null). Automatic v2 keys become Album Art.
function migrateProfile(manifest, v1Settings) {
  const out = JSON.parse(JSON.stringify(manifest));
  const moved = [];
  for (const [pos, a] of Object.entries(out.Actions || {})) {
    if (!a || typeof a.UUID !== 'string') continue;
    let conv = null, from = null;
    if (a.UUID.startsWith(OLD_ID + '.')) {
      from = a.UUID.slice(OLD_ID.length + 1);
      conv = fromV1(from, v1Settings || {});
    } else if (a.UUID === `${ID}.display`) {
      from = `display (${(a.Settings && a.Settings.show) || 'auto'})`;
      conv = fromV2(a.Settings, null);
    }
    if (!conv) continue;
    a.UUID = `${ID}.${conv.action}`;
    a.Name = NAMES[conv.action];
    a.Settings = conv.settings;
    a.State = 0;
    a.States = [{ Image: `static/${conv.action}.png`, TitleAlignment: 'bottom', FontSize: '10', ShowTitle: false }];
    moved.push({ pos, from, to: conv.action });
  }
  return { manifest: out, moved };
}

module.exports = { migrateProfile, oldSettingsFromLog, fromV1, fromV2 };

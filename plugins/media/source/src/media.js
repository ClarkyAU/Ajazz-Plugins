'use strict';
// Runs the Windows helper (media.exe, or media.ps1 where that cannot run) and
// keeps the current track:
// title, artist, album, player, play state, position/length and album art.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const EventEmitter = require('events');
const raster = require('./raster');

const EMPTY = { status: 'none', title: '', artist: '', album: '', app: '', duration: 0, position: 0, updated: 0 };

class Media extends EventEmitter {
  constructor({ dir, log }) {
    super();
    this.dir = dir;
    this.log = log;
    this.proc = null;
    this.useScript = false; // media.exe did not work here (an antivirus, say): use media.ps1
    this.buffer = '';
    this.restartDelay = 2000;
    this.restartTimer = null;
    this.stopping = false;
    this.anchor = null;            // { position, at }: where the song was, and when
    this.reportedStatus = 'none';  // last status Windows gave (state.status may be ahead of it)
    this.confirmTimer = null;
    this.state = { ...EMPTY };
    this.art = null;      // { href }
    this.accent = null;   // [r,g,b] from the art, or null
  }

  start() {
    clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const exe = path.join(this.dir, 'media.exe');
    const native = !this.useScript && fs.existsSync(exe);
    let cmd = native ? exe : 'powershell.exe';
    let args = native ? [] : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(this.dir, 'media.ps1')];
    if (process.env.NOWPLAYING_FAKE_HELPER) { // tests: a pretend media source
      cmd = process.execPath;
      args = [process.env.NOWPLAYING_FAKE_HELPER];
    }
    const startedAt = Date.now();
    let worked = false; // it has told us what is playing
    let proc;
    try { proc = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) {
      this.log('media helper error: ' + e.message);
      if (native) { this.useScript = true; this.start(); } else this.restartTimer = setTimeout(() => this.start(), 30000);
      return;
    }
    this.proc = proc;
    this.buffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => { worked = worked || chunk.includes('"state"'); this.onData(chunk); });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => this.log('helper stderr: ' + chunk.trim().slice(0, 400)));
    proc.stdin.on('error', () => {});
    let ended = false;
    const onEnd = (code) => {
      if (ended) return;
      ended = true;
      if (this.proc === proc) this.proc = null;
      clearTimeout(silent);
      if (this.stopping) return;
      if (native && !worked) {
        this.log(`media.exe does not run on this PC (code ${code}), using media.ps1 instead`);
        this.useScript = true;
        this.start();
        return;
      }
      this.restartDelay = Date.now() - startedAt > 60000 ? 2000 : Math.min(this.restartDelay * 2, 30000);
      this.log(`media helper stopped (code ${code}), restarting in ${this.restartDelay / 1000}s`);
      this.restartTimer = setTimeout(() => this.start(), this.restartDelay);
    };
    proc.on('exit', onEnd);
    proc.on('error', (e) => {
      this.log('media helper error: ' + e.message);
      if (proc.pid === undefined) onEnd('not started'); // never ran, so no exit event
    });
    // An antivirus can also hold a program back without stopping it.
    const silent = native ? setTimeout(() => { if (!worked) proc.kill(); }, 20000) : null;
    this.log(`media helper started (${path.basename(native ? exe : args[args.length - 1])})`);
  }

  onData(chunk) {
    this.buffer += chunk;
    let nl;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const lineText = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!lineText) continue;
      let msg;
      try { msg = JSON.parse(lineText); } catch (_) { this.log('helper sent: ' + lineText.slice(0, 200)); continue; }
      try { this.onMessage(msg); } catch (e) { this.log('media message error: ' + (e.stack || e)); }
    }
  }

  onMessage(msg) {
    if (msg.type === 'state') {
      const prev = this.state;
      const next = {
        status: msg.status || 'none',
        title: msg.title || '', artist: msg.artist || '', album: msg.album || '', app: msg.app || '',
        duration: Number(msg.duration) || 0, position: Number(msg.position) || 0, updated: Number(msg.updated) || 0
      };
      const trackChanged = next.title !== prev.title || next.artist !== prev.artist || next.app !== prev.app;
      this.updateAnchor(prev, next, trackChanged);
      this.state = next;
      this.reportedStatus = next.status;
      clearTimeout(this.confirmTimer);
      if (next.status === 'none' && prev.status !== 'none') this.setArt(null);
      this.emit('state', { trackChanged });
    } else if (msg.type === 'art') {
      let buf = null;
      if (msg.data) { try { buf = Buffer.from(msg.data, 'base64'); } catch (_) { buf = null; } }
      this.setArt(buf);
    } else if (msg.type === 'error') {
      this.log('helper: ' + msg.message);
    }
  }

  setArt(buf) {
    this.art = null;
    this.accent = null;
    if (buf && buf.length) {
      try {
        const art = raster.readArt(buf);
        if (art) {
          this.accent = accentFromImage(art.thumb);
          this.art = { href: art.href };
        } else {
          this.log('album art is in a format the plugin cannot read (starts with ' + buf.subarray(0, 12).toString('hex') + ')');
        }
      } catch (e) {
        this.log('could not read the album art: ' + e.message);
      }
    }
    this.emit('art');
  }

  // Position now, counting on from the last report while playing.
  timeline() {
    const s = this.state;
    if (!(s.duration > 0) || !this.anchor) return { known: false, position: 0, duration: 0, status: s.status };
    let pos = this.anchor.position;
    if (s.status === 'playing') {
      const since = Date.now() - this.anchor.at;
      if (since > 0 && since < 6 * 3600 * 1000) pos += since / 1000;
    }
    return { known: true, position: Math.min(Math.max(pos, 0), s.duration), duration: s.duration, status: s.status };
  }

  // Players report the position only now and then, often not on pause or
  // resume. If a report brings no new position, carry on from what is shown.
  updateAnchor(prev, next, trackChanged) {
    const fresh = !this.anchor || trackChanged || next.position !== prev.position ||
      next.updated !== prev.updated || next.duration !== prev.duration;
    // A new song can be reported a moment before its position: until then, start at 0.
    if (trackChanged && next.updated === prev.updated && next.position === prev.position) this.anchor = { position: 0, at: Date.now() };
    else if (fresh) this.anchor = { position: next.position, at: next.updated > 0 ? next.updated : Date.now() };
    else if (next.status !== prev.status) this.holdPosition();
  }

  holdPosition() {
    if (this.anchor) this.anchor = { position: this.timeline().position, at: Date.now() };
  }

  setStatus(status) {
    if (this.state.status === status) return;
    this.holdPosition();
    this.state.status = status;
  }

  // Shows the new state at once; goes back if the player does not follow.
  togglePlayPause() {
    this.command('playpause');
    const s = this.state.status;
    if (s === 'none') return;
    this.setStatus(s === 'playing' ? 'paused' : 'playing');
    clearTimeout(this.confirmTimer);
    this.confirmTimer = setTimeout(() => {
      if (this.state.status === this.reportedStatus) return;
      this.setStatus(this.reportedStatus);
      this.emit('state', { trackChanged: false });
    }, 2500);
  }

  command(cmd) {
    // Do not wait for the restart delay when a key is pressed.
    if (!this.proc && !this.stopping) this.start();
    if (this.proc && this.proc.stdin && this.proc.stdin.writable) this.proc.stdin.write(cmd + '\n');
  }

  stop() {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    clearTimeout(this.confirmTimer);
    if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch (_) { /* ignore */ } }
  }
}

// ---------------------------------------------------------------------------
// Album art helpers
// ---------------------------------------------------------------------------
// A vivid colour from the art (its most colourful hue, brightened for dark keys).
// Returns null for black-and-white art.
function accentFromImage(img) {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let total = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i] / 255, g = img.data[i + 1] / 255, b = img.data[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const weight = sat * sat * max;
    if (weight < 0.02) continue;
    let h;
    if (max === min) h = 0;
    else if (max === r) h = ((g - b) / (max - min) + 6) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    const bin = bins[Math.floor((h / 6) * 24) % 24];
    bin.w += weight; bin.r += r * weight; bin.g += g * weight; bin.b += b * weight;
    total += weight;
  }
  if (total < 1) return null;
  let best = -1, bestW = 0;
  for (let i = 0; i < 24; i++) {
    const w = bins[i].w + 0.5 * (bins[(i + 23) % 24].w + bins[(i + 1) % 24].w);
    if (w > bestW) { bestW = w; best = i; }
  }
  const bin = bins[best];
  let c = [bin.r / bin.w, bin.g / bin.w, bin.b / bin.w];
  const max = Math.max(...c), min = Math.min(...c);
  const sat = max === 0 ? 0 : (max - min) / max;
  const target = Math.min(0.85, Math.max(0.45, sat));
  c = c.map((v) => (max === min ? 0.9 : 0.9 * (1 - target * (max - v) / (max - min))));
  return c.map((v) => Math.round(v * 255));
}

function prettyApp(app) {
  if (!app) return '';
  const a = String(app);
  const known = [
    [/spotify/i, 'Spotify'], [/applemusic|apple music|itunes/i, 'Apple Music'], [/zunemusic|mediaplayer/i, 'Media Player'],
    [/vlc/i, 'VLC'], [/foobar/i, 'foobar2000'], [/musicbee/i, 'MusicBee'], [/tidal/i, 'TIDAL'], [/deezer/i, 'Deezer'],
    [/amazon/i, 'Amazon Music'], [/youtube/i, 'YouTube Music'], [/plex/i, 'Plex'], [/winamp/i, 'Winamp'], [/aimp/i, 'AIMP']
  ];
  for (const [re, name] of known) if (re.test(a)) return name;
  let name = a.split('!').pop().replace(/\.exe$/i, '');
  if (name.includes('_')) name = name.split('_')[0];
  if (name.includes('.')) name = name.split('.').pop();
  return name;
}

module.exports = { Media, prettyApp };

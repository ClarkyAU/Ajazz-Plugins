// A pretend Soundpad: answers on a pipe like the real one (see NOTES.md) and remembers what it was asked. Plays nothing.
//   node fake-soundpad.js <pipe> [milliseconds a sound lasts]     prints every command it gets
'use strict';
const net = require('net');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

class FakeSoundpad {
  // sounds: [{ title, url, category }], in the order of Soundpad's list
  constructor(pipe, sounds, { length = 1500, chunk = 0 } = {}) {
    Object.assign(this, { pipe, sounds, length, chunk, asked: [], status: 'STOPPED', recording: false, sockets: new Set(), connections: 0 });
  }

  listen() {
    this.server = net.createServer((s) => {
      this.connections++;
      this.sockets.add(s);
      s.on('error', () => {});
      s.on('close', () => this.sockets.delete(s));
      s.on('data', async (d) => {
        const answer = Buffer.from(this.answer(d.toString('utf8')));
        if (this.silent) return;
        // A long answer can arrive in pieces, also in the middle of a letter.
        const step = this.chunk || answer.length;
        for (let i = 0; i < answer.length && !s.destroyed; i += step) { s.write(answer.subarray(i, i + step)); await new Promise(setImmediate); }
      });
    });
    return new Promise((ok, bad) => this.server.once('error', bad).listen(this.pipe, ok));
  }
  close() { for (const s of this.sockets) s.destroy(); return new Promise((ok) => this.server.close(ok)); }

  tag(sound) { return `<Sound index="${this.sounds.indexOf(sound) + 1}" url="${esc(sound.url)}" artist="" title="${esc(sound.title)}" duration="0:10" addedOn="2026-10-08" lastPlayedOn="" playCount="0" tag="${esc(sound.title)}"/>`; }
  categories() { return [...new Set(this.sounds.map((s) => s.category))]; }
  play(sound) {
    if (!sound) return 'R-404';
    this.status = 'PLAYING';
    this.playing = sound.title;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.status = 'STOPPED'; }, this.length);
    return 'R-200';
  }

  answer(line) {
    this.asked.push(line);
    if (this.onAsk) this.onAsk(line);
    const [, name, inside] = /^(\w+)\((.*)\)$/s.exec(line) || [];
    const args = (inside || '').split(',').map((a) => a.trim());
    switch (name) {
      case 'IsAlive': return 'R-200';
      case 'GetVersion': return '4.0.10';
      case 'GetPlayStatus': return this.status;
      case 'GetSoundlist': {
        const [from, to] = inside ? args.map(Number) : [1, this.sounds.length];
        const some = this.sounds.slice(from - 1, to);
        return '<?xml version="1.0" encoding="UTF-8"?>\n' + (some.length ? `<Soundlist>\n  ${some.map((s) => this.tag(s)).join('\n  ')}\n</Soundlist>\n` : '<Soundlist/>\n');
      }
      case 'GetCategories':
        return '<?xml version="1.0" encoding="UTF-8"?>\n<Categories>\n' + [['All sounds', this.showAll ? this.sounds : [], this.showAll ? ' type="1"' : ' type="1" hidden="true"'], ...this.categories().map((c) => [c, this.sounds.filter((s) => s.category === c), ''])]
          .map(([name, sounds, more], i) => `  <Category index="${i + 1}"${more} name="${esc(name)}"` + (args[0] === 'true' && sounds.length ? `>\n    ${sounds.map((s) => this.tag(s)).join('\n    ')}\n  </Category>\n` : '/>\n')).join('') + '</Categories>\n';
      case 'DoPlaySound': return this.play(this.sounds[args[0] - 1]);
      case 'DoPlayRandomSound': return this.play(this.sounds[0]);
      case 'DoPlayRandomSoundFromCategory': return this.play(this.sounds.find((s) => s.category === this.categories()[args[0] - 2]));
      case 'DoStopSound': this.status = 'STOPPED'; return 'R-200';
      case 'DoTogglePause':
        if (this.status === 'STOPPED') return 'R-204';
        this.status = this.status === 'PAUSED' ? 'PLAYING' : 'PAUSED';
        return 'R-200';
      case 'DoStartRecording': this.recording = true; return 'R-200';
      case 'DoStopRecording': this.recording = false; return 'R-200';
      default: return 'R-400';
    }
  }
}

module.exports = { FakeSoundpad };
if (require.main === module) {
  const [pipe, length] = process.argv.slice(2);
  const f = new FakeSoundpad(pipe, [['output', 'My Sounds'], ['dog-bark', 'Animals'], ['cat-meow', 'Animals'], ['a song', 'Music']].map(([title, category]) => ({ title, category, url: `C:\\Sounds\\${title}.mp3` })), { length: Number(length) || 1500 });
  f.onAsk = (line) => console.log(new Date().toISOString().slice(17, 23), line);
  f.listen().then(() => console.log('listening'));
}

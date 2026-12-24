'use strict';
// Talks to Soundpad through its remote control pipe, and finds the sound a key means. See NOTES.md for the commands.
const net = require('net');

const PIPE = process.env.SOUNDPADKEYS_PIPE || '\\\\.\\pipe\\sp_remote_control';
const TIMEOUT = 3000;
// "R-200" or one word, or XML. Long XML arrives in pieces, so it is complete when its first tag is closed.
const complete = (text) => !text.startsWith('<') || /(<\/(Soundlist|Categories)>|<(Soundlist|Categories)\s*\/>)\s*$/.test(text);

function connect() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(PIPE, () => resolve(socket));
    socket.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('Soundpad is not open') : e));
  });
}

function question(socket, command) {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0);
    const end = (done, value) => {
      clearTimeout(timer);
      socket.off('data', data).off('close', closed);
      done(value);
    };
    const data = (piece) => {
      got = Buffer.concat([got, piece]);
      const text = got.toString('utf8').replace(/^\uFEFF/, '');
      if (complete(text)) end(resolve, text);
    };
    const closed = () => end(reject, new Error('Soundpad closed the connection'));
    const timer = setTimeout(() => end(reject, new Error('Soundpad did not answer')), TIMEOUT);
    socket.on('data', data).on('close', closed);
    socket.write(command);
  });
}

// Runs job(ask), where ask(command) returns Soundpad's answer. One job at a time and in order, so letting go of a key
// can't overtake pressing it. The connection is closed after each job: Soundpad may be closed and opened in between.
let last = Promise.resolve();
function talk(job) {
  const mine = last.then(async () => {
    const socket = await connect();
    let answered = 0;
    try {
      return await job(async (command) => {
        // Soundpad's own example warns that two commands in the same millisecond can break the pipe.
        while (Date.now() === answered) await new Promise(setImmediate);
        const text = await question(socket, command);
        answered = Date.now();
        return text;
      });
    } finally { socket.destroy(); }
  });
  last = mine.catch(() => {});
  return mine;
}

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)) : ENTITY[name] || all));

// GetCategories or GetSoundlist -> { categories: [{ index, name }], sounds: [{ index, title, file, category }] }
function parse(xml) {
  const list = { categories: [], sounds: [] }, open = [];
  for (const [, close, tag, inside, empty] of xml.matchAll(/<(\/?)(Category|Sound)\b((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g)) {
    if (close) { if (tag === 'Category') open.pop(); continue; }
    const a = {};
    for (const [, key, value] of inside.matchAll(/([\w:-]+)="([^"]*)"/g)) a[key] = plain(value);
    if (tag === 'Sound') list.sounds.push({ index: Number(a.index), title: a.title || '', file: a.url || '', category: open[open.length - 1] || '' });
    else {
      const name = a.type === '1' ? '' : a.name || ''; // type 1 is "All sounds", which is hidden unless you show it in Soundpad
      if (name) list.categories.push({ index: Number(a.index), name });
      if (!empty) open.push(name);
    }
  }
  list.sounds.sort((a, b) => !a.category - !b.category); // so a sound's own category comes before "All sounds"
  return list;
}

// The sound a key means. Its place in Soundpad's list changes whenever a sound is added, removed or sorted, so a key
// remembers the title and the file. A key from the old plugin has no file until it is pressed once. If several sounds
// have its title, the category tells which, and then PatchRank (0 = the first of them), as in the old plugin.
function find(sounds, { SoundSelect, CategorySelect, File, PatchName, PatchRank }) {
  const title = String(SoundSelect || '').trim(), file = String(File || '').toLowerCase();
  const isFile = (s) => file && s.file.toLowerCase() === file;
  const same = title ? sounds.filter((s) => s.title.trim() === title) : [];
  const exact = same.find(isFile);
  if (exact) return exact;
  const near = same.filter((s) => s.category === CategorySelect);
  const copies = [...new Map((near.length ? near : same).map((s) => [s.index, s])).values()].sort((a, b) => a.index - b.index); // a sound can be in two categories
  return (PatchName === SoundSelect && copies[PatchRank]) || copies[0]
    || sounds.find(isFile); // renamed in Soundpad
}

module.exports = { talk, parse, find };

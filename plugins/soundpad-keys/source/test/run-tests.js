// Tests the built plugin with a pretend deck, a pretend Soundpad and a pretend plugins folder. Nothing on this PC is
// touched, and a real Soundpad is not asked anything. Build first. NODE20: the Node of the Ajazz software (20.8.1).
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const { FakeSoundpad } = require('./fake-soundpad');
const NODE = process.env.NODE20 || process.execPath, ID = 'com.clarkyau.soundpad', OLD = 'com.hotspot.soundpad';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (good, what, extra) => { if (good) passed++; else failed++; console.log((good ? '  ok   ' : '  FAIL ') + what + (good ? '' : '  ' + JSON.stringify(extra))); };
const until = async (test, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) { const v = test(); if (v) return v; } return null; };

const S = (title, category, file = `C:\\Sounds\\${title}.mp3`) => ({ title, category, url: file });
const SOUNDS = () => [S('output', 'My Sounds', 'C:\\Sounds\\output.wav'), S('output(1)', 'My Sounds'), S('output', 'My Sounds', 'C:\\Sounds\\output.mp3'), S('dog-bark', 'Animals'), S('cat-meow', 'Animals'),
  S('It\'s a song', 'Music'), S('Tom & "Jerry" <3', 'Music'), S('Мелодия ü 我的', 'Music'), S('output', 'Music', 'D:\\Music\\output.mp3')];

let count = 0;
// One pretend deck with the plugin and a Soundpad of its own.
async function deck({ sounds = SOUNDS(), open = true, options, pages } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'soundpad-keys-test-'));
  const dir = path.join(base, 'plugins', ID + '.sdPlugin'), pipe = `\\\\.\\pipe\\soundpad-keys-test-${process.pid}-${count++}`;
  fs.cpSync(path.join(__dirname, '..', 'build', ID + '.sdPlugin'), dir, { recursive: true });
  for (const [name, text] of Object.entries(pages || {})) { const f = path.join(base, 'profiles', name, 'manifest.json'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
  const d = { base, dir, got: [], soundpad: new FakeSoundpad(pipe, sounds, options) };
  if (open) await d.soundpad.listen();
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => wss.once('listening', r));
  const connected = new Promise((r) => wss.once('connection', r));
  d.plugin = spawn(NODE, [path.join(dir, 'plugin', 'index.js'), '-port', String(wss.address().port), '-pluginUUID', 'U', '-registerEvent', 'registerPlugin', '-info', '{"application":{"version":"3.10.188.226"}}'],
    { env: { ...process.env, TEMP: base, TMP: base, SOUNDPADKEYS_PIPE: pipe, AJAZZ_UPDATE_TEST_NORESTART: '1', AJAZZ_UPDATE_TEST_URL: 'http://127.0.0.1:9/' }, windowsHide: true });
  d.plugin.stderr.on('data', (x) => { d.errors = (d.errors || '') + x; });
  const socket = await connected;
  socket.on('message', (m) => d.got.push(JSON.parse(m)));
  await until(() => d.got.length);
  const send = (event, does, context, payload = {}) => socket.send(JSON.stringify({ event, action: `${ID}.${does}`, context, device: 'D', payload }));
  d.key = (does, settings, context = does, state = 0) => send('willAppear', does, context, { settings, state, coordinates: { column: 0, row: 0 }, controller: 'Keypad' });
  d.down = (does, context = does, payload) => send('keyDown', does, context, payload);
  d.up = (does, context = does) => send('keyUp', does, context);
  d.panel = (does, payload, context = does) => send('sendToPlugin', does, context, payload);
  d.send = send;
  d.of = (event, context) => d.got.filter((m) => m.event === event && (!context || m.context === context));
  d.press = async (does, context = does) => { const n = d.soundpad.asked.length; d.down(does, context); d.up(does, context); await until(() => d.soundpad.asked.slice(n).some((a) => a.startsWith('Do')) || d.of('showAlert').length > (d.alerts || 0), 4500); d.alerts = d.of('showAlert').length; return d.soundpad.asked.slice(n); };
  d.state = (test = () => true) => until(() => { const s = d.of('sendToPropertyInspector').pop(); return s && test(s.payload) && s.payload; });
  d.log = () => fs.readFileSync(path.join(dir, 'plugin.log'), 'utf8');
  d.end = async () => { d.plugin.kill(); for (const c of wss.clients) c.terminate(); wss.close(); if (d.soundpad.server) await d.soundpad.close().catch(() => {}); await sleep(100); fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };
  return d;
}
const old = (SoundSelect, CategorySelect, SoundIndexInput, more = {}) => ({ SoundSelect, CategorySelect, SoundIndexInput: String(SoundIndexInput), ShowTitleCheck: false, PatchName: SoundSelect, PatchIndex: String(SoundIndexInput), PatchRank: 0, ...more });
const DOG = old('dog-bark', 'Animals', 4);

const TESTS = {
  async 'Playing a sound'() {
    const d = await deck();
    d.key('play', DOG);
    await sleep(100);
    check(d.got.length === 1 && !d.soundpad.asked.length, 'a key that appears sends nothing and asks Soundpad nothing', [d.got, d.soundpad.asked]);
    let asked = await d.press('play');
    check(asked.join() === 'GetCategories(true, false),DoPlaySound(4)', 'the first press reads the list and plays', asked);
    const saved = await until(() => d.of('setSettings').pop());
    check(saved && saved.payload.File === 'C:\\Sounds\\dog-bark.mp3' && saved.payload.SoundSelect === 'dog-bark' && saved.payload.PatchRank === 0, 'the key remembers the file, and keeps its other settings', saved);
    asked = await d.press('play');
    check(asked.join() === 'GetSoundlist(4, 4),DoPlaySound(4)', 'the next press asks for that one place only', asked);
    check(d.of('setSettings').length === 1 && !d.of('setState').length && !d.of('setImage').length && !d.of('setTitle').length, 'nothing is sent to the deck that did not change', d.got);

    d.soundpad.sounds.unshift(S('new', 'Animals'), S('newer', 'Animals'));
    asked = await d.press('play');
    check(asked.pop() === 'DoPlaySound(6)' && d.soundpad.playing === 'dog-bark', 'sounds were added before it: the right one still plays', asked);
    d.soundpad.sounds.reverse();
    await d.press('play');
    check(d.soundpad.playing === 'dog-bark', 'the list was sorted: the right one still plays', d.soundpad.playing);
    d.soundpad.sounds.find((s) => s.title === 'dog-bark').title = 'Dog?';
    await d.press('play');
    check(d.soundpad.playing === 'Dog?' && (await until(() => d.of('setSettings').pop().payload.SoundSelect === 'Dog?')), 'renamed in Soundpad: found by its file, and the key takes the new name', d.soundpad.playing);
    d.soundpad.sounds = d.soundpad.sounds.filter((s) => s.title !== 'Dog?');
    d.soundpad.playing = '';
    asked = await d.press('play');
    check(d.of('showAlert').length === 1 && !d.soundpad.playing && /"Dog\?" is not in Soundpad/.test(d.log()), 'removed from Soundpad: the key warns and plays nothing', asked);
    check(!d.soundpad.sockets.size, 'the connection to Soundpad is closed after each press', d.soundpad.sockets.size);
    d.key('play', {}, 'empty');
    await d.press('play', 'empty');
    check(d.of('showAlert', 'empty').length === 1, 'a key without a sound warns');
    await d.end();
  },

  async 'Sounds with the same name, and strange names'() {
    const d = await deck({ options: { chunk: 7 } });
    const cases = [['first', old('output', 'My Sounds', 1), 'DoPlaySound(1)'], ['second', old('output', 'My Sounds', 3, { PatchRank: 1 }), 'DoPlaySound(3)'], ['other category', old('output', 'Music', 9), 'DoPlaySound(9)'], ['the category tells which', { SoundSelect: 'output', CategorySelect: 'Music' }, 'DoPlaySound(9)'],
      ['an old category', old('dog-bark', 'Gone', 4), 'DoPlaySound(4)'], ['a copy that is gone', old('output', 'My Sounds', 3, { PatchRank: 7 }), 'DoPlaySound(1)'], ['a rank of another sound', old('output', 'My Sounds', 3, { PatchName: 'x', PatchRank: 1 }), 'DoPlaySound(1)'],
      ['by file', { SoundSelect: 'output', CategorySelect: 'My Sounds', File: 'd:\\music\\OUTPUT.mp3' }, 'DoPlaySound(9)'], ['an apostrophe', old('It\'s a song', 'Music', 6), 'DoPlaySound(6)'], ['& " and <', old('Tom & "Jerry" <3', 'Music', 7), 'DoPlaySound(7)'],
      ['other alphabets, in pieces', old('Мелодия ü 我的', 'Music', 8), 'DoPlaySound(8)'], ['a space too many', old(' cat-meow ', 'Animals', 5), 'DoPlaySound(5)']];
    for (const [what, settings, want] of cases) {
      d.key('play', settings, what);
      const asked = await d.press('play', what);
      check(asked[asked.length - 1] === want, what, asked);
    }
    await d.end();
  },

  async 'Holding, order and speed'() {
    const d = await deck();
    d.key('play', { ...DOG, PTPModeCheck: true }, 'hold');
    d.down('play', 'hold');
    await until(() => d.of('setState', 'hold').length);
    check(d.soundpad.status === 'PLAYING' && d.of('setState', 'hold')[0].payload.state === 1, 'held: plays and shows its second picture');
    d.up('play', 'hold');
    await until(() => d.soundpad.status === 'STOPPED');
    check(d.soundpad.status === 'STOPPED' && d.of('setState', 'hold').pop().payload.state === 0, 'let go: stops and shows its first picture again', d.of('setState'));
    let n = d.soundpad.asked.length;
    for (let i = 0; i < 5; i++) { d.down('play', 'hold'); d.up('play', 'hold'); }
    await until(() => d.soundpad.asked.slice(n).filter((a) => /^Do/.test(a)).length === 10);
    const order = d.soundpad.asked.slice(n).filter((a) => /^Do/.test(a)).map((a) => a.slice(2, 4)).join('');
    check(order === 'PlSt'.repeat(5) && d.soundpad.status === 'STOPPED', 'tapped five times quickly: every stop comes after its play', order);

    d.key('play', DOG); d.key('play', old('cat-meow', 'Animals', 5), 'two'); d.key('stop', {});
    n = d.soundpad.asked.length;
    for (const [does, c] of [['play', 'play'], ['play', 'two'], ['play', 'play'], ['stop', 'stop'], ['play', 'two']]) d.down(does, c);
    await until(() => d.soundpad.asked.slice(n).filter((a) => /^Do/.test(a)).length === 5);
    const asked = d.soundpad.asked.slice(n).filter((a) => /^Do/.test(a));
    check(asked.join() === 'DoPlaySound(4),DoPlaySound(5),DoPlaySound(4),DoStopSound(),DoPlaySound(5)', 'keys pressed together are done in order', asked);
    const times = [];
    for (let i = 0; i < 20; i++) { const t = process.hrtime.bigint(), before = d.soundpad.asked.length; d.down('play'); while (d.soundpad.asked.length < before + 2) await new Promise((r) => setImmediate(r)); times.push(Number(process.hrtime.bigint() - t) / 1e6); }
    times.sort((a, b) => a - b);
    check(times[10] < 10, `from the press to Soundpad: ${times[10].toFixed(1)} ms`, times);
    d.key('play', { ...DOG, PTPModeCheck: true }, 'left', 1);
    check(await until(() => d.of('setState', 'left').length === 1 && d.of('setState', 'left')[0].payload.state === 0), 'a held key that went out of sight comes back with its first picture');
    await d.end();
  },

  async 'The other keys'() {
    const d = await deck();
    d.key('play', DOG); d.key('stop', {}); d.key('pause', {}); d.key('random', {}); d.key('random', { CategorySelect: 'Animals' }, 'archer'); d.key('random', { CategorySelect: 'Gone' }, 'gone'); d.key('record', {});
    check((await d.press('pause')).join() === 'DoTogglePause()' && !d.of('showAlert').length, 'Pause while nothing plays does no harm');
    await d.press('play');
    await d.press('pause');
    check(d.soundpad.status === 'PAUSED', 'Pause pauses');
    await d.press('pause');
    check(d.soundpad.status === 'PLAYING', 'and carries on');
    check((await d.press('stop')).join() === 'DoStopSound()' && d.soundpad.status === 'STOPPED', 'Stop stops');
    check((await d.press('random')).join() === 'DoPlayRandomSound(true, true)', 'Random plays any sound');
    let asked = await d.press('random', 'archer');
    check(asked.join() === 'GetCategories(false, false),DoPlayRandomSoundFromCategory(3, true, true)' && d.soundpad.playing === 'dog-bark', 'or one from a category', asked);
    await d.press('random', 'gone');
    check(d.of('showAlert', 'gone').length === 1, 'and warns when the category is gone');
    d.down('record');
    await until(() => d.of('setState', 'record').length);
    check(d.soundpad.recording && d.of('setState', 'record').pop().payload.state === 1, 'Record records while it is held');
    d.up('record');
    await until(() => !d.soundpad.recording);
    check(!d.soundpad.recording && d.of('setState', 'record').pop().payload.state === 0, 'and stops when it is let go');
    d.down('play', 'multi', { settings: old('cat-meow', 'Animals', 5), isInMultiAction: true });
    check(await until(() => d.soundpad.playing === 'cat-meow'), 'in a multi-action a key plays without appearing first');
    d.key('play', { ...DOG, ShowTitleCheck: true }, 'name');
    check(await until(() => d.of('setTitle', 'name').length === 1 && d.of('setTitle', 'name')[0].payload.title === 'dog-bark'), 'the sound\'s name can be on the key');
    d.panel('play', { type: 'settings', settings: DOG }, 'name');
    check(await until(() => d.of('setTitle', 'name').length === 2 && d.of('setTitle', 'name')[1].payload.title === ''), 'and goes when it is switched off');
    await d.end();
  },

  async 'Soundpad is closed, or does not answer'() {
    const d = await deck({ open: false });
    d.key('play', DOG); d.key('stop', {});
    await d.press('play');
    check(d.of('showAlert').length === 1 && /Soundpad is not open/.test(d.log()), 'closed: the key warns', d.log());
    await d.soundpad.listen();
    check((await d.press('play')).pop() === 'DoPlaySound(4)', 'opened: the next press plays');
    await until(() => !d.soundpad.sockets.size); // it has had the answer
    await d.soundpad.close();
    await d.press('play');
    check(d.of('showAlert').length === 2, 'closed again: the key warns', [d.of('showAlert').length, d.log()]);
    await d.soundpad.listen();
    d.soundpad.silent = true;
    await d.press('play');
    check(d.of('showAlert').length === 3 && /did not answer/.test(d.log()), 'no answer: the key warns after 3 seconds');
    d.soundpad.silent = false;
    check((await d.press('play')).pop() === 'DoPlaySound(4)' && !d.errors, 'and the next press plays', d.errors);
    await d.end();
  },

  async 'Settings panel'() {
    const d = await deck({ open: false });
    d.key('play', DOG);
    d.send('propertyInspectorDidAppear', 'play', 'play');
    d.panel('play', { type: 'hello' });
    let s = await d.state((p) => p.problem);
    check(s && s.problem === 'Soundpad is not open' && !s.sounds.length && s.update.current === require('../package.json').version, 'says that Soundpad is closed, and has the version', s);
    await d.soundpad.listen();
    d.panel('play', { type: 'reload' });
    s = await d.state((p) => !p.problem && p.sounds.length);
    check(s && s.sounds.length === 9 && s.categories.map((c) => c.name).join() === 'My Sounds,Animals,Music' && s.sound === 4, 'Reload: the sounds, the categories without the hidden one, and which sound this key has', s);
    d.soundpad.showAll = true;
    d.panel('play', { type: 'reload' });
    s = await d.state((p) => p.sounds.length === 18);
    check(s && s.categories.length === 3 && s.sounds.slice(0, 9).every((x) => x.category) && s.sound === 4, '"All sounds" shown in Soundpad: the panel still lists your own categories', s);
    d.panel('play', { type: 'settings', settings: { SoundSelect: 'cat-meow', CategorySelect: 'Animals', File: 'C:\\Sounds\\cat-meow.mp3' } });
    s = await d.state((p) => p.sound === 5);
    check(s && (await d.press('play')).pop() === 'DoPlaySound(5)', 'another sound is chosen and plays');
    d.send('propertyInspectorDidDisappear', 'play', 'play');
    await sleep(100);
    const n = d.got.length;
    d.panel('play', { type: 'settings', settings: DOG });
    await sleep(200);
    check(d.got.length === n, 'a closed panel gets nothing');
    await d.end();
  },

  async 'Moving keys from the old plugin'() {
    // As the Ajazz software writes a page: 4 spaces, and any text in titles.
    const page = (actions) => JSON.stringify({ Actions: Object.fromEntries(actions.map(([UUID, Settings, Title], i) => [`${i},0`, { ActionID: 'id' + i, Name: 'x', Settings, State: 0, States: [{ Image: 'Images/sound', Title: Title || '' }, { Image: 'own.png' }], UUID }])), Name: 'Soundboard ü 我' }, null, 4);
    const pages = {
      'A.sdProfile': page([[OLD + 'play', DOG, 'DOG "2"'], [OLD + 'stop', {}], ['com.hotspot.streamdock.page.next', {}]]),
      'A.sdProfile/profiles/B.sdProfile': page([[OLD + 'play', old('output', 'My Sounds', 3, { PatchRank: 1 }), 'com.hotspot.soundpadplay'], [OLD + 'playrand', {}], [OLD + 'pause', {}], [OLD + 'recordptt', {}], [OLD + 'remove', { SoundIndexInput: '3' }], [OLD + 'loadsoundlist', {}]]),
      'C.sdProfile': page([['com.clarkyau.bambumonitor.temp', {}]]),
    };
    const d = await deck({ pages });
    const read = (name) => fs.readFileSync(path.join(d.base, 'profiles', name, 'manifest.json'), 'utf8');
    const result = async () => { const f = path.join(d.dir, 'moved.json'); await until(() => fs.existsSync(f), 10000); await sleep(100); const r = JSON.parse(fs.readFileSync(f, 'utf8')); fs.rmSync(f); return r; };
    d.key('stop', {});
    d.send('propertyInspectorDidAppear', 'stop', 'stop');
    let s = await d.state((p) => p.moved);
    check(s && s.moved.old === 6 && s.moved.oldPages === 2 && s.moved.mine === 0 && !s.moved.last && !s.moved.canGoBack, 'counts the old keys on all pages', s && s.moved);

    // One page can't be written: none may change.
    const pagesAre = () => Object.keys(pages).every((p) => read(p) === pages[p]);
    let locked = path.join(d.base, 'profiles', 'A.sdProfile', 'manifest.json');
    fs.chmodSync(locked, 0o444);
    const { Moving } = require('../src/move');
    const names = require('../src/move').NAMES.flat();
    const exe = (way, list) => new Promise((r) => spawn(path.join(d.dir, 'plugin', 'move.exe'), [path.join(d.base, 'plugins'), path.join(d.base, 'profiles'), path.join(d.dir, 'moved-keys'), path.join(d.dir, 'moved.json'), way, ...list], { env: { ...process.env, AJAZZ_UPDATE_TEST_NORESTART: '1' }, windowsHide: true }).once('exit', r));
    let code = await exe('here', names), r = await result();
    check(code === 1 && !r.ok && r.message && r.keys === 0 && pagesAre(), 'the first page can\'t be written: no page is changed, and it says why', r);
    fs.chmodSync(locked, 0o666);
    locked = path.join(d.base, 'profiles', 'A.sdProfile/profiles/B.sdProfile', 'manifest.json');
    fs.chmodSync(locked, 0o444);
    code = await exe('here', names); r = await result();
    check(code === 1 && !r.ok && r.message && r.keys === 0 && pagesAre(), 'the last page can\'t be written: the ones before it are put back', r);
    fs.chmodSync(locked, 0o666);
    fs.rmSync(path.join(d.dir, 'moved-keys'), { recursive: true, force: true });

    d.panel('stop', { type: 'move' });
    s = await d.state((p) => p.moved && p.moved.busy);
    check(!!s, 'the button starts it, and the panel says so');
    r = await result();
    check(r.ok && r.keys === 6 && r.pages === 2 && !r.back, 'six keys on two pages', r);
    const want = (t) => t.split(`"UUID": "${OLD}playrand"`).join(`"UUID": "${ID}.random"`).split(`"UUID": "${OLD}play"`).join(`"UUID": "${ID}.play"`).split(`"UUID": "${OLD}stop"`).join(`"UUID": "${ID}.stop"`).split(`"UUID": "${OLD}pause"`).join(`"UUID": "${ID}.pause"`).split(`"UUID": "${OLD}recordptt"`).join(`"UUID": "${ID}.record"`);
    check(read('A.sdProfile') === want(pages['A.sdProfile']), 'only the names of the actions changed');
    const b = JSON.parse(read('A.sdProfile/profiles/B.sdProfile'));
    check(Object.values(b.Actions).map((a) => a.UUID.split('.').pop()).join() === 'play,random,pause,record,soundpadremove,soundpadloadsoundlist' && b.Actions['0,0'].Settings.PatchRank === 1 && b.Name === 'Soundboard ü 我', 'keys that this plugin does not have stay with the old one', b);
    check(read('C.sdProfile') === pages['C.sdProfile'], 'other pages are left alone');
    const kept = fs.readdirSync(path.join(d.dir, 'moved-keys'))[0];
    check(Object.keys(pages).filter((p) => p !== 'C.sdProfile').every((p) => fs.readFileSync(path.join(d.dir, 'moved-keys', kept, p, 'manifest.json'), 'utf8') === pages[p]), 'a copy of each changed page is kept', kept);

    // The moved keys as the software would now start them.
    for (const [i, a] of Object.entries(b.Actions)) if (a.UUID.startsWith(ID)) d.key(a.UUID.split('.').pop(), a.Settings, 'moved' + i);
    check((await d.press('play', 'moved0,0')).pop() === 'DoPlaySound(3)', 'a moved key plays the same sound as before');

    const pictures = ['sound', 'stop', 'playpauseAction', 'soundrand', 'recordptt'].filter((p) => !fs.existsSync(path.join(d.dir, 'Images', p + '.png')));
    check(!pictures.length, 'the pictures that old keys ask for are there', pictures);

    const undo = new Moving(d.dir);
    fs.mkdirSync(path.join(d.base, 'plugins', 'com.hotspot.soundpad.sdPlugin'));
    const now = await undo.view();
    check(now.old === 0 && now.mine === 6 && now.canGoBack, 'they are counted as this plugin\'s now', now);
    await exe('back', require('../src/move').NAMES.flatMap(([a, b]) => [b, a]));
    r = await result();
    check(r.ok && r.back && pagesAre(), 'moving back gives exactly the pages from before', r);
    await d.end();
  },
};

(async () => {
  const only = process.argv[2];
  await Promise.all(Object.entries(TESTS).filter(([name]) => !only || name.includes(only)).map(async ([name, run]) => {
    try { await run(); console.log('  done: ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + ': ' + e.stack); }
  }));
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();

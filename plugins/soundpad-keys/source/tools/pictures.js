// Draws the plugin's pictures. The key pictures have the same names as in the old plugin, because keys that were moved
// over ask for those. No text in them, so they are the same on every computer.
const { Resvg } = require('@resvg/resvg-js');
const fs = require('fs'), path = require('path');
const round = (colour, shapes) => `<circle cx="72" cy="72" r="70" fill="${colour}"/><g fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">${shapes}</g>`;
const solid = 'fill="#fff"', green = '#2fae8f', red = '#ef4550', amber = '#e29a2d', violet = '#7a6be0';
const speaker = `<path ${solid} d="M34 60h13l21-17v58L47 84H34z"/>`;
const microphone = `<rect ${solid} x="61" y="36" width="22" height="42" rx="11"/><path d="M48 68a24 24 0 0 0 48 0M72 92v16"/>`;
const KEYS = {
  sound: round(green, speaker + '<path d="M84 60a17 17 0 0 1 0 24M96 48a34 34 0 0 1 0 48"/>'),
  stop: round(red, `<rect ${solid} x="50" y="50" width="44" height="44" rx="3"/>`),
  playpauseAction: round(amber, '<path stroke-width="13" d="M58 50v44M86 50v44"/>'),
  soundrand: round(violet, '<path d="M36 54h14l36 38h18M36 92h14l10-10M76 66l10-12h18M94 43l11 11-11 11M94 81l11 11-11 11"/>'),
  recordptt: round(green, microphone),
  recording: round(red, microphone),
};
// In the list of actions, on a dark background.
const line = (shapes, colour) => `<g fill="none" stroke="${colour}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">${shapes}</g>`;
const mark = '<path d="M28 58h18l28-24v76L46 86H28z"/><path d="M94 56a23 23 0 0 1 0 32M110 40a46 46 0 0 1 0 64"/>';
module.exports = (out) => {
  fs.mkdirSync(out, { recursive: true });
  const save = (name, shapes, size) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144">${shapes}</svg>`;
    for (const [end, width] of [['', size / 2], ['@2x', size]]) fs.writeFileSync(path.join(out, name + end + '.png'), new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render().asPng());
  };
  for (const [name, shapes] of Object.entries(KEYS)) {
    save(name, shapes, 144);
    if (name !== 'recording') save('list-' + name, shapes, 40);
  }
  save('plugin', `<rect width="144" height="144" rx="24" fill="rgb(18,20,25)"/>${line(mark, 'rgb(74,222,160)')}`, 144);
  save('category', line(mark, 'rgb(74,222,160)'), 56);
};

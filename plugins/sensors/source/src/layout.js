"use strict";
// Where a key really is, and which keys belong together.

// The AKP153E counts its main keys from the top right corner downwards. The side screen (column 5) is reported normally.
function realPosition({ column = 0, row = 0 } = {}) {
  if (column >= 5) return { col: column, row };
  const index = row * 5 + column;
  return { col: 4 - Math.floor(index / 3), row: index % 3 };
}

// Splits keys [{device, col, row, joinKey, solo, ...}] into rectangles of neighbours: [{w, h, keys: [{dx, dy, ...}]}].
// Only keys of the same device, joinKey and part (main keys or side screen) join, and never solo ones.
function buildGroups(keys) {
  const free = new Map();
  const place = (k, dx, dy) => `${k.device}|${k.joinKey}|${k.col >= 5}|${k.col + dx},${k.row + dy}`;
  for (const k of keys) if (!k.solo) free.set(place(k, 0, 0), k);

  // The rectangle that starts at this key: as wide as it can be and then as high, or the other way around.
  const rectangle = (k, wide) => {
    const has = (a, b) => free.has(wide ? place(k, a, b) : place(k, b, a));
    let a = 1;
    let b = 1;
    while (has(a, 0)) a++;
    while (Array.from({ length: a }).every((_, i) => has(i, b))) b++;
    return wide ? { w: a, h: b } : { w: b, h: a };
  };

  const groups = [];
  for (const k of [...keys].sort((a, b) => a.row - b.row || a.col - b.col)) {
    if (k.solo) groups.push({ w: 1, h: 1, keys: [{ ...k, dx: 0, dy: 0 }] });
    if (free.get(place(k, 0, 0)) !== k) continue; // in a group already
    const [one, two] = [rectangle(k, true), rectangle(k, false)];
    const { w, h } = two.w * two.h > one.w * one.h ? two : one;
    const group = { w, h, keys: [] };
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++) {
        group.keys.push({ ...free.get(place(k, dx, dy)), dx, dy });
        free.delete(place(k, dx, dy));
      }
    groups.push(group);
  }
  return groups;
}

module.exports = { realPosition, buildGroups };

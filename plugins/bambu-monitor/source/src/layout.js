'use strict';
// Where keys really are, and which neighbouring keys form one group.
const K = 144, PITCH = K + 28; // a key, and a key with the gap to the next one

// The AKP153 reports the main keys in hardware order; the side screen (column 5) is reported normally.
function realPosition({ column = 0, row = 0 } = {}) {
  if (column >= 5) return { col: column, row };
  const index = row * 5 + column;
  return { col: 4 - Math.floor(index / 3), row: index % 3 };
}

/**
 * Splits keys into rectangles, the biggest first: [{ w, h, keys }], the keys in reading order, each with its place in
 * the group: dx, dy. Keys that can join have the same `join` (undefined: stands alone) and are on the same side.
 */
function buildGroups(keys) {
  const groups = [], zones = new Map();
  for (const k of keys) {
    if (k.join === undefined) { groups.push({ w: 1, h: 1, keys: [{ ...k, dx: 0, dy: 0 }] }); continue; }
    const zone = `${k.device}|${k.col >= 5}|${k.join}`;
    if (!zones.has(zone)) zones.set(zone, new Map());
    zones.get(zone).set(`${k.col},${k.row}`, k);
  }
  for (const free of zones.values()) {
    const has = (col, row) => free.has(`${col},${row}`);
    while (free.size) {
      let best = null;
      for (const { col, row } of free.values()) {
        for (let w = 1; has(col + w - 1, row); w++) {
          let h = 1;
          while (Array.from({ length: w }, (_, i) => has(col + i, row + h)).every(Boolean)) h++;
          // the biggest; then the widest; then the first in reading order
          const better = !best || w * h - best.w * best.h || w - best.w || best.row - row || best.col - col;
          if (better === true || better > 0) best = { col, row, w, h };
        }
      }
      const { col, row, w, h } = best, group = { w, h, keys: [] };
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          const at = `${col + dx},${row + dy}`;
          group.keys.push({ ...free.get(at), dx, dy });
          free.delete(at);
        }
      }
      groups.push(group);
    }
  }
  return groups;
}

module.exports = { K, PITCH, realPosition, buildGroups };

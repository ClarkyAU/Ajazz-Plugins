"use strict";
var K = 144;
var GAP = 28;
var PITCH = K + GAP;
function realPosition(coords) {
  const column = Number(coords && coords.column) || 0;
  const row = Number(coords && coords.row) || 0;
  if (column >= 5) return { col: column, row };
  const index = row * 5 + column;
  return { col: 4 - Math.floor(index / 3), row: index % 3 };
}
function reportedPosition(col, row) {
  if (col >= 5) return { column: col, row };
  const index = (4 - col) * 3 + row;
  return { column: index % 5, row: Math.floor(index / 5) };
}
function buildGroups(keys) {
  const groups = [];
  const zones = /* @__PURE__ */ new Map();
  for (const k of keys) {
    if (k.solo) {
      groups.push({ anchor: k.context, w: 1, h: 1, keys: [{ context: k.context, dx: 0, dy: 0 }] });
      continue;
    }
    const zone = `${k.device}|${k.col >= 5 ? "side" : "main"}|${k.joinKey}`;
    if (!zones.has(zone)) zones.set(zone, []);
    zones.get(zone).push(k);
  }
  for (const list of zones.values()) {
    const at = new Map(list.map((k) => [`${k.col},${k.row}`, k]));
    const used = /* @__PURE__ */ new Set();
    const free = (c, r) => {
      const o = at.get(`${c},${r}`);
      return o && !used.has(o.context) ? o : null;
    };
    for (; ; ) {
      let best = null;
      for (const k2 of list) {
        if (used.has(k2.context)) continue;
        let maxW = 0;
        while (free(k2.col + maxW, k2.row)) maxW++;
        for (let w2 = 1; w2 <= maxW; w2++) {
          let h2 = 1;
          for (; ; ) {
            let ok = true;
            for (let i = 0; i < w2; i++) if (!free(k2.col + i, k2.row + h2)) {
              ok = false;
              break;
            }
            if (!ok) break;
            h2++;
          }
          const better = !best || w2 * h2 > best.w * best.h || w2 * h2 === best.w * best.h && (w2 > best.w || w2 === best.w && (k2.row < best.k.row || k2.row === best.k.row && k2.col < best.k.col));
          if (better) best = { k: k2, w: w2, h: h2 };
        }
      }
      if (!best) break;
      const { k, w, h } = best;
      const g = { anchor: k.context, w, h, keys: [] };
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const o = at.get(`${k.col + i},${k.row + j}`);
        used.add(o.context);
        g.keys.push({ context: o.context, dx: i, dy: j });
      }
      groups.push(g);
    }
  }
  return groups;
}
var groupSize = (w, h) => ({ W: w * K + (w - 1) * GAP, H: h * K + (h - 1) * GAP });
module.exports = { K, GAP, PITCH, realPosition, reportedPosition, buildGroups, groupSize };

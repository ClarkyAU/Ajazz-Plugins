"use strict";
var FONT = "Segoe UI, Arial, sans-serif";
var SIZE = { BIG: 50, MID: 30, LABEL: 22, SUB: 20, MIN: 19 };
var C = {
  bg: "rgb(13,14,17)",
  panel: "rgb(24,26,31)",
  track: "rgb(40,43,50)",
  text: "rgb(240,242,245)",
  muted: "rgb(150,157,168)",
  dim: "rgb(90,96,106)",
  accent: "rgb(0,174,66)",
  green: "rgb(0,174,66)",
  amber: "rgb(245,165,36)",
  red: "rgb(240,68,56)",
  blue: "rgb(74,163,240)",
  yellow: "rgb(255,213,74)",
  nozzle: "rgb(251,146,60)",
  nozzle2: "rgb(250,204,21)",
  bed: "rgb(248,113,113)",
  chamber: "rgb(45,212,191)"
};
var r1 = (n) => Math.round(n * 10) / 10;
function esc(s) {
  return String(s == null ? "" : s).replace(/[\u0000-\u001f]/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/#/g, "\uFF03").replace(/%/g, "\uFF05").trim();
}
function textWidth(str, size, bold = true) {
  let w = 0;
  for (const ch of String(str == null ? "" : str)) {
    if (/[ilI.,:;'|!]/.test(ch)) w += 0.28;
    else if (/[fjrt()[\]/]/.test(ch)) w += 0.37;
    else if (/[mwMW@]/.test(ch)) w += 0.88;
    else if (/[A-Z]/.test(ch)) w += 0.65;
    else if (/[0-9]/.test(ch)) w += 0.6;
    else if (ch === " ") w += 0.27;
    else if (ch === "\xB0") w += 0.4;
    else if (ch === "\u2026") w += 0.8;
    else if (ch === "\xB7") w += 0.3;
    else if (ch === "\uFF05" || ch === "\uFF03") w += 1;
    else if (ch.charCodeAt(0) > 11904) w += 1;
    else w += 0.54;
  }
  return w * size * (bold ? 1.06 : 1);
}
function fit(str, size, maxW, bold = true) {
  str = String(str == null ? "" : str).trim();
  if (textWidth(str, size, bold) <= maxW) return str;
  const chars = Array.from(str);
  while (chars.length > 1 && textWidth(chars.join("") + "\u2026", size, bold) > maxW) chars.pop();
  return chars.join("").trimEnd() + "\u2026";
}
function fitSize(str, size, maxW, bold = true, min = SIZE.MIN) {
  let s = size;
  while (s > Math.max(min, SIZE.MIN) && textWidth(str, s, bold) > maxW) s -= 1;
  return s;
}
function wrap(str, size, maxW, lines, bold = true) {
  const words = String(str == null ? "" : str).replace(/_+/g, " ").split(/\s+/).filter(Boolean);
  const out = [];
  let cur = "";
  for (let i = 0; i < words.length; i++) {
    const t = cur ? `${cur} ${words[i]}` : words[i];
    if (textWidth(t, size, bold) <= maxW) {
      cur = t;
      continue;
    }
    if (cur) out.push(cur);
    cur = words[i];
    if (out.length === lines - 1) {
      cur = [cur, ...words.slice(i + 1)].join(" ");
      break;
    }
  }
  if (cur) out.push(cur);
  return out.slice(0, lines).map((l) => fit(l, size, maxW, bold));
}
function text(x, y, str, { size = SIZE.LABEL, fill = C.text, weight = 700, anchor = "middle", opacity } = {}) {
  const s = esc(str);
  if (!s) return "";
  const op = opacity != null ? ` fill-opacity="${opacity}"` : "";
  return `<text x="${r1(x)}" y="${r1(y)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}"${op} text-anchor="${anchor}">${s}</text>`;
}
var PCT_W = 0.66;
function pctGlyph(x, y, size, color) {
  const sw = Math.max(1.8, size * 0.09);
  const rad = size * 0.115;
  return `<g fill="none" stroke="${color}" stroke-width="${r1(sw)}" stroke-linecap="round"><circle cx="${r1(x + size * 0.16)}" cy="${r1(y - size * 0.56)}" r="${r1(rad)}"/><circle cx="${r1(x + size * 0.48)}" cy="${r1(y - size * 0.15)}" r="${r1(rad)}"/><line x1="${r1(x + size * 0.52)}" y1="${r1(y - size * 0.71)}" x2="${r1(x + size * 0.12)}" y2="${r1(y)}"/></g>`;
}
function rich(x, y, segs, { anchor = "middle", size = SIZE.LABEL, fill = C.text, weight = 700 } = {}) {
  const parts = segs.filter((p) => p && p.t !== "" && p.t != null).map((p) => ({ t: String(p.t), size: p.size || size, fill: p.fill || fill, weight: p.weight || weight, gap: p.gap || 0 }));
  const width = (p) => p.t === "%" ? p.size * PCT_W : textWidth(p.t, p.size, p.weight >= 600);
  const total = parts.reduce((a, p) => a + width(p) + p.gap, 0);
  let cx = anchor === "middle" ? x - total / 2 : anchor === "end" ? x - total : x;
  let out = "";
  for (const p of parts) {
    cx += p.gap;
    if (p.t === "%") out += pctGlyph(cx + p.size * 0.04, y, p.size, p.fill);
    else out += text(cx, y, p.t, { size: p.size, fill: p.fill, weight: p.weight, anchor: "start" });
    cx += width(p);
  }
  return out;
}
function richWidth(segs, size = SIZE.LABEL, weight = 700) {
  return segs.filter(Boolean).reduce((a, p) => {
    const s = p.size || size;
    return a + (p.gap || 0) + (p.t === "%" ? s * PCT_W : textWidth(p.t, s, (p.weight || weight) >= 600));
  }, 0);
}
function rect(x, y, w, h, fill, { rx = 0, opacity, stroke, sw, dash } = {}) {
  const op = opacity != null ? ` fill-opacity="${opacity}"` : "";
  const st = stroke ? ` stroke="${stroke}" stroke-width="${sw || 1}"${dash ? ` stroke-dasharray="${dash}"` : ""}` : "";
  return `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(Math.max(0, w))}" height="${r1(Math.max(0, h))}" rx="${rx}" ry="${rx}" fill="${fill}"${op}${st}/>`;
}
function circle(cx, cy, rad, fill, { opacity, stroke, sw, dash } = {}) {
  const op = opacity != null ? ` fill-opacity="${opacity}"` : "";
  const st = stroke ? ` stroke="${stroke}" stroke-width="${sw || 1}"${dash ? ` stroke-dasharray="${dash}"` : ""}` : "";
  return `<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rad)}" fill="${fill}"${op}${st}/>`;
}
function bar(x, y, w, h, frac, color, track = C.track) {
  frac = Math.max(0, Math.min(1, Number(frac) || 0));
  const rx = Math.min(h / 2, 5);
  let out = rect(x, y, w, h, track, { rx });
  if (frac > 5e-3) out += rect(x, y, Math.max(h, w * frac), h, color, { rx });
  return out;
}
var ICONS = {
  printer: '<rect x="3.5" y="3" width="17" height="18" rx="2.5"/><path d="M3.5 8h17M9 8v6h6V8M12 14v2.5"/>',
  progress: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 9 9h-9z"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.5 2"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>',
  layers: '<path d="M12 3L2.5 8 12 13l9.5-5L12 3z"/><path d="M2.5 12.5L12 17.5l9.5-5"/><path d="M2.5 17L12 22l9.5-5"/>',
  file: '<path d="M6 2.5h8l5 5v14H6z"/><path d="M14 2.5v5h5"/>',
  gauge: '<path d="M3.5 17a9 9 0 1 1 17 0"/><path d="M12 13l4.5-5"/><circle cx="12" cy="13" r="1.4"/>',
  warn: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17.2h.01"/>',
  check: '<circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.5l3 3 6-6.5"/>',
  thermo: '<path d="M14 14.8V4.5a2.5 2.5 0 0 0-5 0v10.3a4.5 4.5 0 1 0 5 0z"/><path d="M11.5 10v7"/>',
  nozzle: '<path d="M7 3h10v6l-3 4h-4L7 9z"/><path d="M10 13l1 4h2l1-4M12 17v3.5"/>',
  bed: '<rect x="2.5" y="13" width="19" height="5" rx="1.5"/><path d="M7 4.5c-1 1.5 1 2.5 0 4M12 4.5c-1 1.5 1 2.5 0 4M17 4.5c-1 1.5 1 2.5 0 4"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
  spool: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="3.5"/>',
  drop: '<path d="M12 2.5s7 7.5 7 12a7 7 0 0 1-14 0c0-4.5 7-12 7-12z"/>',
  graph: '<path d="M3 3v18h18"/><path d="M6.5 15l4-5 3.5 3 5-7"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2.5"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6.5 6.5 0 0 0-4 11.6c.7.6 1 1.4 1 2.4h6c0-1 .3-1.8 1-2.4A6.5 6.5 0 0 0 12 3z"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  plug: '<path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v5"/>'
};
function icon(name, x, y, size, color, sw = 2) {
  const body = ICONS[name];
  if (!body) return "";
  const s = Math.round(size / 24 * 1e3) / 1e3;
  return `<g transform="translate(${r1(x)} ${r1(y)}) scale(${s})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
}
function svgDoc(content, { w = 144, h = 144, ox = 0, oy = 0, bg = C.bg } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` + rect(0, 0, w, h, bg) + (ox || oy ? `<g transform="translate(${-ox} ${-oy})">${content}</g>` : content) + "</svg>";
}
function dataUrl(svg) {
  return "data:image/svg+xml;charset=utf8," + svg.replace(/#/g, "").replace(/%/g, "");
}
function mix(a, b, t) {
  const pa = a.match(/\d+/g).map(Number), pb = b.match(/\d+/g).map(Number);
  t = Math.max(0, Math.min(1, t));
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(",")})`;
}
function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `rgb(${n >> 16 & 255},${n >> 8 & 255},${n & 255})`;
}
module.exports = {
  FONT,
  SIZE,
  C,
  ICONS,
  r1,
  esc,
  textWidth,
  fit,
  fitSize,
  wrap,
  text,
  rich,
  richWidth,
  pctGlyph,
  rect,
  circle,
  bar,
  icon,
  svgDoc,
  dataUrl,
  mix,
  hexToRgb
};

'use strict';
// "Go to a page": the pages of the Ajazz software. A page opens as a folder of this plugin, from a copy in pages/.
const fs = require('fs');
const path = require('path');
const { log, dir } = require('./log');

const PROFILES = process.env.BAMBU_DOCK_TEST_PROFILES || path.join(dir, '..', '..', 'profiles');
const PAGE_ID = /^[A-Za-z0-9-]+\.sdProfile$/;

/** The pages for a deck: [{ id, label, folder }] */
function list(device) {
  const found = [];
  for (const name of fs.existsSync(PROFILES) ? fs.readdirSync(PROFILES) : []) {
    let m;
    try {
      m = JSON.parse(fs.readFileSync(path.join(PROFILES, name, 'manifest.json'), 'utf8').replace(/^\ufeff/, ''));
    } catch (_) { continue; } // not a page
    const ids = m.DeviceSerialNumber && m.Pages && Array.isArray(m.Pages.Pages) ? m.Pages.Pages.filter((id) => PAGE_ID.test(id)) : [];
    ids.forEach((id, i) => {
      const inside = path.join(PROFILES, name, 'profiles', id);
      found.push({
        id,
        label: ids.length > 1 ? `${m.Name || 'Page'} – page ${i + 1}` : m.Name || 'Page',
        folder: id !== name && fs.existsSync(inside) ? inside : path.join(PROFILES, id),
        mine: [m.DeviceUUID, m.DeviceSerialNumber].some((d) => d && device.includes(d)),
      });
    });
  }
  const mine = found.filter((p) => p.mine);
  return (mine.length ? mine : found).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** Copies a page to pages/. Returns what went wrong, if anything. */
function copy(id, device) {
  if (!PAGE_ID.test(id)) return 'No page chosen';
  const page = list(device).find((p) => p.id === id);
  if (!page || !fs.existsSync(path.join(page.folder, 'manifest.json'))) return 'Page not found';
  try {
    const to = path.join(dir, 'pages', id);
    fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(page.folder, to, { recursive: true, filter: (file) => !/^profiles([\\/]|$)|\.(bak|before-rename)$/.test(path.relative(page.folder, file)) });
  } catch (e) {
    log(`Go to a page: ${e.message}`);
    return 'Could not open page';
  }
}

module.exports = { list, copy };

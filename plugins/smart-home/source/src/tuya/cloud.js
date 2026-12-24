'use strict';
// Tuya cloud (IoT platform): the device list with each device's local key, and control when a device can't be reached on
// the home network. Requests are signed with Tuya's "new signature" scheme (the same as Tuya's own
// tuya-connector-python); checked in test/cloud.test.js.

const crypto = require('crypto');
const { lookup } = require('../../updater/web');
const { log } = require('../log');

const REGIONS = {
  eu: { name: 'Central Europe', host: 'https://openapi.tuyaeu.com' },
  weu: { name: 'Western Europe', host: 'https://openapi-weaz.tuyaeu.com' },
  us: { name: 'Western America', host: 'https://openapi.tuyaus.com' },
  ueaz: { name: 'Eastern America', host: 'https://openapi-ueaz.tuyaus.com' },
  sg: { name: 'Singapore', host: 'https://openapi-sg.iotbing.com' },
  in: { name: 'India', host: 'https://openapi.tuyain.com' },
  cn: { name: 'China', host: 'https://openapi.tuyacn.com' },
};
// Tried in this order when the data centre is set to "Auto" (Australian accounts are in Central Europe).
const AUTO_ORDER = Object.keys(REGIONS);
// Tests only: a local fake cloud. Real requests always go over https.
const TEST_CLOUD = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.TUYA_CLOUD_BASE) && process.env.TUYA_CLOUD_BASE;

const sha256hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

class CloudError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind; // api | auth | network | expired | permission | region
  }
}

/** Tuya's error codes in plain language. */
function explain({ code, msg = '' }) {
  const is = (...codes) => codes.includes(Number(code));
  if (is(1004, 1005, 2017)) return new CloudError('Access ID or Access Secret is wrong.', 'auth');
  if (is(1010, 1011)) return new CloudError('Sign-in expired, trying again.', 'auth');
  if (is(28841002, 28841101) || /expired/i.test(msg)) return new CloudError('Your free Tuya cloud trial has run out. Extend it at iot.tuya.com (Cloud > My Services > IoT Core).', 'expired');
  if (is(1106, 28841105)) return new CloudError('No permission. Check the Smart Life app is linked to the project (Devices > Link Tuya App Account).', 'permission');
  if (is(1114) || (/invalid/i.test(msg) && /client/i.test(msg))) return new CloudError('Not found in this data centre.', 'region');
  return new CloudError(msg ? `Tuya cloud: ${msg}` : `Tuya cloud error ${code}`, 'api');
}

class TuyaCloud {
  /** region: a data centre, or 'auto'; then lastRegion, where it worked before, is tried first. */
  constructor({ accessId, accessSecret, region, lastRegion }) {
    this.accessId = accessId;
    this.accessSecret = accessSecret;
    this.auto = !(region in REGIONS);
    this.region = this.auto ? lastRegion : region;
    this.token = null;
    this.tokenExpires = 0;
  }

  sign(method, pathWithQuery, body, t, withToken) {
    const msg = this.accessId + (withToken ? this.token : '') + t + [method, sha256hex(body), '', pathWithQuery].join('\n');
    return crypto.createHmac('sha256', this.accessSecret).update(msg, 'utf8').digest('hex').toUpperCase();
  }

  rawRequest(method, path, query, bodyObj, withToken) {
    const full = [path, Object.keys(query || {}).filter((k) => query[k] !== '').sort().map((k) => `${k}=${query[k]}`).join('&')].filter(Boolean).join('?');
    const body = bodyObj ? JSON.stringify(bodyObj) : '';
    const t = String(Date.now());
    const headers = {
      client_id: this.accessId,
      sign: this.sign(method, full, body, t, withToken),
      t,
      sign_method: 'HMAC-SHA256',
      lang: 'en',
    };
    if (withToken) headers.access_token = this.token;
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const url = new URL(full, TEST_CLOUD || REGIONS[this.region].host);
    const lib = TEST_CLOUD ? require('http') : require('https');
    return new Promise((resolve, reject) => {
      const req = lib.request(url, { method, headers, lookup, timeout: 15000 }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { data += d; });
        res.on('end', () => {
          try { resolve(JSON.parse(data)); } catch (_) { reject(new CloudError(`Unexpected reply from Tuya (HTTP ${res.statusCode})`, 'network')); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', (e) => reject(new CloudError(`Can't reach the Tuya cloud (${e.code || e.message})`, 'network')));
      req.end(body);
    });
  }

  async getToken() {
    const res = await this.rawRequest('GET', '/v1.0/token', { grant_type: 1 }, null, false);
    if (!res.success) throw explain(res);
    this.token = res.result.access_token;
    this.tokenExpires = Date.now() + (Number(res.result.expire_time || res.result.expire || 3600) - 120) * 1000;
  }

  /** Sign in, trying each data centre in turn when set to Auto. Resolves to the data centre. */
  async connect() {
    let error;
    for (const region of new Set([this.region, ...(this.auto && !TEST_CLOUD ? AUTO_ORDER : [])])) {
      if (!region && !TEST_CLOUD) continue; // none is known yet
      this.region = region;
      try {
        await this.getToken();
        return region;
      } catch (e) {
        error = e;
        if (e.kind === 'network') break;
        if (this.auto) log(`cloud: ${REGIONS[region] ? REGIONS[region].name : 'test'} said: ${e.message}`);
      }
    }
    throw error;
  }

  async request(method, path, query, body) {
    if (!this.token || Date.now() > this.tokenExpires) await this.connect();
    let res = await this.rawRequest(method, path, query, body, true);
    if (!res.success && (res.code === 1010 || res.code === 1011)) {
      await this.connect();
      res = await this.rawRequest(method, path, query, body, true);
    }
    if (!res.success) throw explain(res);
    return res.result;
  }

  /** All devices of the linked app account(s), with local keys. */
  async listDevices() {
    const all = new Map();
    const uids = new Set();
    let rowKey = '';
    for (let page = 0; page < 20; page++) {
      const r = await this.request('GET', '/v1.0/iot-01/associated-users/devices', { size: 50, last_row_key: rowKey });
      for (const d of (r && r.devices) || []) {
        all.set(d.id, d);
        if (d.uid) uids.add(d.uid);
      }
      if (!r || !r.has_more || !r.last_row_key) break;
      rowKey = r.last_row_key;
    }
    // Some accounts only return local keys from the per-user list.
    if ([...all.values()].some((d) => !d.local_key)) {
      for (const uid of uids) {
        let key = '';
        for (let page = 0; page < 20; page++) {
          let r;
          try {
            r = await this.request('GET', '/v1.3/iot-03/devices', { page_size: 75, source_type: 'tuyaUser', source_id: uid, last_row_key: key });
          } catch (e) {
            log(`cloud: per-user device list failed: ${e.message}`);
            break;
          }
          for (const d of (r && r.list) || []) all.set(d.id, { ...(all.get(d.id) || {}), ...d });
          if (!r || !r.has_more || !r.last_row_key) break;
          key = r.last_row_key;
        }
      }
    }
    for (const d of all.values()) {
      if (d.local_key) continue;
      try {
        const info = await this.request('GET', `/v1.0/devices/${d.id}`);
        if (info && info.local_key) d.local_key = info.local_key;
      } catch (e) {
        log(`cloud: no details for ${d.id}: ${e.message}`);
      }
    }
    return [...all.values()];
  }

  /** Data point list: [{dp_id, code, type, values}] */
  async specifications(id) {
    const r = await this.request('GET', `/v1.1/devices/${id}/specifications`);
    const out = new Map();
    for (const item of [...((r && r.status) || []), ...((r && r.functions) || [])]) {
      if (item.dp_id === undefined || out.has(String(item.dp_id))) continue;
      let values = item.values;
      try { values = JSON.parse(item.values); } catch (_) {}
      out.set(String(item.dp_id), { code: item.code, type: item.type, values });
    }
    return Object.fromEntries(out);
  }

  status(id) {
    return this.request('GET', `/v1.0/iot-03/devices/${id}/status`);
  }

  command(id, commands) {
    return this.request('POST', `/v1.0/iot-03/devices/${id}/commands`, null, { commands });
  }
}

module.exports = { TuyaCloud, REGIONS };

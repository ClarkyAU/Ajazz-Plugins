'use strict';
// Bambu's cloud over HTTPS: signing in and the list of printers.
const { lookup } = require('../updater/web');

const HEADERS = { 'User-Agent': `BambuMonitor-StreamDock/${require('../package.json').version}`, accept: 'application/json', 'Content-Type': 'application/json' };
const TEST_API = /^http:\/\/127\.0\.0\.1:\d+$/.exec(process.env.BAMBU_DOCK_TEST_API); // tests use their own cloud
const REGIONS = {
  global: { api: 'https://api.bambulab.com', web: 'https://bambulab.com', feed: 'mqtts://us.mqtt.bambulab.com:8883' },
  china: { api: 'https://api.bambulab.cn', web: 'https://bambulab.cn', feed: 'mqtts://cn.mqtt.bambulab.com:8883' },
};
const region = (name) => (TEST_API ? { api: TEST_API[0], web: TEST_API[0], feed: process.env.BAMBU_DOCK_TEST_MQTT } : REGIONS[name] || REGIONS.global);

const TIMEOUT_MS = 15000;
const fail = (message, code) => Object.assign(new Error(message), { code });

// Two ways to send a request -> { status, text, cookies }. Node's fetch keeps four helper threads for good, so it's only
// for signing in: Bambu's website doesn't accept the other one.
async function viaFetch(url, options) {
  const res = await fetch(url, options);
  return { status: res.status, text: await res.text(), cookies: res.headers.getSetCookie() };
}
const viaHttps = (url, { body, ...options }) => new Promise((resolve, reject) => {
  require(url.startsWith('https:') ? 'https' : 'http').request(url, { ...options, lookup, agent: false }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (part) => { text += part; }).on('error', reject).on('end', () => resolve({ status: res.statusCode, text }));
  }).on('error', reject).end(body);
});

/** -> { status, json, cookies }. Errors have a code: network, cloudflare or unauthorized. */
async function request(send, method, url, { body, token, headers } = {}) {
  const res = await send(url, {
    method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...HEADERS, ...headers, ...(token && { Authorization: `Bearer ${token}` }) },
  }).catch((e) => { throw fail(`Couldn't reach Bambu cloud (${/Abort|Timeout/.test(e.name) ? 'timed out' : (e.cause || e).code || e.message})`, 'network'); });
  if ((res.status === 403 || res.status === 429) && /cloudflare/i.test(res.text)) throw fail("Blocked by Bambu's Cloudflare protection. Please try again later.", 'cloudflare');
  if (res.status === 401) throw fail('Bambu sign-in expired', 'unauthorized');
  try { res.json = JSON.parse(res.text); } catch (_) {} // an error page
  res.json = res.json || {};
  return res;
}

const tokens = ({ accessToken, refreshToken }) => ({ token: accessToken, refreshToken });

/** -> { token, refreshToken }, or what else is needed: { needs: 'code' } or { needs: 'tfa', tfaKey } */
async function login(where, account, password) {
  const { status, json } = await request(viaFetch, 'POST', `${region(where).api}/v1/user-service/user/login`, { body: { account, password, apiError: '' } });
  if (status >= 400) throw fail(`Sign-in failed: ${json.error || json.message || `HTTP ${status}`}`);
  if (json.accessToken) return tokens(json);
  if (json.loginType === 'tfa') return { needs: 'tfa', tfaKey: json.tfaKey };
  if (json.loginType !== 'verifyCode') throw fail('Unexpected sign-in response from Bambu');
  await requestCode(where, account);
  return { needs: 'code' };
}

async function requestCode(where, account) {
  const { api, web } = region(where), type = 'codeLogin';
  const { status } = await (account.includes('@') ? request(viaFetch, 'POST', `${api}/v1/user-service/user/sendemail/code`, { body: { email: account, type } })
    : request(viaFetch, 'POST', `${web}/api/v1/user-service/user/sendsmscode`, { body: { phone: account, type } }));
  if (status >= 400) throw fail(`Couldn't send verification code (HTTP ${status})`);
}

async function loginWithCode(where, account, code) {
  const { status, json } = await request(viaFetch, 'POST', `${region(where).api}/v1/user-service/user/login`, { body: { account, code } });
  if (status === 400 && json.code === 1) {
    await requestCode(where, account).catch(() => {});
    throw fail('That code expired. A new one has been sent.', 'code');
  }
  if (status === 400 && json.code === 2) throw fail('That code is incorrect.', 'code');
  if (status >= 400 || !json.accessToken) throw fail(`Code sign-in failed (HTTP ${status})`);
  return tokens(json);
}

/** The code of an authenticator app. This goes through Bambu's website, which answers with cookies. */
async function loginWithTfa(where, tfaKey, tfaCode) {
  const { web } = region(where);
  const cookie = ({ cookies }, name) => cookies.map((c) => c.split(';')[0]).filter((c) => c.startsWith(`${name}=`)).map((c) => c.slice(name.length + 1))[0];
  const csrf = cookie(await request(viaFetch, 'GET', `${web}/api/csrf`), 'bbl_csrf_token');
  if (!csrf) throw fail('Couldn\'t start 2FA sign-in (no CSRF token). Use "Paste token" instead.');
  const res = await request(viaFetch, 'POST', `${web}/api/sign-in/tfa`, { body: { tfaKey, tfaCode }, headers: { 'x-bbl-csrf-token': csrf, Cookie: `bbl_csrf_token=${csrf}` } });
  const token = cookie(res, 'token');
  if (res.status >= 400 || !token) throw fail(`2FA sign-in failed (HTTP ${res.status})`);
  return { token, refreshToken: cookie(res, 'refreshToken') };
}

/** New tokens for old ones. */
async function refresh(where, refreshToken) {
  const { status, json } = await request(viaHttps, 'POST', `${region(where).api}/v1/user-service/user/refreshtoken`, { body: { refreshToken } });
  if (status === 400 || status === 403) throw fail('Token refresh failed', 'unauthorized');
  // Anything else (429, 5xx, a garbled reply) is Bambu having a bad moment: keep the sign-in and try again later.
  if (status >= 400 || !json.accessToken) throw fail(`Couldn't reach Bambu cloud (HTTP ${status})`, 'network');
  return { token: json.accessToken, refreshToken: json.refreshToken || refreshToken };
}

/** The name to use for the printer feed. */
async function getUsername(where, token) {
  try {
    const { username } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    if (username) return username;
  } catch (_) {} // not that kind of token
  const { status, json } = await request(viaHttps, 'GET', `${region(where).api}/v1/design-user-service/my/preference`, { token });
  if (status >= 400 || !json.uid) throw fail("Couldn't read your Bambu user id");
  return `u_${json.uid}`;
}

async function getDevices(where, token) {
  const { status, json } = await request(viaHttps, 'GET', `${region(where).api}/v1/iot-service/api/user/bind`, { token });
  if (status >= 400 || !Array.isArray(json.devices)) throw fail(`Couldn't list printers (HTTP ${status})`);
  return json.devices.map((d) => ({ id: d.dev_id, name: d.name || d.dev_product_name || d.dev_id, model: d.dev_product_name || d.dev_model_name || '', online: !!d.online }));
}

module.exports = { region, login, requestCode, loginWithCode, loginWithTfa, refresh, getUsername, getDevices };

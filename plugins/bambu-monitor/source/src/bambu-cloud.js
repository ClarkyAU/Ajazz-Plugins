"use strict";
// PLUGIN_USER_AGENT is filled in by tools/build.js from the version in package.json.
var REGIONS = {
  global: { api: "https://api.bambulab.com", web: "https://bambulab.com", mqtt: "us.mqtt.bambulab.com" },
  china: { api: "https://api.bambulab.cn", web: "https://bambulab.cn", mqtt: "cn.mqtt.bambulab.com" }
};
var BambuCloudError = class extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
};
var testOverride = (url) => !!url && /^(http|mqtt):\/\/127\.0\.0\.1:\d+$/.test(url);
function region(name) {
  if (testOverride(process.env.BAMBU_DOCK_TEST_API)) {
    return { api: process.env.BAMBU_DOCK_TEST_API, web: process.env.BAMBU_DOCK_TEST_API, mqtt: "127.0.0.1" };
  }
  return REGIONS[name] || REGIONS.global;
}
function baseHeaders() {
  return {
    "User-Agent": PLUGIN_USER_AGENT,
    accept: "application/json",
    "Content-Type": "application/json"
  };
}
async function request(method, url, { body, token, headers, timeoutMs = 15e3 } = {}) {
  const h = { ...baseHeaders(), ...headers || {} };
  if (token) h.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: h,
      body: body === void 0 ? void 0 : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (e) {
    throw new BambuCloudError(`Couldn't reach Bambu cloud (${e.cause?.code || e.name})`, "network");
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
  }
  if ((res.status === 403 || res.status === 429) && /cloudflare/i.test(text)) {
    throw new BambuCloudError(`Blocked by Bambu's Cloudflare protection. Please try again later.`, "cloudflare");
  }
  if (res.status === 401) throw new BambuCloudError("Bambu sign-in expired", "unauthorized");
  return { status: res.status, json, text, headers: res.headers };
}
function looksLikeEmail(account) {
  return account.includes("@");
}
async function login(regionName, account, password) {
  const r = region(regionName);
  const res = await request("POST", `${r.api}/v1/user-service/user/login`, {
    body: { account, password, apiError: "" }
  });
  if (res.status >= 400) {
    const msg = res.json?.error || res.json?.message || `HTTP ${res.status}`;
    throw new BambuCloudError(`Sign-in failed: ${msg}`, "login");
  }
  const j = res.json || {};
  if (j.accessToken) {
    return { kind: "token", accessToken: j.accessToken, refreshToken: j.refreshToken };
  }
  if (j.loginType === "verifyCode") {
    await requestCode(regionName, account);
    return { kind: "code" };
  }
  if (j.loginType === "tfa") return { kind: "tfa", tfaKey: j.tfaKey };
  throw new BambuCloudError("Unexpected sign-in response from Bambu", "login");
}
async function requestCode(regionName, account) {
  const r = region(regionName);
  const url = looksLikeEmail(account) ? `${r.api}/v1/user-service/user/sendemail/code` : `${r.web}/api/v1/user-service/user/sendsmscode`;
  const body = looksLikeEmail(account) ? { email: account, type: "codeLogin" } : { phone: account, type: "codeLogin" };
  const res = await request("POST", url, { body });
  if (res.status >= 400) throw new BambuCloudError(`Couldn't send verification code (HTTP ${res.status})`, "code");
}
async function loginWithCode(regionName, account, code) {
  const r = region(regionName);
  const res = await request("POST", `${r.api}/v1/user-service/user/login`, { body: { account, code } });
  if (res.status === 400) {
    const c = res.json?.code;
    if (c === 1) {
      await requestCode(regionName, account).catch(() => {
      });
      throw new BambuCloudError("That code expired. A new one has been sent.", "code_expired");
    }
    if (c === 2) throw new BambuCloudError("That code is incorrect.", "code_incorrect");
  }
  if (res.status >= 400 || !res.json?.accessToken) {
    throw new BambuCloudError(`Code sign-in failed (HTTP ${res.status})`, "login");
  }
  const j = res.json;
  return { accessToken: j.accessToken, refreshToken: j.refreshToken };
}
function cookieFrom(headers, name) {
  const list = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("set-cookie") || ""];
  for (const line of list) {
    const m = line.match(new RegExp(`(?:^|[;,\\s])${name}=([^;]+)`));
    if (m) return m[1];
  }
  return null;
}
async function loginWithTfa(regionName, tfaKey, tfaCode) {
  const r = region(regionName);
  const csrf = await request("GET", `${r.web}/api/csrf`);
  const csrfToken = cookieFrom(csrf.headers, "bbl_csrf_token");
  if (!csrfToken) throw new BambuCloudError(`Couldn't start 2FA sign-in (no CSRF token). Use "Paste token" instead.`, "tfa");
  const res = await request("POST", `${r.web}/api/sign-in/tfa`, {
    body: { tfaKey, tfaCode },
    headers: { "x-bbl-csrf-token": csrfToken, Cookie: `bbl_csrf_token=${csrfToken}` }
  });
  const token = cookieFrom(res.headers, "token");
  if (res.status >= 400 || !token) {
    throw new BambuCloudError(`2FA sign-in failed (HTTP ${res.status})`, "tfa");
  }
  return { accessToken: token, refreshToken: cookieFrom(res.headers, "refreshToken") || void 0 };
}
async function refresh(regionName, refreshToken) {
  const r = region(regionName);
  const res = await request("POST", `${r.api}/v1/user-service/user/refreshtoken`, { body: { refreshToken } });
  if (res.status === 400 || res.status === 403) throw new BambuCloudError("Token refresh failed", "unauthorized");
  // Anything else (429, 5xx, a garbled reply) is Bambu having a bad moment: keep the sign-in and try again later.
  if (res.status >= 400 || !res.json?.accessToken) throw new BambuCloudError(`Couldn't reach Bambu cloud (HTTP ${res.status})`, "network");
  return { accessToken: res.json.accessToken, refreshToken: res.json.refreshToken || refreshToken };
}
async function getMqttUsername(regionName, token) {
  const parts = token.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
      if (payload.username) return payload.username;
    } catch {
    }
  }
  const r = region(regionName);
  const res = await request("GET", `${r.api}/v1/design-user-service/my/preference`, { token });
  const uid = res.json?.uid;
  if (res.status >= 400 || uid === void 0 || uid === null) {
    throw new BambuCloudError("Couldn't read your Bambu user id", "uid");
  }
  return `u_${uid}`;
}
async function getDevices(regionName, token) {
  const r = region(regionName);
  const res = await request("GET", `${r.api}/v1/iot-service/api/user/bind`, { token });
  if (res.status >= 400 || !Array.isArray(res.json?.devices)) {
    throw new BambuCloudError(`Couldn't list printers (HTTP ${res.status})`, "devices");
  }
  return res.json.devices.map((d) => ({
    id: d.dev_id,
    name: d.name || d.dev_product_name || d.dev_id,
    model: d.dev_product_name || d.dev_model_name || "",
    online: !!d.online,
    printStatus: d.print_status || ""
  }));
}
module.exports = {
  region,
  testOverride,
  login,
  requestCode,
  loginWithCode,
  loginWithTfa,
  refresh,
  getMqttUsername,
  getDevices
};

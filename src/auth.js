"use strict";
// Bot_of_Danilabs - dashboard lock: password hash, signed session cookie, rate limit.
// No dependencies. Password is stored as a scrypt hash in data/auth.json.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cfg = require("./config");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const FILE = path.join(DATA_DIR, "auth.json");
const COOKIE = "dl_session";
const SESSION_MS = 7 * 24 * 3600 * 1000;

const rt = require("./runtime");
let canPersist = true;
let store = { hash: "", salt: "", secret: crypto.randomBytes(32).toString("hex") };
try {
  const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
  if (j && typeof j === "object") store = { ...store, ...j };
} catch (_) {}

// Where the password hash lives:
//  - "kv":   an Upstash Redis / Vercel KV database (REST). Needed on serverless hosts such as Vercel, which have no
//            writable disk. Connecting it in Vercel (Storage > Upstash Redis > Connect Project) adds the variables itself.
//  - "file": data/auth.json on a normal always-on host (VPS, Railway volume, Render disk, your PC).
//  - "none": nowhere to save - then only the DASHBOARD_PASSWORD environment variable can lock the dashboard.
const KV_URL = () => String(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
const KV_TOKEN = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const useKv = () => !!(KV_URL() && KV_TOKEN());
const KV_KEY = "danilabs:auth";
let kvOk, loadedAt = 0;
async function kv(cmd) {
  const r = await fetch(KV_URL(), { method: "POST", headers: { Authorization: "Bearer " + KV_TOKEN(), "Content-Type": "application/json" }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(5000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || "storage error " + r.status);
  return j.result;
}
// serverless instances share nothing, so re-read the saved password every couple of seconds
const fresh = () => !useKv() || Date.now() - loadedAt < 2000;
async function refresh(force) {
  if (!useKv()) return;
  if (force) loadedAt = 0;
  try {
    const v = await kv(["GET", KV_KEY]);
    if (v) store = { ...store, ...JSON.parse(v) };
    kvOk = true;
  } catch (e) { kvOk = false; console.warn("[Auth] Storage read failed:", e.message); }
  loadedAt = Date.now();
}
async function persist() {
  if (useKv()) {
    try { await kv(["SET", KV_KEY, JSON.stringify(store)]); kvOk = true; loadedAt = Date.now(); return true; }
    catch (e) { kvOk = false; console.warn("[Auth] Storage write failed:", e.message); return false; }
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE + ".tmp", JSON.stringify(store), { mode: 0o600 });
    fs.renameSync(FILE + ".tmp", FILE);
    return true;
  } catch (e) {
    canPersist = false;
    console.warn("[Auth] Could not save auth.json:", e.message);
    return false;
  }
}
if (!rt.serverless && !useKv() && !fs.existsSync(FILE)) persist();
const storage = () => (useKv() ? "kv" : !rt.serverless && canPersist ? "file" : "none");

// One-time code, printed in the server log, needed to create the first password remotely.
const setupCode = crypto.randomBytes(4).toString("hex").toUpperCase();

const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString("hex");
const eq = (a, b) => {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};

const envPw = () => String(process.env.DASHBOARD_PASSWORD || cfg.dashboardPassword() || "").trim();
const isSet = () => !!(store.hash || envPw());
const isLocal = (req) => {
  const a = req.socket.remoteAddress || "";
  const fwd = req.headers["x-forwarded-for"] || req.headers["x-real-ip"];
  return !fwd && (a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1");
};
const isHttps = (req) => req.socket.encrypted || req.headers["x-forwarded-proto"] === "https";
const clientIp = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();

function checkPassword(pw) {
  pw = String(pw || "");
  if (store.hash && eq(hashPw(pw, store.salt), store.hash)) return true;
  // DASHBOARD_PASSWORD (if the host has it) always works too - an emergency way back in if everything else is lost
  const e = envPw();
  return !!e && eq(crypto.createHash("sha256").update(pw).digest("hex"), crypto.createHash("sha256").update(e).digest("hex"));
}
// Recovery key: shown once when a password is created / changed. Lets you reset a forgotten password.
const mkKey = () => crypto.randomBytes(8).toString("hex").toUpperCase().match(/.{4}/g).join("-");
const normKey = (k) => String(k || "").replace(/[\s-]/g, "").toUpperCase();
function checkRecovery(k) {
  return !!(store.rhash && normKey(k).length === 16 && eq(hashPw(normKey(k), store.rsalt), store.rhash));
}

// A password can only be created in the UI if it can be saved. On read-only hosts use DASHBOARD_PASSWORD.
const canSetPassword = () => (useKv() ? kvOk !== false : !rt.serverless && canPersist);
// returns { saved, key } - key is the new recovery key (show it once)
async function setPassword(pw) {
  const before = { ...store };
  store.salt = crypto.randomBytes(16).toString("hex");
  store.hash = hashPw(pw, store.salt);
  store.secret = crypto.randomBytes(32).toString("hex"); // logs everyone else out
  const key = mkKey();
  store.rsalt = crypto.randomBytes(16).toString("hex");
  store.rhash = hashPw(normKey(key), store.rsalt);
  const saved = await persist();
  if (!saved) store = before;
  return { saved, key: saved ? key : "" };
}
async function newRecoveryKey() {
  const before = { ...store }, key = mkKey();
  store.rsalt = crypto.randomBytes(16).toString("hex");
  store.rhash = hashPw(normKey(key), store.rsalt);
  const saved = await persist();
  if (!saved) store = before;
  return { saved, key: saved ? key : "" };
}
async function logoutEverywhere() {
  store.secret = crypto.randomBytes(32).toString("hex");
  return persist();
}

// ---- sessions ----
// Sessions must stay valid across serverless instances / restarts. Without SESSION_SECRET and without a saved password,
// every instance would invent its own random key, so you would be logged out right after logging in. In that case the key
// is derived from the DASHBOARD_PASSWORD itself (same on every instance; changes when the password changes).
const secretKey = () => {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (!store.hash && envPw()) return crypto.createHash("sha256").update("danilabs-session|" + envPw()).digest("hex");
  return store.secret;
};
const sign = (p) => crypto.createHmac("sha256", secretKey()).update(p).digest("base64url");
function makeToken() {
  const p = Buffer.from(JSON.stringify({ e: Date.now() + SESSION_MS, n: crypto.randomBytes(6).toString("hex") })).toString("base64url");
  return p + "." + sign(p);
}
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
function valid(req) {
  if (!isSet()) return false;
  const t = cookies(req)[COOKIE];
  if (!t) return false;
  const [p, s] = t.split(".");
  if (!p || !s || !eq(sign(p), s)) return false;
  try {
    return JSON.parse(Buffer.from(p, "base64url").toString()).e > Date.now();
  } catch (_) {
    return false;
  }
}
const cookieHeader = (req, token, maxAge) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;

// ---- brute-force limiter (per IP) ----
const fails = new Map();
function limited(req) {
  const f = fails.get(clientIp(req));
  return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0;
}
function fail(req) {
  const ip = clientIp(req);
  const f = fails.get(ip) || { n: 0, until: 0 };
  f.n++;
  if (f.n >= 5) {
    f.until = Date.now() + Math.min(15 * 60, 15 * 2 ** (f.n - 5)) * 1000;
  }
  fails.set(ip, f);
}
const ok = (req) => fails.delete(clientIp(req));
setInterval(() => {
  for (const [k, v] of fails) if (v.until < Date.now() - 3600e3) fails.delete(k);
}, 600e3).unref();

const hasRecovery = () => !!store.rhash;
module.exports = {
  hasRecovery,
  COOKIE, setupCode, isSet, isLocal, valid, checkPassword, checkRecovery, setPassword, newRecoveryKey, logoutEverywhere, fresh, refresh, storage,
  makeToken, cookieHeader, limited, fail, ok, canSetPassword, usesEnv: () => !store.hash && !!envPw(),
};

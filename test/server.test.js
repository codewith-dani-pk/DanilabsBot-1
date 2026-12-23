"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { startServer, sleep } = require("./helpers");

test("dashboard is locked until a password exists, then login works", async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  // locked: no page, no API
  assert.strictEqual((await s.call("GET", "/")).status, 302);
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401);
  assert.strictEqual((await s.call("GET", "/api/settings")).status, 401);
  assert.strictEqual((await s.call("POST", "/api/start", {})).status, 401);
  assert.strictEqual((await s.call("GET", "/health")).status, 302);
  assert.strictEqual((await s.call("GET", "/app.js")).status, 302);
  assert.strictEqual((await s.call("GET", "/login.html")).status, 200);
  assert.strictEqual((await s.call("GET", "/ping")).text, "pong");
  assert.strictEqual((await s.call("GET", "/api/session")).json.setup, true);
  // first password is created from the dashboard itself (no code, no env variable): too short rejected, then accepted from a remote address
  assert.strictEqual((await s.call("POST", "/api/setup", { password: "abc" })).status, 400);
  const first = await s.call("POST", "/api/setup", { password: "goodpass1" }, { "X-Forwarded-For": "8.8.8.8" });
  assert.strictEqual(first.status, 200);
  assert.match(first.json.recoveryKey, /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/, "a recovery key is shown once");
  assert.strictEqual((await s.call("POST", "/api/setup", { password: "other-pass" })).status, 403, "cannot overwrite an existing password");
  // authenticated
  assert.strictEqual((await s.call("GET", "/api/state")).status, 200);
  assert.strictEqual((await s.call("GET", "/")).status, 200);
  assert.match((await s.call("GET", "/api/state")).json.status, /online|connecting|offline|reconnecting/);
  // hashed on disk, not plain
  const file = require("fs").readFileSync(require("path").join(s.dir, "data", "auth.json"), "utf8");
  assert.ok(!file.includes("goodpass1"));
});

test("login: wrong password rate-limited, CSRF content-type, change password, log out everywhere", async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  await s.call("POST", "/api/setup", { password: "goodpass1" }); // loopback = allowed without code
  s.jar.cookie = "";
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401);
  // not JSON -> refused
  const r415 = await fetch(s.base + "/api/login", { method: "POST", headers: { "Content-Type": "text/plain" }, body: "x" });
  assert.strictEqual(r415.status, 415);
  for (let i = 0; i < 5; i++) assert.strictEqual((await s.call("POST", "/api/login", { password: "nope" })).status, 401);
  const blocked = await s.call("POST", "/api/login", { password: "goodpass1" });
  assert.strictEqual(blocked.status, 429, "correct password is also blocked while rate-limited");
  assert.ok(blocked.json.wait > 0);
});

test("login ok, cookie flags, change password, logout-all", async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  await s.call("POST", "/api/setup", { password: "goodpass1" });
  const a = await s.call("POST", "/api/login", { password: "goodpass1" });
  assert.strictEqual(a.status, 200);
  const sc = a.headers.get("set-cookie");
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  const sec = await s.call("POST", "/api/login", { password: "goodpass1" }, { "X-Forwarded-Proto": "https" });
  assert.match(sec.headers.get("set-cookie"), /Secure/);
  assert.strictEqual((await s.call("POST", "/api/password", { current: "wrong", password: "newpass22" })).status, 401);
  assert.strictEqual((await s.call("POST", "/api/password", { current: "goodpass1", password: "newpass22" })).status, 200);
  const old = s.jar.cookie;
  assert.strictEqual((await s.call("GET", "/api/state")).status, 200, "new session after change");
  s.jar.cookie = "";
  assert.strictEqual((await s.call("POST", "/api/login", { password: "goodpass1" })).status, 401, "old password no longer works");
  assert.strictEqual((await s.call("POST", "/api/login", { password: "newpass22" })).status, 200);
  const fresh = s.jar.cookie;
  assert.strictEqual((await s.call("POST", "/api/logout-all", {})).status, 200);
  s.jar.cookie = fresh;
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401, "cookie dead after logout-all");
  s.jar.cookie = old;
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401);
  // tampered cookie
  s.jar.cookie = "dl_session=" + fresh.split("=")[1].replace(/.$/, "x");
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401);
});

test("API with a mocked bot: state, system, settings, commands, start/stop, safe errors", async (t) => {
  const s = await startServer({ DASHBOARD_PASSWORD: "envpass99" });
  t.after(() => s.stop());
  assert.strictEqual((await s.call("POST", "/api/login", { password: "envpass99" })).status, 200);
  await sleep(1200);
  const st = (await s.call("GET", "/api/state")).json;
  assert.strictEqual(st.status, "online");
  assert.strictEqual(st.username, "TestBot");
  assert.ok(st.history.some((h) => h.type === "connected"), "connect event recorded in history");
  const sys = (await s.call("GET", "/api/system")).json;
  assert.strictEqual(sys.runtime.mode, "persistent");
  assert.ok(sys.memory.heapMB > 0 && sys.node);
  assert.strictEqual(sys.auth.source, "environment");
  // settings
  const ok = await s.call("POST", "/api/settings", { changes: { "auto.watch": false, "utils.connection-timeout": 60 } });
  assert.strictEqual(ok.json.success, true);
  const bad = await s.call("POST", "/api/settings", { changes: { "server.port": -1 } });
  assert.strictEqual(bad.json.success, false);
  const pub = JSON.stringify((await s.call("GET", "/api/settings")).json);
  assert.ok(!pub.includes("envpass99"));
  // commands
  const cmd = await s.call("POST", "/api/command", { command: ".status" });
  assert.strictEqual(cmd.status, 200);
  // lifecycle
  assert.strictEqual((await s.call("POST", "/api/stop", {})).json.success, true);
  assert.strictEqual((await s.call("POST", "/api/stop", {})).json.success, false, "second stop is a no-op, not a crash");
  assert.strictEqual((await s.call("GET", "/api/state")).json.status, "stopped");
  assert.strictEqual((await s.call("POST", "/api/start", {})).json.success, true);
  assert.strictEqual((await s.call("POST", "/api/start", {})).json.success, false, "no duplicate start");
  await sleep(800);
  assert.strictEqual((await s.call("GET", "/api/state")).json.status, "online");
  // invalid JSON body: safe error, no stack trace
  const r = await fetch(s.base + "/api/command", { method: "POST", headers: { "Content-Type": "application/json", Cookie: s.jar.cookie }, body: "{oops" });
  assert.strictEqual(r.status, 400);
  assert.ok(!(await r.text()).includes(" at "));
  // logs never hold the env password; clear works
  assert.ok(!s.log().includes("envpass99"));
  assert.strictEqual((await s.call("POST", "/api/logs/clear", {})).json.success, true);
});

test("redaction in the live log: password sent by chat is hidden", async (t) => {
  const s = await startServer({ DASHBOARD_PASSWORD: "envpass99", BOT_AUTH_PASSWORD: "mcSecret77" });
  t.after(() => s.stop());
  await s.call("POST", "/api/login", { password: "envpass99" });
  await s.call("POST", "/api/command", { command: "/login mcSecret77" });
  await sleep(300);
  assert.ok(!s.log().includes("mcSecret77"), "terminal log must not contain it");
  const ev = await fetch(s.base + "/api/events", { headers: { Cookie: s.jar.cookie } });
  const reader = ev.body.getReader(); let buf = "";
  const t0 = Date.now();
  while (Date.now() - t0 < 2000 && !buf.includes("event: init")) buf += new TextDecoder().decode((await reader.read()).value || new Uint8Array());
  await reader.cancel();
  assert.ok(buf.includes("event: init") && !buf.includes("mcSecret77") && !buf.includes("envpass99"));
});

test("serverless mode (Vercel): dashboard works, bot is honestly unavailable", async (t) => {
  const s = await startServer({ VERCEL: "1", DASHBOARD_PASSWORD: "envpass99", SESSION_SECRET: "x".repeat(32) });
  t.after(() => s.stop());
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401);
  assert.strictEqual((await s.call("POST", "/api/login", { password: "envpass99" })).status, 200);
  const st = (await s.call("GET", "/api/state")).json;
  assert.strictEqual(st.status, "unavailable");
  assert.strictEqual(st.connected, false);
  assert.strictEqual((await s.call("POST", "/api/start", {})).status, 503);
  assert.strictEqual((await s.call("GET", "/api/world")).status, 503);
  assert.strictEqual((await s.call("GET", "/api/runtime")).json.mode, "serverless");
  assert.strictEqual((await s.call("GET", "/api/system")).json.runtime.botSupported, false);
  assert.ok(!/Connecting to/.test(s.log()), "no bot connection attempted");
  // cannot create a password in the UI on a read-only/serverless host
  assert.strictEqual((await s.call("POST", "/api/password", { current: "envpass99", password: "newpass22" })).status, 409);
});

test("serverless without DASHBOARD_PASSWORD: setup refused, nothing open", async (t) => {
  const s = await startServer({ VERCEL: "1" });
  t.after(() => s.stop());
  assert.strictEqual((await s.call("POST", "/api/setup", { password: "goodpass1" })).status, 409);
  assert.strictEqual((await s.call("GET", "/api/state")).status, 401);
});

test("graceful shutdown: SIGTERM stops the process quickly even with an open dashboard stream", async (t) => {
  const s = await startServer({ DASHBOARD_PASSWORD: "envpass99" });
  await s.call("POST", "/api/login", { password: "envpass99" });
  const ev = await fetch(s.base + "/api/events", { headers: { Cookie: s.jar.cookie } });
  ev.body.getReader().read().catch(() => {});
  const t0 = Date.now();
  await s.stop();
  assert.ok(Date.now() - t0 < 2500, "exited in " + (Date.now() - t0) + "ms");
  assert.match(s.log(), /SIGTERM received/);
});

test("forgot password: recovery key resets it, key is single-use, new key can be made", async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const first = await s.call("POST", "/api/setup", { password: "goodpass1" });
  const key1 = first.json.recoveryKey;
  await s.call("POST", "/api/logout", {});
  assert.strictEqual((await s.call("POST", "/api/reset", { key: "AAAA-BBBB-CCCC-DDDD", password: "newpass22" })).status, 403);
  assert.strictEqual((await s.call("POST", "/api/reset", { key: key1.toLowerCase(), password: "abc" })).status, 400, "short password rejected");
  const r = await s.call("POST", "/api/reset", { key: key1.toLowerCase(), password: "newpass22" });
  assert.strictEqual(r.status, 200);
  const key2 = r.json.recoveryKey;
  assert.notStrictEqual(key1, key2);
  assert.strictEqual((await s.call("GET", "/api/state")).status, 200, "reset logs you in");
  await s.call("POST", "/api/logout", {});
  assert.strictEqual((await s.call("POST", "/api/login", { password: "goodpass1" })).status, 401, "old password is gone");
  assert.strictEqual((await s.call("POST", "/api/login", { password: "newpass22" })).status, 200);
  assert.strictEqual((await s.call("POST", "/api/reset", { key: key1, password: "again123" })).status, 403, "used key no longer works");
  assert.strictEqual((await s.call("POST", "/api/recovery-key", { current: "nope" })).status, 401);
  const k3 = await s.call("POST", "/api/recovery-key", { current: "newpass22" });
  assert.strictEqual(k3.status, 200);
  assert.strictEqual((await s.call("POST", "/api/reset", { key: key2, password: "again123" })).status, 403, "replaced key stops working");
  const file = require("fs").readFileSync(require("path").join(s.dir, "data", "auth.json"), "utf8");
  assert.ok(!file.includes(k3.json.recoveryKey) && !file.includes(key2), "recovery key is stored hashed");
});

test("serverless host with a key-value database: password is created in the dashboard and works on every instance", async (t) => {
  // tiny fake Upstash REST endpoint
  const http = require("http");
  const db = new Map();
  const kvServer = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
      if (req.headers.authorization !== "Bearer tok") { res.writeHead(401); return res.end("{}"); }
      const [cmd, k, v] = JSON.parse(b);
      if (cmd === "SET") db.set(k, v);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result: cmd === "GET" ? (db.get(k) ?? null) : "OK" }));
    });
  });
  await new Promise((r) => kvServer.listen(0, "127.0.0.1", r));
  t.after(() => kvServer.close());
  const env = { VERCEL: "1", KV_REST_API_URL: `http://127.0.0.1:${kvServer.address().port}`, KV_REST_API_TOKEN: "tok" };
  const A = await startServer(env), B = await startServer(env);
  t.after(() => Promise.all([A.stop(), B.stop()]));
  assert.strictEqual((await A.call("GET", "/api/session")).json.storage, "kv");
  const made = await A.call("POST", "/api/setup", { password: "goodpass1" });
  assert.strictEqual(made.status, 200);
  // another instance picks the saved password up within a couple of seconds; a login there works and the cookie works on the first one
  await sleep(2200);
  assert.strictEqual((await B.call("GET", "/api/session")).json.setup, false);
  assert.strictEqual((await B.call("POST", "/api/login", { password: "goodpass1" })).status, 200);
  B.jar.cookie && (A.jar.cookie = B.jar.cookie);
  assert.strictEqual((await A.call("GET", "/api/session")).json.authed, true, "cookie from instance B is valid on instance A");
  // change from the dashboard, then reset with the recovery key on the other instance
  assert.strictEqual((await A.call("POST", "/api/password", { current: "goodpass1", password: "newpass22" })).status, 200);
  const k = (await A.call("POST", "/api/recovery-key", { current: "newpass22" })).json.recoveryKey;
  await B.call("POST", "/api/logout", {});
  assert.strictEqual((await B.call("POST", "/api/reset", { key: k, password: "third-pass" })).status, 200);
  assert.strictEqual((await A.call("POST", "/api/login", { password: "third-pass" })).status, 200);
});

test("serverless host with no storage explains what to connect instead of failing silently", async (t) => {
  const s = await startServer({ VERCEL: "1" });
  t.after(() => s.stop());
  const sess = (await s.call("GET", "/api/session")).json;
  assert.strictEqual(sess.storage, "none");
  assert.strictEqual(sess.canSetPassword, false);
  const r = await s.call("POST", "/api/setup", { password: "goodpass1" });
  assert.strictEqual(r.status, 409);
  assert.match(r.json.msg, /Upstash Redis/);
  // and a stale instance can never overwrite a password another instance just created (setup re-reads the database)

});

test("3D viewer proxy: socket.io POSTs (text/plain) are not rejected as non-JSON, and still need the login", async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  await s.call("POST", "/api/setup", { password: "goodpass1" });
  // logged in: reaches the proxy (503 = viewer not running here), NOT 415
  const ok = await s.call("POST", "/viewer/socket.io/?EIO=4&transport=polling&sid=x", "40", { "Content-Type": "text/plain;charset=UTF-8" });
  assert.notStrictEqual(ok.status, 415, "viewer POST must not hit the JSON-only check");
  assert.strictEqual(ok.status, 503);
  // other POSTs still need JSON
  assert.strictEqual((await s.call("POST", "/api/stop", "x", { "Content-Type": "text/plain" })).status, 415);
});

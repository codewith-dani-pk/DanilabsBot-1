"use strict";
// Bot_of_Danilabs - dashboard web server (plain Node http, no framework).
// REST for actions, Server-Sent Events for live logs / chat / state.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const cfg = require("./config");
const bm = require("./botManager");
const viewer3d = require("./viewer3d");
const commands = require("./commands");
const { addLog, getLogs, getChat, bus } = require("./logger");

const PUBLIC = path.join(__dirname, "..", "public");
const PKG = require("../package.json");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
};

const auth = require("./auth");
const rt = require("./runtime");
const os = require("os");
const { redact, clearLogs } = require("./logger");
const PUBLIC_FILES = new Set(["/login.html", "/logo.svg", "/manifest.webmanifest", "/sw.js"]);
const isPublicPath = (p) => PUBLIC_FILES.has(p) || p.startsWith("/icons/");

// Cookie session, or HTTP Basic (so old uptime monitors using the password still work).
function authorized(req) {
  if (auth.valid(req)) return true;
  const h = req.headers.authorization || "";
  if (auth.isSet() && h.startsWith("Basic ") && !auth.limited(req)) {
    const given = Buffer.from(h.slice(6), "base64").toString("utf8");
    if (auth.checkPassword(given.slice(given.indexOf(":") + 1))) return true;
    auth.fail(req);
  }
  return false;
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 64 * 1024) {
        reject(new Error("Body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (_) {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === "/" ? "/index.html" : pathname;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return sendJSON(res, 403, { success: false, msg: "Forbidden" });
  fs.readFile(file, (err, data) => {
    if (err) return sendJSON(res, 404, { success: false, msg: "Not found" });
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=60",
    });
    res.end(data);
  });
}

// ------------------------------------------------------------------ SSE ---
const clients = new Set();
function broadcast(event, data) {
  if (!clients.size) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
bus.on("log", (e) => broadcast("log", e));
bus.on("chat", (e) => broadcast("chat", e));
bus.on("cleared", () => broadcast("cleared", {}));
if (!rt.serverless) setInterval(() => clients.size && broadcast("state", stateNow()), 1000).unref();

function openStream(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 2000\n\n");
  res.write(
    `event: init\ndata: ${JSON.stringify({
      state: stateNow(),
      logs: getLogs(),
      chat: getChat(),
      settings: cfg.publicView(),
      commands: commands.COMMANDS,
      version: PKG.version,
      runtime: { mode: rt.mode, platform: rt.platform, botSupported: rt.botSupported, note: rt.note },
    })}\n\n`,
  );
  clients.add(res);
  req.on("close", () => clients.delete(res));
}

// --------------------------------------------------------------- routes ---
const NO_BOT = { success: false, serverless: true, msg: "This host is serverless - the bot needs an always-on process (VPS). The dashboard still works." };
const stateNow = () => (rt.serverless
  ? { status: "unavailable", running: false, connected: false, serverless: true, note: rt.note, uptime: 0, reconnectAttempts: 0, nextReconnectIn: 0, server: { host: cfg.serverHost(), port: cfg.serverPort(), version: config_version() }, username: cfg.botUsername(), controls: {}, vitals: null, position: null, players: [], inventory: [], slots: [], hotbar: [], history: [], errors: [], errorCount: 0, memoryMB: 0, heldSlot: 0 }
  : bm.getState());
function config_version() { return cfg.config.server.version || "auto"; }

function systemInfo() {
  const m = process.memoryUsage();
  const total = os.totalmem(), free = os.freemem();
  const s = stateNow();
  return {
    runtime: { mode: rt.mode, platform: rt.platform, botSupported: rt.botSupported, note: rt.note },
    node: process.version, os: `${os.type()} ${os.release()}`, arch: os.arch(), cpus: os.cpus().length,
    load: os.loadavg().map((x) => Math.round(x * 100) / 100),
    processUptime: Math.floor(process.uptime()), systemUptime: Math.floor(os.uptime()),
    memory: { heapMB: Math.round(m.heapUsed / 1048576), rssMB: Math.round(m.rss / 1048576), totalMB: Math.round(total / 1048576), freeMB: Math.round(free / 1048576) },
    sseClients: clients.size,
    bot: { status: s.status, errors: s.errorCount, reconnectAttempts: s.reconnectAttempts },
    settingsWritable: (() => { try { fs.accessSync(path.dirname(cfg.FILE), fs.constants.W_OK); return true; } catch (_) { return false; } })(),
    auth: { configured: auth.isSet(), source: auth.usesEnv() ? "environment" : "dashboard" },
    version: PKG.version,
  };
}

const BOT_KEYS = new Set(["POST /api/start", "POST /api/stop", "POST /api/restart", "POST /api/command", "GET /api/world", "POST /api/control",
  "POST /api/play/heartbeat", "POST /api/play/move", "POST /api/play/interact", "POST /api/play/cursor", "POST /api/play/window", "POST /api/play/waypoint", "POST /api/play/camera", "POST /api/farm", "POST /api/play/attack", "POST /api/play/inventory", "POST /start", "POST /stop", "POST /command"]);
const routes = {
  "GET /api/state": () => [200, stateNow()],
  "GET /api/system": () => [200, systemInfo()],
  "GET /api/runtime": () => [200, { mode: rt.mode, platform: rt.platform, botSupported: rt.botSupported, note: rt.note }],
  "POST /api/logs/clear": () => { clearLogs(); addLog("[Control] Logs cleared from the dashboard"); return [200, { success: true }]; },
  "GET /api/settings": () => [200, cfg.publicView()],
  "GET /api/commands": () => [200, commands.COMMANDS],

  "POST /api/start": () => [200, bm.start()],
  "POST /api/stop": () => [200, bm.stop()],
  "POST /api/restart": () => [200, bm.restart()],

  "POST /api/command": (b) => [200, commands.run(b.command)],

  // ---- Manual Play ----
  "GET /api/world": (q) => [200, bm.getWorld(q.r, q.mode, q.light === "1")],
  "POST /api/play/heartbeat": () => [200, bm.heartbeat()],
  "POST /api/play/move": (b) => [200, bm.moveDir(b.dx, b.dz, b.sprint, !!b.rel)],
  "POST /api/play/window": (b) => bm.windowOp(b).then((r) => [200, r]),
  "POST /api/play/waypoint": (b) => [200, bm.waypointOp(b)],
  "POST /api/farm": (b) => [200, bm.farmOp(b)],
  "POST /api/play/camera": (b) => [200, require("./viewer3d").setCamera(["first", "third"].includes(b.mode) ? b.mode : "toggle")],
  "POST /api/play/cursor": (b) => bm.cursorAction(b.kind).then((r) => [200, r]),
  "POST /api/play/interact": (b) => bm.interact(b.kind, Number(b.x), Number(b.y), Number(b.z)).then((r) => [200, r]),
  "POST /api/play/attack": (b) => [200, bm.attackEntity(b.id)],
  "POST /api/play/inventory": (b) => bm.inventoryOp(b).then((r) => [200, r]),

  "POST /api/control": (b) => {
    if (b.action === "stop") return [200, bm.stopAll()];
    if (b.action === "resume") return [200, bm.resumeAuto()];
    if (b.action === "jump") return [200, bm.jump()];
    if (b.action === "look") return [200, bm.look(b)];
    if (b.action === "goto") return [200, bm.goto(Number(b.x), Number(b.y), Number(b.z))];
    if (b.action === "hotbar") return [200, bm.selectHotbar(b.slot)];
    if (b.action === "eat") return [200, bm.eatNow()];
    return [200, bm.control(b.control, b.state, !!b.latch)];
  },

  "POST /api/settings": (b) => {
    const result = cfg.patch(b.changes || {});
    if (result.liveChanged) bm.applyModules();
    if (b.restart && result.needsRestart) bm.restart();
    addLog(`[Control] Settings updated: ${result.applied.join(", ") || "no change"}`);
    return [200, { success: Object.keys(result.rejected).length === 0, ...result, settings: cfg.publicView() }];
  },
};

// Old endpoints from the original bot, kept so existing monitors keep working.
const legacy = {
  "POST /start": routes["POST /api/start"],
  "POST /stop": routes["POST /api/stop"],
  "POST /command": (b) => routes["POST /api/command"]({ command: b.command }),
};

function health() {
  const s = stateNow();
  return {
    status: rt.serverless ? "unavailable" : s.connected ? "connected" : "disconnected",
    uptime: s.uptime,
    coords: s.position,
    lastActivity: s.lastActivity,
    reconnectAttempts: s.reconnectAttempts,
    memoryUsage: s.memoryMB,
  };
}

const NO_STORAGE_MSG = "This host has nowhere to save the password. On Vercel: open Storage, create an Upstash Redis database, Connect it to this project and Redeploy. On a VPS / Railway / Render it saves to the data folder (use a persistent disk).";
async function authRoute(req, res, key, body) {
  const sess = (extra) => ({ success: true, setup: !auth.isSet(), authed: auth.valid(req), local: auth.isLocal(req), needsCode: false, storage: auth.storage(), hasRecovery: auth.hasRecovery(), env: auth.usesEnv(), canSetPassword: auth.canSetPassword(), serverless: rt.serverless, ...extra });
  if (req.method === "POST" && key !== "POST /api/logout") await auth.refresh(true); // password changes made on another instance count at once
  const wait = auth.limited(req);
  if (key === "GET /api/session") return sendJSON(res, 200, sess());
  if (key === "POST /api/setup") {
    if (auth.isSet()) return sendJSON(res, 403, { success: false, msg: "Password already set" });
    if (!auth.canSetPassword()) return sendJSON(res, 409, { success: false, msg: NO_STORAGE_MSG });
    const pw = String(body.password || "");
    if (pw.length < 6 || pw.length > 64) return sendJSON(res, 400, { success: false, msg: "Password must be 6-64 characters" });
    const r = await auth.setPassword(pw);
    if (!r.saved) return sendJSON(res, 500, { success: false, msg: NO_STORAGE_MSG });
    addLog("[Auth] Dashboard password created");
    res.setHeader("Set-Cookie", auth.cookieHeader(req, auth.makeToken(), 604800));
    return sendJSON(res, 200, { success: true, recoveryKey: r.key });
  }
  if (key === "POST /api/reset") { // forgot the password: recovery key (or, on your own server, the code in the console) + new password
    if (wait) return sendJSON(res, 429, { success: false, msg: `Too many tries. Wait ${wait}s`, wait });
    if (!auth.isSet()) return sendJSON(res, 400, { success: false, msg: "No password yet - create one first" });
    const k = String(body.key || "").trim();
    const okKey = auth.checkRecovery(k) || (!rt.serverless && k.toUpperCase() === auth.setupCode);
    if (!okKey) {
      auth.fail(req);
      return sendJSON(res, 403, { success: false, msg: "That recovery key is not right" });
    }
    if (!auth.canSetPassword()) return sendJSON(res, 409, { success: false, msg: NO_STORAGE_MSG });
    const pw = String(body.password || "");
    if (pw.length < 6 || pw.length > 64) return sendJSON(res, 400, { success: false, msg: "Password must be 6-64 characters" });
    const r = await auth.setPassword(pw);
    if (!r.saved) return sendJSON(res, 500, { success: false, msg: NO_STORAGE_MSG });
    auth.ok(req);
    addLog("[Auth] Dashboard password reset with the recovery key");
    res.setHeader("Set-Cookie", auth.cookieHeader(req, auth.makeToken(), 604800));
    return sendJSON(res, 200, { success: true, recoveryKey: r.key });
  }
  if (key === "POST /api/login") {
    if (wait) return sendJSON(res, 429, { success: false, msg: `Too many tries. Wait ${wait}s`, wait });
    if (!auth.isSet()) return sendJSON(res, 400, { success: false, msg: "No password yet - create one first" });
    if (!auth.checkPassword(body.password)) {
      auth.fail(req);
      addLog("[Auth] Failed login attempt");
      return sendJSON(res, 401, { success: false, msg: "Wrong password" });
    }
    auth.ok(req);
    res.setHeader("Set-Cookie", auth.cookieHeader(req, auth.makeToken(), 604800));
    return sendJSON(res, 200, { success: true });
  }
  if (key === "POST /api/logout") {
    res.setHeader("Set-Cookie", auth.cookieHeader(req, "", 0));
    return sendJSON(res, 200, { success: true });
  }
  if (!auth.valid(req)) return sendJSON(res, 401, { success: false, msg: "Login required" });
  if (key === "POST /api/password") {
    if (!auth.canSetPassword()) return sendJSON(res, 409, { success: false, msg: NO_STORAGE_MSG });
    if (wait) return sendJSON(res, 429, { success: false, msg: `Wait ${wait}s` });
    if (!auth.checkPassword(body.current)) {
      auth.fail(req);
      return sendJSON(res, 401, { success: false, msg: "Current password is wrong" });
    }
    const pw = String(body.password || "");
    if (pw.length < 6 || pw.length > 64) return sendJSON(res, 400, { success: false, msg: "New password must be 6-64 characters" });
    const r = await auth.setPassword(pw);
    if (!r.saved) return sendJSON(res, 500, { success: false, msg: NO_STORAGE_MSG });
    addLog("[Auth] Dashboard password changed");
    res.setHeader("Set-Cookie", auth.cookieHeader(req, auth.makeToken(), 604800));
    return sendJSON(res, 200, { success: true, recoveryKey: r.key });
  }
  if (key === "POST /api/recovery-key") { // new recovery key (the old one stops working)
    if (wait) return sendJSON(res, 429, { success: false, msg: `Wait ${wait}s` });
    if (!auth.checkPassword(body.current)) { auth.fail(req); return sendJSON(res, 401, { success: false, msg: "Current password is wrong" }); }
    const r = await auth.newRecoveryKey();
    if (!r.saved) return sendJSON(res, 500, { success: false, msg: NO_STORAGE_MSG });
    return sendJSON(res, 200, { success: true, recoveryKey: r.key });
  }
  if (key === "POST /api/logout-all") {
    await auth.logoutEverywhere();
    addLog("[Auth] All sessions logged out");
    res.setHeader("Set-Cookie", auth.cookieHeader(req, "", 0));
    return sendJSON(res, 200, { success: true });
  }
  return false;
}
const AUTH_KEYS = new Set(["GET /api/session", "POST /api/setup", "POST /api/login", "POST /api/logout", "POST /api/password", "POST /api/logout-all", "POST /api/reset", "POST /api/recovery-key"]);

function handler(req, res) {
  if (!auth.fresh()) return void auth.refresh().then(() => handler(req, res)); // serverless: load the saved password first
  const url = new URL(req.url, "http://localhost");
  const key = `${req.method} ${url.pathname}`;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (url.pathname === "/ping") return void res.end("pong"); // keep-alive pings stay open

  if (AUTH_KEYS.has(key)) {
    if (req.method === "POST" && !/^application\/json/i.test(req.headers["content-type"] || ""))
      return sendJSON(res, 415, { success: false, msg: "JSON required" });
    const fail = (e) => { addLog(`[Auth] ${e.message}`); if (!res.headersSent) sendJSON(res, 500, { success: false, msg: "Something went wrong on the server." }); };
    if (req.method === "GET") return void authRoute(req, res, key, {}).catch(fail);
    return void readBody(req).then((b) => authRoute(req, res, key, b).catch(fail), (e) => sendJSON(res, 400, { success: false, msg: e.message }));
  }

  const open = (req.method === "GET" || req.method === "HEAD") && isPublicPath(url.pathname);
  if (!open && !authorized(req)) {
    if (url.pathname.startsWith("/api/") || req.method !== "GET") return sendJSON(res, 401, { success: false, msg: "Login required", login: true });
    res.writeHead(302, { Location: "/login.html", "Cache-Control": "no-store" });
    return void res.end();
  }
  // The 3D viewer (socket.io) talks to its own server: it POSTs text/plain, so it must pass before the JSON-only check below.
  // It is still behind the login (checked above) and it has no actions that change anything.
  if (url.pathname === "/viewer") { res.writeHead(302, { Location: "/viewer/" }); return void res.end(); }
  if (url.pathname.startsWith("/viewer/")) return viewer3d.proxy(req, res);

  if (req.method === "POST" && !/^application\/json/i.test(req.headers["content-type"] || "") && !req.headers.authorization)
    return sendJSON(res, 415, { success: false, msg: "JSON required" });

  if (key === "GET /api/events") return openStream(req, res);
  if (key === "GET /health") return sendJSON(res, 200, health());
  if (key === "GET /logs") {
    res.writeHead(302, { Location: "/#console" });
    return void res.end();
  }
  if (key === "GET /tutorial") {
    res.writeHead(302, { Location: "/guide.html" });
    return void res.end();
  }

  const route = routes[key] || legacy[key];
  if (route && rt.serverless && BOT_KEYS.has(key)) return void sendJSON(res, 503, NO_BOT);
  if (route) {
    const run = (body) => {
      const fail500 = (e) => {
        addLog(`[Server] Handler error on ${key}: ${e.message}`); // details stay in the server log only
        sendJSON(res, 500, { success: false, msg: "Something went wrong on the server. Check the console log." });
      };
      try {
        // handlers may return [code, payload] or a promise of it (digging, inventory...)
        Promise.resolve(route(body)).then(([code, payload]) => sendJSON(res, code, payload), fail500);
      } catch (e) {
        fail500(e);
      }
    };
    if (req.method === "POST") {
      readBody(req).then(run, (e) => sendJSON(res, 400, { success: false, msg: e.message }));
    } else run(Object.fromEntries(url.searchParams));
    return;
  }

  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, decodeURIComponent(url.pathname));
  sendJSON(res, 405, { success: false, msg: "Method not allowed" });
}

function listen() {
  const server = http.createServer(handler);
  server.on("clientError", (_e, sock) => { try { sock.end("HTTP/1.1 400 Bad Request\r\n\r\n"); } catch (_) {} });
  server.on("upgrade", (req, socket, head) => {
    if (!req.url.startsWith("/viewer/") || !authorized(req)) return void socket.destroy();
    viewer3d.proxyUpgrade(req, socket, head);
  });
  server.requestTimeout = 30000; server.headersTimeout = 15000;
  const port = cfg.dashboardPort();
  const tryListen = (p, attempts) => {
    server.once("error", (err) => {
      if (err.code === "EADDRINUSE" && attempts > 0) {
        addLog(`[Server] Port ${p} in use - trying ${p + 1}`);
        tryListen(p + 1, attempts - 1);
      } else addLog(`[Server] HTTP server error: ${err.message}`);
    });
    server.listen(p, process.env.HOST || "0.0.0.0", () => {
      addLog(`[Server] Dashboard running on port ${server.address().port}`);
      if (!auth.isSet()) addLog("[Auth] No password yet - open the dashboard and create one (the first page you see asks for it).");
      else if (!rt.serverless) addLog(`[Auth] Forgot the password? On the login page choose "Forgot password" and enter your recovery key, or this reset code: ${auth.setupCode}`);
    });
  };
  tryListen(port, 5);
  return server;
}

// Close SSE streams too, otherwise server.close() waits for them forever.
function closeAll(server) {
  for (const c of clients) { try { c.end(); } catch (_) {} }
  clients.clear();
  try { server.close(); if (server.closeAllConnections) server.closeAllConnections(); } catch (_) {}
}

module.exports = { listen, handler, closeAll, stateNow };

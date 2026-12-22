"use strict";
/**
 * Bot_of_Danilabs - Minecraft AFK bot with a live control dashboard
 * Made by Danilabs.
 */

const http = require("http");
const https = require("https");
const readline = require("readline");

const cfg = require("./src/config");
const { addLog } = require("./src/logger");
const bm = require("./src/botManager");
const commands = require("./src/commands");
const { listen, closeAll } = require("./src/server");
const rt = require("./src/runtime");
const pkg = require("./package.json");

const config = cfg.config;

addLog("=".repeat(50));
addLog(`  ${config.name} v${pkg.version} - by Danilabs`);
addLog("=".repeat(50));
addLog(`Server: ${cfg.serverHost()}:${cfg.serverPort()}  Version: ${config.server.version || "auto"}`);
addLog(`Auto-Reconnect: ${config.utils["auto-reconnect"] ? "Enabled" : "Disabled"}`);

const server = listen();

// ---- keep-alive self ping (Render / Replit style hosts that sleep) ----
const keepAliveUrl = process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL;
if (keepAliveUrl) {
  const lib = keepAliveUrl.startsWith("https") ? https : http;
  setInterval(() => {
    lib.get(`${keepAliveUrl.replace(/\/$/, "")}/ping`, (r) => r.resume()).on("error", (e) =>
      addLog(`[KeepAlive] Self-ping failed: ${e.message}`),
    );
  }, 10 * 60 * 1000).unref();
  addLog("[KeepAlive] Self-ping started (every 10 min)");
} else {
  addLog("[KeepAlive] No KEEPALIVE_URL / RENDER_EXTERNAL_URL - self-ping off (fine when running locally)");
}

setInterval(() => addLog(`[Memory] Heap: ${(process.memoryUsage().heapUsed / 1048576).toFixed(1)} MB`), 5 * 60 * 1000).unref();

// ---- terminal console: same commands as the dashboard ----
if (config.modules["console-commands"] && process.stdin.isTTY) {
  readline.createInterface({ input: process.stdin, terminal: false }).on("line", (line) => {
    const t = line.trim();
    if (!t) return;
    const res = commands.run(/^(say|cmd|status)\b/.test(t) ? t.replace(/^say /, ".say ").replace(/^cmd /, "/").replace(/^status$/, ".status") : t);
    if (res.msg) addLog(`[Console] ${res.msg}`);
  });
}

// ---- crash recovery: the bot should never stay down ----
const NET_ERR = /PartialReadError|ECONNRESET|EPIPE|ETIMEDOUT|ENOTFOUND|timed out|write after end|socket has been ended/;
let errorBurst = [];

process.on("uncaughtException", (err) => {
  const msg = (err && err.message) || "Unknown";
  addLog(`[FATAL] Uncaught Exception: ${msg}`);
  const now = Date.now();
  errorBurst = errorBurst.filter((t) => now - t < 60000).concat(now);
  const delay = errorBurst.length > 5 ? 60000 : NET_ERR.test(msg) ? 5000 : 10000;
  bm.crashRecover(delay);
});

process.on("unhandledRejection", (reason) => {
  const msg = String(reason);
  addLog(`[FATAL] Unhandled Rejection: ${msg}`);
  if (NET_ERR.test(msg)) bm.crashRecover(5000);
});

// ---- graceful shutdown (the original ignored SIGINT/SIGTERM, so it could not be stopped) ----
function shutdown(sig) {
  addLog(`[System] ${sig} received - shutting down`);
  bm.stop();
  closeAll(server);
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

if (rt.botSupported) bm.start();
else addLog(`[Runtime] ${rt.note}`);

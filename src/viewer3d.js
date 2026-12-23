"use strict";
// Bot_of_Danilabs - optional 3D view (PrismarineJS/prismarine-viewer).
// The viewer runs its own small web server on an internal port; the dashboard reverse-proxies it under
// /viewer/ so it works behind the dashboard login and on hosts that expose only one port.
// prismarine-viewer is an OPTIONAL dependency: if it is not installed the bot works as before.

const http = require("http");
const cfg = require("./config");
const { addLog } = require("./logger");

let lib = null;
let loadErr = "";
try {
  lib = require("prismarine-viewer").mineflayer;
} catch (e) {
  // prismarine-viewer uses "canvas" but does not list it as a dependency, so name the module that is really missing
  const mod = (/Cannot find module '([^']+)'/.exec(e.message) || [])[1];
  loadErr = e.code === "MODULE_NOT_FOUND"
    ? (mod && mod !== "prismarine-viewer" ? `3D needs the "${mod}" package (run: npm install ${mod})` : "prismarine-viewer is not installed (run: npm install)")
    : e.message;
}

let current = null; // the bot the viewer is attached to
let ready = false;
let lastErr = "";

const opts = () => cfg.config.viewer || {};
const port = () => Number(opts().port) || 3007;
const wanted = () => opts().enabled !== false;

// prismarine-viewer only knows some Minecraft versions. For a newer server its page would pop up "null is not supported"
// and show nothing, so check first and say so (Manual Play then uses the 2D map).
function versionProblem(bot) {
  try {
    const v = require("prismarine-viewer/viewer/lib/version");
    const ver = bot && bot.version;
    if (!ver || v.getVersion(ver) !== null) return "";
    const list = v.supportedVersions;
    return `The 3D viewer does not support Minecraft ${ver} (it supports ${list[0]} to ${list[list.length - 1]}, and no newer viewer release exists). Manual Play uses the 2D map. To get 3D, set Server > Version to a supported one, e.g. ${list[list.length - 1]} (works only if the server accepts older clients, e.g. with ViaBackwards)`;
  } catch (_) { return ""; }
}

function attach(bot) {
  detach();
  if (!wanted()) return;
  if (!lib) { lastErr = loadErr; return; }
  const vp = versionProblem(bot);
  if (vp) { lastErr = vp; addLog(`[3D] ${vp}`); return; }
  // The library has no bind-address option and would listen on every network interface, bypassing the
  // dashboard login. We only let the dashboard proxy reach it, so force 127.0.0.1 for this one listen() call.
  const realListen = http.Server.prototype.listen;
  http.Server.prototype.listen = function (...args) {
    if (args[0] === port() && typeof args[1] !== "string") args.splice(1, 0, "127.0.0.1");
    return realListen.apply(this, args);
  };
  try {
    lib(bot, {
      port: port(),
      firstPerson: opts().firstPerson !== false,
      viewDistance: Math.max(2, Math.min(12, Number(opts().viewDistance) || 6)),
    });
    current = bot;
    ready = true;
    lastErr = "";
    addLog(`[3D] Viewer started on internal port ${port()} (open it from Manual Play > 3D)`);
  } catch (e) {
    lastErr = e.message;
    addLog(`[3D] Could not start the viewer: ${e.message}`);
  } finally {
    http.Server.prototype.listen = realListen;
  }
}

function detach() {
  ready = false;
  const b = current;
  current = null;
  if (!b) return;
  try { if (b.viewer && b.viewer.close) b.viewer.close(); } catch (_) {}
}

// Switch between the first-person camera and the library's own third-person orbit camera (drag = orbit, wheel = zoom).
// The library only reads `firstPerson` at start-up, so the viewer is restarted with the new value and saved.
function setCamera(mode) {
  const b = current;
  const first = mode === "toggle" ? opts().firstPerson === false : mode !== "third";
  cfg.config.viewer = cfg.config.viewer || {};
  cfg.config.viewer.firstPerson = first;
  try { cfg.save(); } catch (_) {}
  if (b && ready) {
    detach();
    setTimeout(() => { if (!current) attach(b); }, 500); // give the old listener time to release the port
  }
  addLog(`[3D] Camera: ${first ? "first person" : "third person (orbit)"}`);
  return { success: true, firstPerson: first };
}

function status() {
  return {
    enabled: wanted(),
    installed: !!lib,
    ready,
    path: ready ? "/viewer/" : "",
    firstPerson: opts().firstPerson !== false,
    error: ready ? "" : (wanted() ? lastErr || loadErr : ""),
  };
}

// ---- reverse proxy: /viewer/* -> 127.0.0.1:<port>/* (HTTP and the socket.io websocket) ----
const strip = (u) => u.replace(/^\/viewer/, "") || "/";

function proxy(req, res) {
  if (!ready) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    return void res.end("3D view is not running. Start the bot and open Manual Play > 3D.");
  }
  const up = http.request(
    { host: "127.0.0.1", port: port(), method: req.method, path: strip(req.url), headers: { ...req.headers, host: `127.0.0.1:${port()}` } },
    (r) => {
      const h = { ...r.headers, "x-frame-options": "SAMEORIGIN", "cache-control": "no-store" };
      res.writeHead(r.statusCode || 502, h);
      r.pipe(res);
    },
  );
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("3D view unavailable"); });
  req.pipe(up);
}

function proxyUpgrade(req, socket, head) {
  if (!ready) return void socket.destroy();
  const up = http.request({ host: "127.0.0.1", port: port(), method: req.method, path: strip(req.url), headers: { ...req.headers, host: `127.0.0.1:${port()}` } });
  up.on("upgrade", (r, s, h) => {
    const lines = [`HTTP/1.1 ${r.statusCode} ${r.statusMessage}`];
    for (let i = 0; i < r.rawHeaders.length; i += 2) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (h && h.length) socket.write(h);
    if (head && head.length) s.write(head);
    s.pipe(socket); socket.pipe(s);
    s.on("error", () => socket.destroy()); socket.on("error", () => s.destroy());
    s.on("close", () => socket.destroy()); socket.on("close", () => s.destroy());
  });
  up.on("response", () => socket.destroy());
  up.on("error", () => socket.destroy());
  up.end();
}

module.exports = { attach, detach, setCamera, status, proxy, proxyUpgrade };

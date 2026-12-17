"use strict";
// Test helpers: start the real server (index.js) as a child process with a mocked mineflayer
// (test/mock) so no Minecraft server is needed. This tests OUR code, not the Minecraft protocol.
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");

const ROOT = path.join(__dirname, "..");
let nextPort = 5300 + Math.floor(Math.random() * 300);

async function startServer(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "danilabs-"));
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ server: { ip: "127.0.0.1", port: 25565, version: "1.20.1" }, "bot-account": { username: "TestBot" } }));
  const port = nextPort++;
  const child = spawn(process.execPath, [path.join(ROOT, "index.js")], {
    env: { ...process.env, PORT: String(port), SETTINGS_FILE: settings, DATA_DIR: path.join(dir, "data"), NODE_PATH: path.join(__dirname, "mock", "node_modules"), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try { await fetch(base + "/ping"); break; } catch (_) { await new Promise((r) => setTimeout(r, 100)); }
  }
  const jar = { cookie: "" };
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(base + p, {
      method, redirect: "manual",
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(jar.cookie ? { Cookie: jar.cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get("set-cookie");
    if (sc) jar.cookie = sc.split(";")[0].endsWith("=") ? "" : sc.split(";")[0];
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (_) {}
    return { status: r.status, json, text, headers: r.headers };
  };
  return { base, port, call, jar, log: () => out, stop: () => new Promise((res) => { child.once("exit", res); child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 3000).unref(); }), child, dir };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { startServer, sleep };

"use strict";
// Reconnect / cleanup logic, run in-process against the mocked mineflayer.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const fs = require("fs");
const os = require("os");
process.env.NODE_PATH = path.join(__dirname, "mock", "node_modules");
require("module")._initPaths();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "danilabs-r-"));
process.env.SETTINGS_FILE = path.join(dir, "settings.json");
fs.writeFileSync(process.env.SETTINGS_FILE, JSON.stringify({ utils: { "auto-reconnect-delay": 500, "max-reconnect-delay": 1000 }, server: { ip: "127.0.0.1" } }));
const bm = require("../src/botManager");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bot = () => global.__lastBot;

test("connects, and a drop schedules exactly ONE reconnect (no duplicates)", async () => {
  bm.start();
  await sleep(700);
  assert.strictEqual(bm.getState().status, "online");
  const first = bot();
  // two 'end' events in a row (a flaky socket does this) must not create two reconnect timers
  first.emit("end", "socket closed");
  first.emit("end", "socket closed again");
  const st = bm.getState();
  assert.strictEqual(st.status, "reconnecting");
  assert.strictEqual(st.history.filter((h) => h.type === "retry").length, 1);
  await sleep(4000);
  assert.strictEqual(bm.getState().status, "online", "reconnected by itself");
  assert.notStrictEqual(bot(), first, "a fresh bot instance was created");
  assert.strictEqual(bm.getState().reconnectAttempts, 0, "attempt counter reset after a successful spawn");
});

test("old bot instance is cleaned up: no leftover listeners", async () => {
  const old = bot();
  old.emit("end", "x");
  await sleep(4000);
  assert.strictEqual(old.listenerCount("messagestr"), 0);
  assert.strictEqual(old.listenerCount("spawn"), 0);
});

test("stop() cancels pending reconnects and cleans up; start() works again", async () => {
  bot().emit("end", "x");
  assert.strictEqual(bm.getState().status, "reconnecting");
  assert.strictEqual(bm.stop().success, true);
  await sleep(1800);
  assert.strictEqual(bm.getState().status, "stopped", "no reconnect after Stop");
  assert.strictEqual(bm.start().success, true);
  await sleep(700);
  assert.strictEqual(bm.getState().status, "online");
});

test("kick with throttle message uses the long delay and is recorded", async () => {
  bot().emit("kicked", "You are connecting too fast, wait before reconnect");
  bot().emit("end", "kicked");
  const st = bm.getState();
  assert.ok(st.history.some((h) => h.type === "kicked"));
  assert.ok(st.nextReconnectIn > 30, "throttle delay ~60s, got " + st.nextReconnectIn);
  bm.stop();
});

test.after(() => setTimeout(() => process.exit(0), 50));

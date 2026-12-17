"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.SETTINGS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "danilabs-u-")), "settings.json");
const cfg = require("../src/config");
const { redact } = require("../src/logger");

test("no default passwords are shipped", () => {
  assert.strictEqual(cfg.config.utils["auto-auth"].password, "");
  assert.strictEqual(cfg.config["bot-account"].password, "");
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "settings.json"), "utf8")).utils["auto-auth"].password, "");
});

test("settings: valid changes are applied, invalid ones rejected", () => {
  const r = cfg.patch({ "server.port": 25570, "server.ip": "mc.example.com", "utils.connection-timeout": 90 });
  assert.deepStrictEqual(r.rejected, {});
  assert.ok(r.needsRestart);
  assert.strictEqual(cfg.config.server.port, 25570);
  const bad = cfg.patch({ "server.port": 99999, "utils.connection-timeout": 1, "movement.circle-walk.radius": "abc", "nonsense.key": 1, "discord.webhookUrl": "http://evil.example/x" });
  assert.strictEqual(Object.keys(bad.rejected).length, 5);
  assert.strictEqual(cfg.config.server.port, 25570);
});

test("settings: dashboard password cannot be written through the settings API", () => {
  const r = cfg.patch({ "dashboard.password": "plaintext123" });
  assert.strictEqual(r.rejected["dashboard.password"], "not editable");
  assert.notStrictEqual(cfg.config.dashboard.password, "plaintext123");
});

test("public settings view never contains secrets", () => {
  cfg.patch({ "bot-account.password": "S3cretAcc", "utils.auto-auth.password": "S3cretAuth", "discord.webhookUrl": "https://discord.com/api/webhooks/1/abc" });
  const txt = JSON.stringify(cfg.publicView());
  for (const s of ["S3cretAcc", "S3cretAuth", "webhooks/1/abc"]) assert.ok(!txt.includes(s), s + " leaked");
  assert.strictEqual(cfg.publicView()._flags.accountPasswordSet, true);
});

test("log redaction hides saved secrets and password commands", () => {
  assert.ok(!redact("login with S3cretAcc ok").includes("S3cretAcc"));
  assert.strictEqual(redact("sending /login hunter2 now"), "sending /login **** now");
  assert.strictEqual(redact("/register a1 a1"), "/register **** ****");
  assert.ok(!redact("hook https://discord.com/api/webhooks/123/TOKEN").includes("TOKEN"));
  assert.ok(!redact('{"password":"abc123"}').includes("abc123"));
  assert.strictEqual(redact("normal chat <Steve> hello"), "normal chat <Steve> hello");
});

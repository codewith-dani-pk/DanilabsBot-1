"use strict";
// Bot_of_Danilabs - logger + live event bus
// Keeps a rolling buffer of bot logs and in-game chat so the dashboard can
// replay history on load and stream new lines over SSE.

const { EventEmitter } = require("events");
const cfg = require("./config");

const bus = new EventEmitter();
bus.setMaxListeners(100);

const MAX_LOGS = 500;
const MAX_CHAT = 300;
const logs = [];
const chat = [];
let seq = 0;

function stringify(arg) {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return arg.message;
  if (arg && typeof arg.message === "string") return arg.message;
  try {
    return JSON.stringify(arg);
  } catch (_) {
    return String(arg);
  }
}

// Never let passwords / tokens reach the log buffer, the dashboard or the terminal.
function secrets() {
  const c = cfg.config;
  return [c["bot-account"].password, c.utils["auto-auth"].password, cfg.dashboardPassword(), c.discord.webhookUrl, process.env.SESSION_SECRET, process.env.BOT_AUTH_PASSWORD]
    .filter((x) => typeof x === "string" && x.length >= 4);
}
function redact(text) {
  let t = String(text);
  for (const sec of secrets()) t = t.split(sec).join("****");
  return t
    .replace(/(\/(?:register|reg|changepassword|cp)\s+)\S+(\s+\S+)?/gi, (m, a, b) => a + "****" + (b ? " ****" : ""))
    .replace(/(\/(?:login|l|unregister)\s+)\S+/gi, "$1****")
    .replace(/(https:\/\/[a-z0-9.-]*discord(?:app)?\.com\/api\/webhooks\/)\S+/gi, "$1****")
    .replace(/((?:password|passwd|token|secret)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1****");
}

function levelOf(text) {
  const l = text.toLowerCase();
  if (/error|fail|fatal|unhandled|exception|kicked/.test(l)) return "error";
  if (/warn|throttl|timeout|rate limited/.test(l)) return "warn";
  if (l.includes("[control]") || l.includes("[console]")) return "control";
  if (/successfully spawned|\[\+\]|started|\bconnected\b/.test(l)) return "success";
  return "info";
}

// Variadic on purpose: the original bot called addLog("msg", err.message)
// and the 2nd argument was silently dropped.
function addLog(...args) {
  const text = redact(args.map(stringify).join(" "));
  const entry = { id: ++seq, ts: Date.now(), level: levelOf(text), text };
  const clock = new Date(entry.ts).toLocaleTimeString();
  console.log(`[${clock}] ${text}`);
  logs.push(entry);
  if (logs.length > MAX_LOGS) logs.shift();
  bus.emit("log", entry);
  return entry;
}

function addChat({ kind = "system", text, user = null }) {
  const entry = { id: ++seq, ts: Date.now(), kind, user, text: redact(text) };
  chat.push(entry);
  if (chat.length > MAX_CHAT) chat.shift();
  bus.emit("chat", entry);
  return entry;
}

function clearLogs() { logs.length = 0; chat.length = 0; bus.emit("cleared"); }
const getLogs = () => logs.slice();
const getChat = () => chat.slice();

module.exports = { redact, clearLogs, addLog, addChat, getLogs, getChat, bus };

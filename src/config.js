"use strict";
// Bot_of_Danilabs - settings loader, validator and saver

const fs = require("fs");
const path = require("path");

const FILE = process.env.SETTINGS_FILE || path.join(__dirname, "..", "settings.json");

const DEFAULTS = {
  name: "Bot_of_Danilabs",
  "bot-account": { username: "Bot_of_Danilabs", password: "", type: "offline" },
  server: { ip: "your-server.aternos.me", port: 25565, version: "", "try-creative": false },
  dashboard: { port: 5000, password: "", "manual-timeout": 15 },
  waypoints: [],
  farm: { enabled: false, spot: null, blocks: ["stone", "cobblestone"] }, // stone farm: stand still, face one way, only mine
  viewer: { enabled: true, port: 3007, firstPerson: true, viewDistance: 6 },
  position: { enabled: false, x: 0, y: 100, z: 0 },
  utils: {
    "auto-auth": { enabled: true, password: "" },
    "anti-afk": { enabled: true, sneak: false },
    "auto-disconnect": { enabled: false, every: 30, rejoin: 60 }, // leave on purpose every N minutes, rejoin after N seconds
    "chat-messages": {
      enabled: false,
      repeat: true,
      "repeat-delay": 120,
      messages: ["Hello from Bot_of_Danilabs!"],
    },
    "chat-log": true,
    "auto-reconnect": true,
    "auto-reconnect-delay": 2000,
    "connection-timeout": 150,
    "max-reconnect-delay": 120000,
  },
  movement: {
    enabled: true,
    "circle-walk": { enabled: true, radius: 4, speed: 3000 },
    "look-around": { enabled: true, interval: 5000 },
    "random-jump": { enabled: true, interval: 10000 },
  },
  modules: { avoidMobs: true, combat: false, beds: false, chat: true, "console-commands": true },
  combat: { "attack-mobs": true, "auto-eat": true },
  beds: { "pick-up-day": false, "place-night": false },
  discord: {
    enabled: false,
    webhookUrl: "",
    events: { connect: true, disconnect: true, chat: false },
  },
  chat: { respond: true, "allow-tp": false, owners: [] },
  auto: { sleep: true, armor: true, jump: true, collect: false, flee: false, watch: true },
};

const isObj = (o) => o && typeof o === "object" && !Array.isArray(o);

function merge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over || {})) {
    out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

function load() {
  let user = {};
  try {
    user = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch (e) {
    console.warn(`[Config] Could not read ${FILE} (${e.message}) - using defaults`);
  }
  return merge(JSON.parse(JSON.stringify(DEFAULTS)), user);
}

const config = load();

function getPath(obj, p) {
  return p.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, p, v) {
  const keys = p.split(".");
  const last = keys.pop();
  let o = obj;
  for (const k of keys) {
    if (!isObj(o[k])) o[k] = {};
    o = o[k];
  }
  o[last] = v;
}

// ---- What the dashboard is allowed to change -----------------------------
// restart:true => only takes effect on the next (re)connect
const B = { t: "bool" };
const N = (min, max) => ({ t: "num", min, max });
const S = (max) => ({ t: "str", max });
const SCHEMA = {
  "utils.anti-afk.enabled": B,
  "utils.anti-afk.sneak": B,
  "utils.auto-reconnect": B,
  "utils.auto-disconnect.enabled": B,
  "utils.auto-disconnect.every": N(1, 1440),
  "utils.auto-disconnect.rejoin": N(5, 3600),
  "utils.chat-messages.enabled": B,
  "utils.chat-messages.repeat": B,
  "utils.chat-messages.repeat-delay": N(5, 3600),
  "utils.chat-messages.messages": { t: "strarr", max: 256, count: 20 },
  "movement.enabled": B,
  "movement.circle-walk.enabled": B,
  "movement.circle-walk.radius": N(1, 32),
  "movement.circle-walk.speed": N(500, 30000),
  "movement.look-around.enabled": B,
  "movement.look-around.interval": N(500, 60000),
  "movement.random-jump.enabled": B,
  "movement.random-jump.interval": N(1000, 120000),
  "modules.avoidMobs": B,
  "modules.combat": B,
  "modules.beds": B,
  "modules.chat": B,
  "combat.attack-mobs": B,
  "combat.auto-eat": B,
  "beds.place-night": B,
  "auto.sleep": B,
  "auto.armor": B,
  "auto.jump": B,
  "auto.collect": B,
  "auto.flee": B,
  "auto.watch": B,
  "chat.respond": B,
  "chat.allow-tp": B,
  "chat.owners": { t: "strarr", max: 32, count: 20 },
  "dashboard.manual-timeout": N(3, 600),
  "farm.blocks": { t: "strarr", max: 20, count: 12 },
  "viewer.enabled": { ...B, restart: true },
  "viewer.port": { ...N(1024, 65535), restart: true },
  "viewer.firstPerson": { ...B, restart: true },
  "viewer.viewDistance": { ...N(2, 12), restart: true },
  "discord.enabled": B,
  "discord.webhookUrl": { t: "webhook" },
  "discord.events.connect": B,
  "discord.events.disconnect": B,
  "discord.events.chat": B,
  "server.ip": { ...S(253), restart: true },
  "server.port": { ...N(1, 65535), restart: true },
  "server.version": { ...S(16), restart: true },
  "server.try-creative": { ...B, restart: true },
  "bot-account.username": { ...S(16), restart: true },
  "bot-account.type": { t: "enum", values: ["offline", "microsoft"], restart: true },
  "bot-account.password": { t: "secret", max: 128, restart: true },
  "utils.auto-auth.enabled": B,
  "utils.auto-auth.password": { t: "secret", max: 64 },
  "utils.chat-log": B,
  "utils.auto-reconnect-delay": N(500, 600000),
  "utils.connection-timeout": N(30, 600),
  "utils.max-reconnect-delay": N(1000, 3600000),
  "position.enabled": { ...B, restart: true },
  "position.x": { restart: true, ...N(-30000000, 30000000) },
  "position.y": { restart: true, ...N(-64, 320) },
  "position.z": { restart: true, ...N(-30000000, 30000000) },
  "dashboard.port": { ...N(1, 65535), restart: true },
};

function coerce(spec, v) {
  switch (spec.t) {
    case "bool":
      if (typeof v !== "boolean") throw new Error("must be true/false");
      return v;
    case "num": {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error("must be a number");
      if (n < spec.min || n > spec.max) throw new Error(`must be ${spec.min}-${spec.max}`);
      return Math.round(n);
    }
    case "str": {
      if (typeof v !== "string") throw new Error("must be text");
      const s = v.trim();
      if (s.length > spec.max) throw new Error(`max ${spec.max} characters`);
      return s;
    }
    case "strarr": {
      if (!Array.isArray(v)) throw new Error("must be a list");
      const arr = v.map((x) => String(x).trim()).filter(Boolean);
      if (arr.length > spec.count) throw new Error(`max ${spec.count} entries`);
      if (arr.some((x) => x.length > spec.max)) throw new Error(`entries max ${spec.max} characters`);
      return arr;
    }
    case "enum":
      if (!spec.values.includes(v)) throw new Error(`must be one of: ${spec.values.join(", ")}`);
      return v;
    case "secret": {
      if (v === "__clear__") return "";
      if (typeof v !== "string") throw new Error("must be text");
      if (v.length > spec.max) throw new Error(`max ${spec.max} characters`);
      return v;
    }
    case "webhook": {
      if (v === "__clear__") return "";
      if (typeof v !== "string") throw new Error("must be text");
      const s = v.trim();
      if (!/^https:\/\/([a-z0-9-]+\.)?discord(app)?\.com\/api\/webhooks\//i.test(s))
        throw new Error("not a Discord webhook URL");
      return s;
    }
  }
  throw new Error("bad schema");
}

function save() {
  try {
    const tmp = FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2) + "\n");
    fs.renameSync(tmp, FILE);
    return true;
  } catch (e) {
    console.warn(`[Config] Could not save settings (${e.message}) - change applies until restart`);
    return false;
  }
}

// patch = { "dotted.path": value, ... }
function patch(changes) {
  const applied = [];
  const rejected = {};
  let needsRestart = false;
  let liveChanged = false;
  for (const [p, v] of Object.entries(changes || {})) {
    const spec = SCHEMA[p];
    if (!spec) {
      rejected[p] = "not editable";
      continue;
    }
    try {
      const val = coerce(spec, v);
      if (JSON.stringify(getPath(config, p)) === JSON.stringify(val)) continue;
      setPath(config, p, val);
      applied.push(p);
      if (spec.restart) needsRestart = true;
      else liveChanged = true;
    } catch (e) {
      rejected[p] = e.message;
    }
  }
  const saved = applied.length ? save() : true;
  return { applied, rejected, needsRestart, liveChanged, saved };
}

// Secrets never leave the server.
function publicView() {
  const c = JSON.parse(JSON.stringify(config));
  c["bot-account"].password = "";
  c.utils["auto-auth"].password = "";
  c.dashboard.password = "";
  const hook = !!c.discord.webhookUrl;
  c.discord.webhookUrl = "";
  c._flags = {
    webhookSet: hook,
    dashboardLocked: !!dashboardPassword(),
    accountPasswordSet: !!config["bot-account"].password,
    authPasswordSet: !!config.utils["auto-auth"].password,
    envOverrides: ["SERVER_IP", "SERVER_PORT", "BOT_USERNAME", "BOT_AUTH_PASSWORD", "DASHBOARD_PASSWORD", "PORT"].filter((k) => process.env[k]),
  };
  return c;
}

// Environment variables win over settings.json so secrets can stay out of Git.
const serverHost = () => process.env.SERVER_IP || config.server.ip;
const serverPort = () => Number(process.env.SERVER_PORT) || Number(config.server.port) || 25565;
const botUsername = () => process.env.BOT_USERNAME || config["bot-account"].username;
const authPassword = () => process.env.BOT_AUTH_PASSWORD || config.utils["auto-auth"].password;
const dashboardPassword = () => process.env.DASHBOARD_PASSWORD || config.dashboard.password || "";
const dashboardPort = () => Number(process.env.PORT) || Number(config.dashboard.port) || 5000;

module.exports = {
  FILE,
  config,
  patch,
  save,
  publicView,
  serverHost,
  serverPort,
  botUsername,
  authPassword,
  dashboardPassword,
  dashboardPort,
};

"use strict";
// Bot_of_Danilabs - bot lifecycle, automation modules and manual control API

const mineflayer = require("mineflayer");
const { Movements, pathfinder, goals } = require("mineflayer-pathfinder");
const { GoalBlock, GoalFollow, GoalNear } = goals;
const http = require("http");
const https = require("https");

const cfg = require("./config");
const { addLog, addChat } = require("./logger");
const config = cfg.config;
const viewer3d = require("./viewer3d");

// ---------------------------------------------------------------- state ---
let bot = null;
let running = true; // false after the user presses Stop (or auto-reconnect is off)
let isReconnecting = false;
let reconnectTimeoutId = null;
let connectionTimeoutId = null;
let activeIntervals = [];
let moduleListeners = []; // [event, fn] so modules can be rebuilt live
let defaultMove = null;
const heldTimers = {};

const st = {
  connected: false,
  connecting: false,
  connectedAt: 0,
  startedAt: Date.now(),
  reconnectAttempts: 0,
  nextReconnectAt: 0,
  lastActivity: Date.now(),
  errors: [],
  wasThrottled: false,
  manualUntil: 0,
  busyUntil: 0,
  wasManual: false,
  followTarget: null,
  lastKick: null,
  history: [],
  lastPos: null,
};

const CONTROLS = ["forward", "back", "left", "right", "jump", "sprint", "sneak"];
const ok = (msg, extra) => ({ success: true, msg, ...extra });
const fail = (msg) => ({ success: false, msg });

const ready = () => !!(bot && st.connected && typeof bot.setControlState === "function");
const isManual = () => Date.now() < st.manualUntil;

// Short, human-readable connection history shown on the dashboard (connect / drop / retry...).
function pushHistory(type, text) {
  st.history.push({ type, text: String(text).slice(0, 200), time: Date.now(), attempt: st.reconnectAttempts });
  if (st.history.length > 60) st.history = st.history.slice(-40);
}

function pushError(type, message) {
  st.errors.push({ type, message, time: Date.now() });
  if (st.errors.length > 100) st.errors = st.errors.slice(-50);
}

// ------------------------------------------------------ interval helpers ---
function clearAllIntervals() {
  activeIntervals.forEach((id) => clearInterval(id));
  activeIntervals = [];
}
function addInterval(fn, delay) {
  const id = setInterval(fn, delay);
  activeIntervals.push(id);
  return id;
}
function addListener(event, fn) {
  if (!bot) return;
  bot.on(event, fn);
  moduleListeners.push([event, fn]);
}
function teardownModules() {
  clearAllIntervals();
  if (bot) for (const [ev, fn] of moduleListeners) bot.removeListener(ev, fn);
  moduleListeners = [];
}
function clearBotTimeouts() {
  clearTimeout(reconnectTimeoutId);
  clearTimeout(connectionTimeoutId);
  reconnectTimeoutId = connectionTimeoutId = null;
}
function releaseAllHeld() {
  for (const k of Object.keys(heldTimers)) {
    clearTimeout(heldTimers[k]);
    delete heldTimers[k];
  }
}

// Fully dispose of a bot instance without leaving a socket error uncaught.
function destroyBot(b) {
  if (!b) return;
  try {
    b.removeAllListeners();
    b.on("error", () => {});
    b.end();
  } catch (_) {
    /* already closed */
  }
}

// ----------------------------------------------------------- reconnects ---
function getReconnectDelay() {
  if (st.wasThrottled) {
    st.wasThrottled = false;
    const d = 60000 + Math.floor(Math.random() * 60000);
    addLog(`[Bot] Throttle detected - extended delay: ${Math.round(d / 1000)}s`);
    return d;
  }
  const base = config.utils["auto-reconnect-delay"] || 3000;
  const max = config.utils["max-reconnect-delay"] || 30000;
  return Math.min(base * Math.pow(2, st.reconnectAttempts), max) + Math.floor(Math.random() * 2000);
}

function scheduleReconnect() {
  if (isReconnecting && running) return; // one retry is already queued - do not cancel it (a flaky socket can fire 'end' twice)
  clearBotTimeouts();
  if (!running) return;
  if (!config.utils["auto-reconnect"]) {
    addLog("[Bot] Auto-reconnect is off - bot stays offline. Press Start to reconnect.");
    running = false;
    return;
  }
  if (isReconnecting) return;
  isReconnecting = true;
  st.reconnectAttempts++;
  const delay = getReconnectDelay();
  st.nextReconnectAt = Date.now() + delay;
  addLog(`[Bot] Reconnecting in ${Math.round(delay / 1000)}s (attempt #${st.reconnectAttempts})`);
  pushHistory("retry", `Retry #${st.reconnectAttempts} in ${Math.round(delay / 1000)}s`);
  reconnectTimeoutId = setTimeout(() => {
    reconnectTimeoutId = null;
    isReconnecting = false;
    st.nextReconnectAt = 0;
    createBot();
  }, delay);
}

const connectTimeoutMs = () => Math.max(30, Math.min(600, Number(config.utils["connection-timeout"]) || 150)) * 1000;

// ------------------------------------------------------------- creation ---
function createBot() {
  if (!running || isReconnecting) return;

  teardownModules();
  destroyBot(bot);
  bot = null;

  const host = cfg.serverHost();
  const port = cfg.serverPort();
  addLog(`[Bot] Connecting to ${host}:${port} as ${cfg.botUsername()}`);
  st.connecting = true;
  st.connected = false;

  try {
    const version = String(config.server.version || "").trim() || false;
    const b = mineflayer.createBot({
      username: cfg.botUsername(),
      password: config["bot-account"].password || undefined,
      auth: config["bot-account"].type,
      host,
      port,
      version,
      hideErrors: false,
      checkTimeoutInterval: 600000,
    });
    bot = b;
    b.loadPlugin(pathfinder);

    clearBotTimeouts();
    connectionTimeoutId = setTimeout(() => {
      if (!st.connected && bot === b) {
        addLog("[Bot] Connection timeout - no spawn received");
        pushHistory("timeout", "No spawn before the connection timeout");
        pushError("timeout", "Connection timeout - no spawn received");
        destroyBot(b);
        bot = null;
        st.connecting = false;
        scheduleReconnect();
      }
    }, connectTimeoutMs()); // Aternos can take 90-120s to finish spawning a player

    let spawnHandled = false;
    b.once("spawn", () => {
      if (spawnHandled || bot !== b) return;
      spawnHandled = true;
      viewer3d.attach(b);
      clearBotTimeouts();
      st.connected = true;
      st.connecting = false;
      st.connectedAt = Date.now();
      st.lastActivity = Date.now();
      st.reconnectAttempts = 0;
      isReconnecting = false;
      addLog(`[Bot] [+] Successfully spawned on server! (Version: ${b.version})`);
      pushHistory("connected", `Connected (${b.version})`);
      if (config.discord.events.connect)
        sendDiscordWebhook(`[+] **Connected** to \`${host}\``, 0x4ade80);

      const mcData = require("minecraft-data")(b.version);
      defaultMove = new Movements(b, mcData);
      defaultMove.allowFreeMotion = false;
      defaultMove.canDig = false;
      defaultMove.liquidCost = 1000;
      defaultMove.fallDamageCost = 1000;

      initializeModules(true);

      setTimeout(() => {
        if (bot === b && st.connected && config.server["try-creative"]) {
          b.chat("/gamemode creative");
          addLog("[Info] Attempted creative mode (requires OP)");
        }
      }, 3000);
    });

    b.on("messagestr", (message, position) => {
      if (position === "game_info" || !message) return;
      addChat({ kind: position === "chat" ? "chat" : "system", text: message });
    });

    b.on("death", () => addLog("[Bot] Died - respawning"));

    b.on("kicked", (reason) => {
      const text = typeof reason === "object" ? JSON.stringify(reason) : String(reason);
      addLog(`[Bot] Kicked: ${text}`);
      pushHistory("kicked", text);
      st.lastKick = { text, time: Date.now() };
      st.connected = false;
      pushError("kicked", text);
      teardownModules();
      const low = text.toLowerCase();
      if (low.includes("throttl") || low.includes("wait before reconnect") || low.includes("too fast")) {
        st.wasThrottled = true;
      }
      if (config.discord.events.disconnect) sendDiscordWebhook(`[!] **Kicked**: ${text}`, 0xff0000);
      // 'end' fires right after and owns the reconnect.
    });

    b.on("end", (reason) => {
      if (bot !== b) return;
      addLog(`[Bot] Disconnected: ${reason || "Unknown reason"}`);
      pushHistory("disconnected", reason || "Unknown reason");
      st.connected = false;
      st.connecting = false;
      st.followTarget = null;
      viewer3d.detach();
      releaseAllHeld();
      teardownModules();
      spawnHandled = false;
      if (config.discord.events.disconnect)
        sendDiscordWebhook(`[-] **Disconnected**: ${reason || "Unknown"}`, 0xf87171);
      scheduleReconnect(); // no-op when the user pressed Stop
    });

    b.on("error", (err) => {
      const msg = (err && err.message) || String(err);
      pushHistory("error", msg);
      addLog(`[Bot] Error: ${msg}`);
      pushError("error", msg);
    });
  } catch (err) {
    addLog(`[Bot] Failed to create bot: ${err.message}`);
    st.connecting = false;
    scheduleReconnect();
  }
}

// -------------------------------------------------- user-facing lifecycle ---
let restartPending = false;
function start() {
  if (restartPending || (running && (bot || isReconnecting))) return fail("Already running");
  running = true;
  isReconnecting = false;
  st.reconnectAttempts = 0;
  addLog("[Control] Bot started");
  createBot();
  return ok("Bot started");
}

function stop() {
  if (!running && !bot) return fail("Already stopped");
  running = false;
  isReconnecting = false;
  st.nextReconnectAt = 0;
  clearBotTimeouts();
  viewer3d.detach();
  releaseAllHeld();
  teardownModules();
  destroyBot(bot);
  bot = null;
  st.connected = false;
  st.connecting = false;
  st.followTarget = null;
  addLog("[Control] Bot stopped");
  return ok("Bot stopped");
}

function restart() {
  stop();
  running = true;
  st.reconnectAttempts = 0;
  addLog("[Control] Bot restarting");
  restartPending = true;
  setTimeout(() => {
    restartPending = false;
    if (running) createBot();
  }, 500);
  return ok("Restarting...");
}

// Called by the global crash handler in index.js
function crashRecover(delayMs) {
  teardownModules();
  st.connected = false;
  if (!running) return;
  clearBotTimeouts();
  isReconnecting = false;
  setTimeout(scheduleReconnect, delayMs);
}

// ------------------------------------------------------------ stone farm ---
const farmOn = () => !!(config.farm && config.farm.enabled && config.farm.spot);
const PICKS = ["netherite", "diamond", "iron", "stone", "golden", "wooden"];
function farmBlocks() { return new Set((config.farm && config.farm.blocks && config.farm.blocks.length ? config.farm.blocks : ["stone", "cobblestone"]).map((x) => String(x).toLowerCase())); }
st.farmMined = 0; st.farmStatus = "";

async function farmEquip(b) {
  const picks = b.inventory.items().filter((i) => /_pickaxe$/.test(i.name))
    .sort((x, y) => PICKS.indexOf(x.name.split("_")[0]) - PICKS.indexOf(y.name.split("_")[0]));
  const best = picks[0];
  if (best && (!b.heldItem || b.heldItem.type !== best.type)) await b.equip(best, "hand");
  return !!best;
}

function farmModule(b) {
  let busy = false;
  st.farmStatus = "starting";
  addInterval(async () => {
    if (busy || !ready() || !farmOn()) return;
    if (isManual()) { st.farmStatus = "paused (manual play)"; return; }
    busy = true;
    try {
      const s = config.farm.spot, p = b.entity.position;
      if (Math.hypot(p.x - s.x, p.z - s.z) > 1.2 || Math.abs(p.y - s.y) > 2) {
        st.farmStatus = "walking back to the spot";
        b.pathfinder.setMovements(defaultMove);
        b.pathfinder.setGoal(new GoalNear(s.x, s.y, s.z, 0.6));
        return;
      }
      if (b.pathfinder.goal) b.pathfinder.setGoal(null);
      await b.look(s.yaw, s.pitch, true);
      const blk = b.blockAtCursor(5);
      if (!blk || !farmBlocks().has(blk.name)) { st.farmStatus = "waiting for stone"; return; }
      if (!(await farmEquip(b)) && st.farmStatus !== "no pickaxe - mining by hand") { addLog("[Farm] No pickaxe in the inventory - mining by hand (slow)"); st.farmStatus = "no pickaxe - mining by hand"; }
      else if (st.farmStatus !== "no pickaxe - mining by hand") st.farmStatus = `mining ${blk.name}`;
      await b.dig(blk, true);
      st.farmMined++;
      st.lastActivity = Date.now();
    } catch (e) {
      if (!/abort|dig|stopped|cancel/i.test(e.message || "")) addLog(`[Farm] ${e.message}`);
    } finally { busy = false; }
  }, 250);
}

// Dashboard / Manual Play: set the spot (where the bot stands + where it looks), start, stop, clear.
function farmOp(a) {
  const act = a && a.action;
  const f = config.farm;
  if (act === "set") {
    if (!ready()) return fail("Bot is not online");
    const p = bot.entity.position;
    f.spot = { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), yaw: +bot.entity.yaw.toFixed(3), pitch: +bot.entity.pitch.toFixed(3) };
    if (a.start) f.enabled = true;
    addLog(`[Farm] Spot saved at ${f.spot.x}, ${f.spot.y}, ${f.spot.z}`);
  } else if (act === "on") {
    if (!f.spot) return fail("Set the spot first (stand where the farm is and look at the stone)");
    f.enabled = true;
  } else if (act === "off") {
    f.enabled = false;
  } else if (act === "clear") {
    f.enabled = false; f.spot = null;
  } else return fail("Unknown farm action");
  try { cfg.save(); } catch (_) {}
  if (!farmOn() && ready()) { try { bot.pathfinder.setGoal(null); bot.clearControlStates(); } catch (_) {} }
  st.farmStatus = farmOn() ? "starting" : "";
  applyModules();
  return ok(farmOn() ? "Stone farm is on" : act === "set" ? "Spot saved" : "Stone farm is off");
}
const farmState = () => ({ enabled: !!(config.farm && config.farm.enabled), spot: (config.farm && config.farm.spot) || null, blocks: [...farmBlocks()], mined: st.farmMined, status: farmOn() ? st.farmStatus : "" });

// ------------------------------------------- auto-disconnect (planned leave) ---
// When enabled: after `every` minutes online the bot leaves on purpose, waits `rejoin` seconds, then joins again.
function cycleModule() {
  const cfg = () => config.utils["auto-disconnect"] || {};
  addInterval(() => {
    const c = cfg();
    if (!c.enabled || !bot || !st.connected || !running) { st.cycleAt = 0; return; }
    const at = st.connectedAt + Math.max(1, Number(c.every) || 30) * 60000;
    st.cycleAt = at;
    if (Date.now() < at) return;
    if (isManual()) return; // never kick the bot out while someone plays by hand; try again in 5s
    cycleDisconnect();
  }, 5000);
}
function cycleDisconnect() {
  const c = config.utils["auto-disconnect"] || {};
  const wait = Math.max(5, Number(c.rejoin) || 60) * 1000;
  addLog(`[Cycle] Leaving on purpose - will rejoin in ${Math.round(wait / 1000)}s`);
  pushHistory("cycle", `Planned leave, rejoin in ${Math.round(wait / 1000)}s`);
  clearBotTimeouts();
  viewer3d.detach();
  releaseAllHeld();
  teardownModules();
  destroyBot(bot); // removes the listeners, so no 'end' event: we own the rejoin
  bot = null;
  st.connected = false;
  st.connecting = false;
  st.followTarget = null;
  st.cycleAt = 0;
  isReconnecting = true;
  st.reconnectAttempts = 0;
  st.nextReconnectAt = Date.now() + wait;
  reconnectTimeoutId = setTimeout(() => {
    reconnectTimeoutId = null;
    isReconnecting = false;
    st.nextReconnectAt = 0;
    createBot();
  }, wait);
}

// ------------------------------------------------------------- modules ---
function initializeModules(initial) {
  const b = bot;
  if (!b) return;
  const mcData = require("minecraft-data")(b.version);
  addLog("[Modules] Initializing...");

  // ---- auto auth (only once per connection) ----
  const auth = config.utils["auto-auth"];
  if (initial && auth && auth.enabled && !cfg.authPassword()) addLog("[Auth] Auto-login is on but no server password is set - skipping (set one in Settings)");
  else if (initial && auth && auth.enabled) {
    let authHandled = false;
    const send = (type) => {
      if (authHandled || bot !== b || !st.connected) return;
      authHandled = true;
      const pw = cfg.authPassword();
      if (type === "register") {
        b.chat(`/register ${pw} ${pw}`);
        addLog("[Auth] Register prompt detected - sent /register");
      } else {
        b.chat(`/login ${pw}`);
        addLog("[Auth] Login prompt detected - sent /login");
      }
    };
    b.on("messagestr", (message) => {
      if (authHandled || message.startsWith("<")) return; // ignore player chat
      const m = message.toLowerCase();
      if (m.includes("/register") || m.includes("register ")) send("register");
      else if (m.includes("/login") || m.includes("login ")) send("login");
    });
    setTimeout(() => {
      if (!authHandled && bot === b && st.connected) {
        addLog("[Auth] No prompt after 10s - sending /login as failsafe");
        send("login");
      }
    }, 10000);
  }

  // ---- scheduled chat ----
  const cm = config.utils["chat-messages"];
  if (cm && cm.enabled && cm.messages.length) {
    if (cm.repeat) {
      let i = 0;
      addInterval(() => {
        if (!ready()) return;
        b.chat(cm.messages[i % cm.messages.length]);
        st.lastActivity = Date.now();
        i++;
      }, Math.max(5, cm["repeat-delay"]) * 1000);
    } else if (initial) {
      cm.messages.forEach((msg, idx) =>
        setTimeout(() => ready() && b.chat(msg), (idx + 1) * 1000),
      );
    }
  }

  // Stone farm: stand on the saved spot, face the saved way, only mine. Nothing else runs (only login, chat and the planned-leave timer).
  if (farmOn()) {
    farmModule(b);
    manualWatchModule(); // releases the keys again when Manual Play ends
    cycleModule();
    addLog("[Farm] Stone farm is on - other automation is paused");
    return;
  }

  const circle = config.movement["circle-walk"];
  const circleOn = config.movement.enabled !== false && circle.enabled;

  // ---- go to configured position (only when circle-walk isn't running) ----
  if (config.position.enabled && !circleOn && initial) {
    b.pathfinder.setMovements(defaultMove);
    b.pathfinder.setGoal(new GoalBlock(config.position.x, config.position.y, config.position.z));
    addLog("[Position] Navigating to configured position...");
  }

  // ---- anti-afk ----
  const afk = config.utils["anti-afk"];
  if (afk && afk.enabled) {
    addInterval(() => {
      if (ready() && !isManual()) try { b.swingArm(); } catch (_) {}
    }, 10000 + Math.floor(Math.random() * 50000));

    addInterval(() => {
      if (ready()) try { b.setQuickBarSlot(Math.floor(Math.random() * 9)); } catch (_) {}
    }, 30000 + Math.floor(Math.random() * 90000));

    if (!circleOn) {
      addInterval(() => {
        if (!ready() || isManual()) return;
        try {
          b.look(Math.random() * Math.PI * 2, 0, true);
          b.setControlState("forward", true);
          setTimeout(() => ready() && b.setControlState("forward", false), 500 + Math.random() * 1500);
          st.lastActivity = Date.now();
        } catch (e) {
          addLog("[AntiAFK] Walk error:", e.message);
        }
      }, 120000 + Math.floor(Math.random() * 360000));
    }
    if (afk.sneak && initial) try { b.setControlState("sneak", true); } catch (_) {}
  }

  // ---- movement ----
  if (config.movement.enabled !== false) {
    if (circle.enabled) startCircleWalk(b, circle);
    const rj = config.movement["random-jump"];
    if (rj.enabled && !circle.enabled) startRandomJump(b, rj);
    const la = config.movement["look-around"];
    if (la.enabled) startLookAround(b, la);
  }

  // ---- custom modules ----
  if (config.modules.avoidMobs && !config.modules.combat) avoidMobs(b);
  if (config.modules.combat) combatModule(b);
  if (config.modules.beds) bedModule(b);
  autoSleepModule(b);
  waypointModule(b);
  if (config.modules.chat) chatModule(b);
  autoEatModule();
  autoArmorModule();
  autoJumpModule();
  autoCollectModule();
  autoFleeModule();
  positionWatchModule();
  manualWatchModule();
  cycleModule();

  addLog("[Modules] All modules initialized");
}

function startCircleWalk(b, circle) {
  let angle = 0;
  addInterval(() => {
    if (!ready() || isManual() || st.followTarget || Date.now() < st.busyUntil) return;
    try {
      const p = b.entity.position;
      b.pathfinder.setMovements(defaultMove);
      b.pathfinder.setGoal(
        new GoalBlock(
          Math.floor(p.x + Math.cos(angle) * circle.radius),
          Math.floor(p.y),
          Math.floor(p.z + Math.sin(angle) * circle.radius),
        ),
      );
      angle += Math.PI / 4;
      st.lastActivity = Date.now();
    } catch (e) {
      addLog("[CircleWalk] Error:", e.message);
    }
  }, Math.max(500, circle.speed));
}

function startRandomJump(b, rj) {
  addInterval(() => {
    if (!ready() || isManual()) return;
    try {
      b.setControlState("jump", true);
      setTimeout(() => ready() && b.setControlState("jump", false), 300);
      st.lastActivity = Date.now();
    } catch (e) {
      addLog("[RandomJump] Error:", e.message);
    }
  }, Math.max(1000, rj.interval));
}

function startLookAround(b, la) {
  addInterval(() => {
    if (!ready() || isManual()) return;
    try {
      b.look(Math.random() * Math.PI * 2 - Math.PI, (Math.random() * Math.PI) / 2 - Math.PI / 4, false);
      st.lastActivity = Date.now();
    } catch (e) {
      addLog("[LookAround] Error:", e.message);
    }
  }, Math.max(500, la.interval));
}

function avoidMobs(b) {
  addInterval(() => {
    if (!ready() || isManual()) return;
    try {
      const near = Object.values(b.entities).some(
        (e) =>
          e.position &&
          (e.type === "mob" || (e.type === "player" && e.username !== b.username)) &&
          b.entity.position.distanceTo(e.position) < 5,
      );
      if (near) {
        b.setControlState("back", true);
        setTimeout(() => ready() && b.setControlState("back", false), 500);
      }
    } catch (e) {
      addLog("[AvoidMobs] Error:", e.message);
    }
  }, 2000);
}

function combatModule(b) {
  let lastAttack = 0;
  let target = null;
  let targetExpiry = 0;

  addListener("physicsTick", () => {
    if (!ready() || !config.combat["attack-mobs"]) return;
    const now = Date.now();
    if (now - lastAttack < 620) return;
    try {
      if (target && now < targetExpiry && b.entities[target.id] && target.position) {
        if (b.entity.position.distanceTo(target.position) < 4) {
          b.attack(target);
          lastAttack = now;
          return;
        }
        target = null;
      }
      const mob = Object.values(b.entities).find(
        (e) => e.type === "mob" && e.position && b.entity.position.distanceTo(e.position) < 4,
      );
      if (mob) {
        target = mob;
        targetExpiry = now + 3000;
        b.attack(mob);
        lastAttack = now;
      }
    } catch (e) {
      addLog("[Combat] Error:", e.message);
    }
  });

}

// Auto-eat now works on its own (it used to need "Fight mobs" switched on).
function autoEatModule() {
  addInterval(() => {
    if (!ready() || !config.combat["auto-eat"]) return;
    if (bot.food != null && bot.food < 14) eatNow();
  }, 3000);
}


// ---------------------------------------------------------- more auto ---
const solidAt = (b) => !!b && b.boundingBox === "block";
const emptyAt = (b) => !b || b.boundingBox === "empty";
function stepAhead() {
  const p = bot.entity.position;
  const yaw = bot.entity.yaw;
  const fx = -Math.sin(yaw) * 0.9, fz = -Math.cos(yaw) * 0.9;
  const at = (dx, dy, dz) => bot.blockAt(p.offset(dx, dy + 0.05, dz).floored());
  return solidAt(at(fx, 0, fz)) && emptyAt(at(fx, 1, fz)) && emptyAt(at(fx, 2, fz)) && emptyAt(at(0, 2, 0));
}
// Auto-jump: while you walk by hand, the bot hops up one-block steps by itself (like Minecraft's auto-jump).
function autoJumpModule() {
  let last = 0;
  addInterval(() => {
    if (!ready() || !config.auto.jump || !isManual() || !bot.controlState.forward || bot.entity.onGround === false) return;
    const now = Date.now();
    if (now - last < 450) return;
    try {
      if (stepAhead()) {
        last = now;
        bot.setControlState("jump", true);
        setTimeout(() => ready() && !heldTimers.jump && bot.setControlState("jump", false), 260);
      }
    } catch (_) { /* chunk edge */ }
  }, 120);
}

// Auto-collect: when idle, walk to dropped items nearby (mined blocks, mob drops).
function autoCollectModule() {
  let lastLog = 0;
  addInterval(() => {
    if (!ready() || !config.auto.collect || isManual() || st.followTarget || Date.now() < st.busyUntil) return;
    try {
      const me = bot.entity.position;
      let best = null, bd = 10;
      for (const e of Object.values(bot.entities)) {
        if (!e || !e.position || e === bot.entity) continue;
        const isDrop = e.name === "item" || e.name === "experience_orb" || /drop/i.test(e.kind || "");
        if (!isDrop || Math.abs(e.position.y - me.y) > 4) continue;
        const d = me.distanceTo(e.position);
        if (d > 1.2 && d < bd) { bd = d; best = e; }
      }
      if (!best) return;
      st.busyUntil = Date.now() + 3000;
      bot.pathfinder.setMovements(defaultMove);
      bot.pathfinder.setGoal(new GoalBlock(Math.floor(best.position.x), Math.floor(best.position.y), Math.floor(best.position.z)));
      if (Date.now() - lastLog > 30000) { lastLog = Date.now(); addLog("[AutoCollect] Picking up a nearby drop"); }
    } catch (e) { addLog("[AutoCollect] Error:", e.message); }
  }, 2500);
}

// Auto-flee: at 3 hearts or less with a hostile mob close, run away and eat.
// Position monitor: notices teleports / big jumps (server /tp, rubber-banding, respawn) and records them.
function positionWatchModule() {
  st.lastPos = null;
  addInterval(() => {
    if (!ready() || !config.auto.watch || !bot.entity) return;
    const p = bot.entity.position;
    if (st.lastPos && Math.hypot(p.x - st.lastPos.x, p.z - st.lastPos.z) > 16) {
      const t = `Moved ${Math.round(Math.hypot(p.x - st.lastPos.x, p.z - st.lastPos.z))} blocks at once (${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}) - teleport or respawn?`;
      addLog(`[Watch] ${t}`);
      pushHistory("moved", t);
    }
    st.lastPos = { x: p.x, y: p.y, z: p.z };
  }, 5000);
}

function autoFleeModule() {
  let lastLog = 0;
  addInterval(() => {
    if (!ready() || !config.auto.flee || isManual() || bot.health == null || bot.health > 6) return;
    try {
      const me = bot.entity.position;
      let foe = null, bd = 9;
      for (const e of Object.values(bot.entities)) {
        if (!e || !e.position || e === bot.entity) continue;
        if (!(e.type === "hostile" || /hostile/i.test(e.kind || "") || e.type === "mob")) continue;
        const d = me.distanceTo(e.position);
        if (d < bd) { bd = d; foe = e; }
      }
      if (!foe) return;
      const dx = me.x - foe.position.x, dz = me.z - foe.position.z;
      const len = Math.hypot(dx, dz) || 1;
      st.busyUntil = Date.now() + 4000;
      bot.pathfinder.setMovements(defaultMove);
      bot.pathfinder.setGoal(new GoalBlock(Math.floor(me.x + (dx / len) * 14), Math.floor(me.y), Math.floor(me.z + (dz / len) * 14)));
      if (bot.food < 20) eatNow();
      if (Date.now() - lastLog > 10000) { lastLog = Date.now(); addLog(`[AutoFlee] Low health (${bot.health}) - running away from ${foe.name || "a mob"}`); }
    } catch (e) { addLog("[AutoFlee] Error:", e.message); }
  }, 1000);
}

// When manual play ends (or the browser tab dies), release every key and restore the bot's idle state.
function manualWatchModule() {
  addInterval(() => {
    const m = isManual();
    if (st.wasManual && !m && ready()) {
      try {
        releaseAllHeld();
        if (typeof bot.clearControlStates === "function") bot.clearControlStates();
        if (config.utils["anti-afk"].enabled && config.utils["anti-afk"].sneak) bot.setControlState("sneak", true);
        if (!st.followTarget) bot.pathfinder.setGoal(null);
        st.followTarget = null;
        addLog("[Manual] Manual control ended - automation resumed");
      } catch (_) {}
    }
    st.wasManual = m;
  }, 1000);
}

// Auto-armor: wears the best armor piece found in the inventory.
const ARMOR_TIER = { leather: 1, golden: 2, turtle: 2, chainmail: 3, iron: 4, diamond: 5, netherite: 6 };
const armorTier = (n) => ARMOR_TIER[n.split("_")[0]] || 0;
function armorDest(name) {
  if (/_helmet$|^carved_pumpkin$/.test(name)) return "head";
  if (/_chestplate$|^elytra$/.test(name)) return "torso";
  if (/_leggings$/.test(name)) return "legs";
  if (/_boots$/.test(name)) return "feet";
  if (name === "shield") return "off-hand";
  return "hand";
}
let armorBusy = false;
async function wearBestArmor() {
  if (armorBusy || !ready()) return 0;
  armorBusy = true;
  let n = 0;
  try {
    for (const dest of ["head", "torso", "legs", "feet"]) {
      const worn = bot.inventory.slots[bot.getEquipmentDestSlot(dest)];
      const wornTier = worn ? armorTier(worn.name) : 0;
      const best = bot.inventory
        .items()
        .filter((i) => armorDest(i.name) === dest && i.name !== "elytra" && i.name !== "carved_pumpkin")
        .sort((a, c) => armorTier(c.name) - armorTier(a.name))[0];
      if (best && armorTier(best.name) > wornTier) {
        await bot.equip(best, dest);
        addLog(`[AutoArmor] Equipped ${best.name}`);
        n++;
      }
    }
  } catch (_) {
    /* try again next tick */
  } finally {
    armorBusy = false;
  }
  return n;
}
function autoArmorModule() {
  addInterval(() => { if (ready() && config.auto.armor) wearBestArmor(); }, 5000);
}

let eating = false;
function eatNow() {
  if (!ready()) return fail("Bot is not connected");
  if (eating) return fail("Already eating");
  const food = bot.inventory.items().find((i) => i.foodPoints && i.foodPoints > 0);
  if (!food) return fail("No food in inventory");
  eating = true;
  const b = bot;
  try {
    Promise.resolve(b.equip(food, "hand"))
      .then(() => b.consume())
      .catch((e) => addLog("[AutoEat] Error:", e.message))
      .finally(() => (eating = false));
  } catch (e) {
    eating = false;
    return fail(e.message);
  }
  return ok(`Eating ${food.displayName || food.name}`);
}

function bedModule(b) {
  let trying = false;
  addInterval(async () => {
    if (!ready() || !config.beds["place-night"] || trying) return;
    try {
      const t = b.time.timeOfDay;
      if (t < 12500 || t > 23500) return;
      const bed = b.findBlock({ matching: (blk) => blk.name.includes("bed"), maxDistance: 8 });
      if (!bed) return;
      trying = true;
      await b.sleep(bed);
      addLog("[Bed] Sleeping...");
    } catch (_) {
      /* cannot sleep right now */
    } finally {
      trying = false;
    }
  }, 10000);
}

// Sleeps through the night in the nearest bed (walks there first). Skipped while you play by hand.
function autoSleepModule(b) {
  if (!config.auto || !config.auto.sleep) return;
  let busy = false, backoff = 0;
  addInterval(async () => {
    if (!ready() || busy || isManual() || Date.now() < backoff || b.isSleeping) return;
    const t = b.time && b.time.timeOfDay;
    const night = (t >= 12542 && t <= 23459) || b.thunderState > 0;
    if (!night) return;
    busy = true;
    try {
      const ids = b.registry.blocksArray.filter((x) => x.name.endsWith("_bed")).map((x) => x.id);
      const bed = b.findBlock({ matching: ids, maxDistance: 48 });
      if (!bed) { backoff = Date.now() + 120000; return; }
      if (b.entity.position.distanceTo(bed.position) > 3) {
        b.pathfinder.setMovements(defaultMove);
        await b.pathfinder.goto(new GoalNear(bed.position.x, bed.position.y, bed.position.z, 2));
      }
      if (isManual() || !ready()) return;
      await b.sleep(bed);
      addLog("[Sleep] Good night - sleeping until morning");
    } catch (e) {
      backoff = Date.now() + 60000; // monsters nearby, bed occupied, too far... try again in a minute
      addLog(`[Sleep] Could not sleep: ${e.message}`);
    } finally {
      busy = false;
    }
  }, 7000);
}

// ---------------------------------------------------------- waypoints ---
const sameDim = (w) => !w.dim || !bot || !bot.game || String(bot.game.dimension) === w.dim;
function wpList() {
  const me = ready() ? bot.entity.position : null;
  return (config.waypoints || []).map((w) => ({
    name: w.name, x: w.x, y: w.y, z: w.z, dim: w.dim || "",
    d: me && sameDim(w) ? Math.round(Math.hypot(w.x - me.x, w.y - me.y, w.z - me.z)) : null,
  }));
}
function saveWaypoint(name) {
  const list = config.waypoints || (config.waypoints = []);
  const p = bot.entity.position;
  const entry = { name, x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z), dim: String((bot.game && bot.game.dimension) || "") };
  const i = list.findIndex((w) => w.name.toLowerCase() === name.toLowerCase());
  if (i >= 0) list[i] = entry;
  else if (list.length >= 30) return false;
  else list.push(entry);
  cfg.save();
  return true;
}
function waypointOp(b) {
  if (!ready()) return fail("Bot is not connected");
  const name = String(b.name || "").trim().slice(0, 24);
  const list = config.waypoints || (config.waypoints = []);
  if (b.op === "add") {
    if (!name) return fail("Give the place a name");
    if (!saveWaypoint(name)) return fail("Max 30 places - delete one first");
    return { ...ok(`Saved "${name}"`), waypoints: wpList() };
  }
  if (b.op === "del") {
    config.waypoints = list.filter((w) => w.name !== name);
    cfg.save();
    return { ...ok("Deleted"), waypoints: wpList() };
  }
  if (b.op === "go") {
    const w = list.find((x) => x.name === name);
    if (!w) return fail("Place not found");
    if (!sameDim(w)) return fail("That place is in another dimension");
    return { ...goto(w.x + 0.5, w.y, w.z + 0.5), waypoints: wpList() };
  }
  return { ...ok("OK"), waypoints: wpList() };
}
function waypointModule(b) {
  addListener("death", () => { try { saveWaypoint("Last death"); addLog("[Places] Saved 'Last death'"); } catch (_) {} });
}

// ------------------------------------------------- chest / furnace / table ---
// Any window the bot opens (right-click on a chest, furnace, crafting table...) is mirrored to Manual Play.
const slimW = (i, idx) => (i ? { slot: idx, name: i.name, label: i.displayName || i.name, count: i.count, d: i.maxDurability ? Math.max(0, 1 - (i.durabilityUsed || 0) / i.maxDurability) : null } : null);
function windowSnap() {
  const w = bot && bot.currentWindow;
  if (!w) return null;
  return {
    id: w.id, type: String(w.type || ""), start: w.inventoryStart, end: w.inventoryEnd,
    slots: Array.from({ length: w.slots.length }, (_, i) => slimW(w.slots[i], i)),
    cursor: w.selectedItem ? slimW(w.selectedItem, -1) : null,
  };
}
const nearTable = () => { try { return bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 4.5 }); } catch (_) { return null; } };
async function windowOp(b) {
  if (!ready()) return fail("Bot is not connected");
  try {
    enterManual();
    const w = bot.currentWindow;
    if (b.op === "click") {
      if (!w) return fail("Nothing is open");
      const slot = Number(b.slot), mode = [0, 1, 2].includes(Number(b.mode)) ? Number(b.mode) : 0;
      if (!(Number.isInteger(slot) && (slot === -999 || (slot >= 0 && slot < w.slots.length)))) return fail("Bad slot");
      const btn = mode === 2 ? Math.max(0, Math.min(8, Number(b.button) || 0)) : Number(b.button) === 1 ? 1 : 0;
      await bot.clickWindow(slot, btn, mode);
    } else if (b.op === "close") {
      if (w) bot.closeWindow(w);
      await new Promise((r) => setTimeout(r, 120));
    } else if (b.op === "recipes") {
      const table = nearTable();
      const out = [];
      for (const key of Object.keys(bot.registry.recipes || {})) {
        const id = Number(key), item = bot.registry.items[id];
        if (!item) continue;
        let rs = [];
        try { rs = bot.recipesFor(id, null, 1, table || false); } catch (_) {}
        if (rs.length) out.push({ name: item.name, label: item.displayName || item.name, count: (rs[0].result && rs[0].result.count) || 1 });
      }
      out.sort((a, c) => a.label.localeCompare(c.label));
      return { ...ok("OK"), win: windowSnap(), recipes: out.slice(0, 200), table: !!table };
    } else if (b.op === "craft") {
      const item = bot.registry.itemsByName[String(b.name || "")];
      if (!item) return fail("Unknown item");
      const table = nearTable();
      const rs = bot.recipesFor(item.id, null, 1, table || false);
      if (!rs.length) return fail("Missing ingredients" + (table ? "" : " (some recipes need a crafting table nearby)"));
      let times = 1;
      if (b.all) {
        times = 64;
        for (const d of rs[0].delta || []) if (d.count < 0) times = Math.min(times, Math.floor(bot.inventory.count(d.id, d.metadata ?? null) / -d.count));
        times = Math.max(1, times);
      }
      const reopen = !!(w && /crafting/i.test(String(w.type)) && table);
      if (w) { bot.closeWindow(w); await new Promise((r) => setTimeout(r, 150)); }
      await bot.craft(rs[0], times, table || undefined);
      if (reopen) { await bot.activateBlock(table); await new Promise((r) => setTimeout(r, 450)); }
      return { ...ok(`Crafted ${item.displayName || item.name}`), win: windowSnap() };
    }
    return { ...ok("OK"), win: windowSnap() };
  } catch (e) {
    return { ...fail(e.message || "Window action failed"), win: windowSnap() };
  }
}

function chatModule(b) {
  addListener("chat", (username, message) => {
    if (username === b.username) return;
    try {
      if (config.discord.enabled && config.discord.events.chat)
        sendDiscordWebhook(`💬 **${username}**: ${message}`, 0x7289da);
      if (!config.chat.respond) return;
      if (/\b(hello|hi|hey)\b/i.test(message)) b.chat(`Hello, ${username}!`);
      // !tp used to work for anyone, which lets any player abuse an OP bot.
      if (
        config.chat["allow-tp"] &&
        config.chat.owners.map((o) => o.toLowerCase()).includes(username.toLowerCase()) &&
        message.startsWith("!tp ")
      ) {
        const target = message.split(/\s+/)[1];
        if (target && /^\w{1,16}$/.test(target)) b.chat(`/tp ${target}`);
      }
    } catch (e) {
      addLog("[Chat] Error:", e.message);
    }
  });
}

// Re-run modules after a live settings change.
function applyModules() {
  if (!ready()) return;
  teardownModules();
  initializeModules(false);
}

// ------------------------------------------------------ manual control ---
function enterManual(seconds) {
  const was = isManual();
  try { if (bot && bot.isSleeping) bot.wake().catch(() => {}); } catch (_) {}
  const s = seconds || config.dashboard["manual-timeout"] || 15;
  st.manualUntil = Date.now() + s * 1000;
  if (!was && bot && bot.pathfinder) try { bot.pathfinder.setGoal(null); } catch (_) {}
}

function control(name, state, latch = false) {
  if (!CONTROLS.includes(name)) return fail(`Unknown control: ${name}`);
  if (!ready()) return fail("Bot is not connected");
  const on = !!state;
  clearTimeout(heldTimers[name]);
  delete heldTimers[name];
  try {
    if (on && name !== "sneak" && name !== "sprint") enterManual();
    bot.setControlState(name, on);
    if (on && !latch) {
      heldTimers[name] = setTimeout(() => {
        delete heldTimers[name];
        if (ready()) bot.setControlState(name, false);
      }, 1500); // dead-man: client must keep re-sending while a key is held
    }
    st.lastActivity = Date.now();
    return ok(`${name} ${on ? "on" : "off"}`);
  } catch (e) {
    return fail(e.message);
  }
}

function walk(name, seconds = 1) {
  if (!["forward", "back", "left", "right"].includes(name)) return fail("Use forward/back/left/right");
  const s = Math.min(Math.max(Number(seconds) || 1, 0.1), 30);
  const r = control(name, true, true);
  if (!r.success) return r;
  heldTimers[name] = setTimeout(() => {
    delete heldTimers[name];
    if (ready()) bot.setControlState(name, false);
  }, s * 1000);
  return ok(`Walking ${name} for ${s}s`);
}

function jump() {
  if (!ready()) return fail("Bot is not connected");
  enterManual();
  bot.setControlState("jump", true);
  setTimeout(() => ready() && bot.setControlState("jump", false), 250);
  return ok("Jumped");
}

// Mineflayer yaw: 0 = north (-Z), +90deg = west (-X), 180deg = south (+Z), -90deg = east (+X)
const COMPASS = { north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2 };
function look({ dir, dyaw, dpitch, yaw, pitch }) {
  if (!ready()) return fail("Bot is not connected");
  const clamp = (v) => Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v));
  const rad = (d) => (Number(d) * Math.PI) / 180;
  let y = bot.entity.yaw;
  let p = bot.entity.pitch;
  if (dir && dir in COMPASS) y = COMPASS[dir];
  else if (dir === "up") p = clamp(rad(60));
  else if (dir === "down") p = clamp(rad(-60));
  else if (dir === "level") p = 0;
  else if (yaw !== undefined && pitch !== undefined) {
    y = rad(yaw);
    p = clamp(rad(pitch));
  } else {
    if (dyaw) y += rad(dyaw);
    if (dpitch) p = clamp(p + rad(dpitch));
  }
  enterManual();
  bot.look(y, p, true);
  return ok("Looking");
}

function goto(x, y, z) {
  if (!ready()) return fail("Bot is not connected");
  if (![x, y, z].every(Number.isFinite)) return fail("Coordinates must be numbers");
  enterManual(60);
  st.followTarget = null;
  bot.pathfinder.setMovements(defaultMove);
  bot.pathfinder.setGoal(new GoalBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
  return ok(`Walking to ${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)}`);
}

function follow(name) {
  if (!ready()) return fail("Bot is not connected");
  const p = bot.players[name];
  if (!p || !p.entity) return fail(`${name} is not nearby`);
  enterManual(600);
  st.followTarget = name;
  bot.pathfinder.setMovements(defaultMove);
  bot.pathfinder.setGoal(new GoalFollow(p.entity, 2), true);
  return ok(`Following ${name}`);
}

function stopAll() {
  releaseAllHeld();
  st.followTarget = null;
  if (bot) {
    try { bot.pathfinder.setGoal(null); } catch (_) {}
    if (typeof bot.clearControlStates === "function") try { bot.clearControlStates(); } catch (_) {}
  }
  return ok("Stopped moving");
}

function resumeAuto() {
  stopAll();
  st.manualUntil = 0;
  return ok("Automation resumed");
}

function selectHotbar(n) {
  if (!ready()) return fail("Bot is not connected");
  const slot = Number(n);
  if (!Number.isInteger(slot) || slot < 0 || slot > 8) return fail("Hotbar slot is 1-9");
  bot.setQuickBarSlot(slot);
  return ok(`Hotbar slot ${slot + 1}`);
}

function chat(message) {
  if (!ready()) return fail(bot ? "Bot is still connecting - try again in a moment" : "Bot is not running");
  const text = String(message).slice(0, 256);
  try {
    bot.chat(text);
    return ok(`Sent: ${text}`);
  } catch (e) {
    return fail(e.message);
  }
}

// ------------------------------------------------------- manual play API ---
// Keeps automation paused while somebody is playing in the dashboard.
function heartbeat() {
  if (!ready()) return fail("Bot is not connected");
  enterManual(30);
  return ok("manual");
}

// Walk in a world direction (dx = east+, dz = south+). Used by WASD / joystick.
const MOVE_STATES = ["forward", "back", "left", "right", "sprint"];
// rel = true: Minecraft style (W = where you are looking, A/D strafe, S back); the view is not turned.
function moveDir(dx, dz, sprint, rel) {
  if (!ready()) return fail("Bot is not connected");
  dx = Number(dx) || 0;
  dz = Number(dz) || 0;
  if (!dx && !dz) {
    clearTimeout(heldTimers.forward);
    delete heldTimers.forward;
    for (const s of MOVE_STATES) bot.setControlState(s, false);
    return ok("stopped");
  }
  if (rel) {
    enterManual(30);
    st.followTarget = null;
    try { bot.pathfinder.setGoal(null); } catch (_) {}
    bot.setControlState("forward", dz < -0.25);
    bot.setControlState("back", dz > 0.25);
    bot.setControlState("left", dx < -0.25);
    bot.setControlState("right", dx > 0.25);
    bot.setControlState("sprint", !!sprint && dz < -0.25);
    st.lastActivity = Date.now();
    clearTimeout(heldTimers.forward);
    heldTimers.forward = setTimeout(() => {
      delete heldTimers.forward;
      if (ready()) for (const s of MOVE_STATES) bot.setControlState(s, false);
    }, 900);
    return ok("moving");
  }
  for (const s of ["back", "left", "right"]) bot.setControlState(s, false);
  enterManual(30);
  st.followTarget = null;
  try { bot.pathfinder.setGoal(null); } catch (_) {}
  const yaw = Math.atan2(-dx, -dz);
  bot.look(yaw, 0, true);
  bot.setControlState("forward", true);
  bot.setControlState("sprint", !!sprint);
  st.lastActivity = Date.now();
  clearTimeout(heldTimers.forward);
  heldTimers.forward = setTimeout(() => {
    delete heldTimers.forward;
    if (ready()) { bot.setControlState("forward", false); bot.setControlState("sprint", false); }
  }, 900); // dead-man: client keeps re-sending while a key / the stick is held
  return ok("moving");
}

const AIR = new Set(["air", "cave_air", "void_air"]);

// Top-down block snapshot around the bot (what the Manual Play map draws).
// mode "surface": first solid block from above. mode "inside": only up to head height (caves, houses).
function nearbyEntities(r) {
  const me = bot.entity.position;
  const entities = [];
  for (const e of Object.values(bot.entities)) {
    if (!e || e === bot.entity || !e.position) continue;
    if (Math.abs(e.position.x - me.x) > r + 1 || Math.abs(e.position.z - me.z) > r + 1) continue;
    entities.push({
      id: e.id, type: e.type, kind: e.kind || "", name: e.username || e.displayName || e.name || "?",
      x: +e.position.x.toFixed(2), y: +e.position.y.toFixed(2), z: +e.position.z.toFixed(2),
      yaw: +(e.yaw || 0).toFixed(2),
    });
    if (entities.length >= 150) break;
  }
  return {
    me: { x: me.x, y: me.y, z: me.z, yaw: bot.entity.yaw, pitch: bot.entity.pitch },
    entities,
  };
}

let worldCache = { key: "", at: 0, data: null };
function getWorld(rIn, mode, light) {
  if (!ready() || !bot.entity) return fail("Bot is not connected");
  const r = Math.max(4, Math.min(28, parseInt(rIn, 10) || 16));
  const inside = mode === "inside";
  if (light) return { success: true, ...nearbyEntities(r) }; // cheap: only player + entities
  const base = bot.entity.position.floored();
  const key = `${r}|${inside}|${base.x},${base.y},${base.z}`;
  if (worldCache.key === key && Date.now() - worldCache.at < 400) return worldCache.data;

  const by = base.y;
  const minY = bot.game && Number.isFinite(bot.game.minY) ? bot.game.minY : -64;
  const top = inside ? by + 1 : by + 28;
  const bottom = Math.max(minY, by - (inside ? 12 : 48));
  const size = r * 2 + 1;
  const palette = [];
  const palIdx = new Map();
  const idxOf = (n) => {
    if (!palIdx.has(n)) { palIdx.set(n, palette.length); palette.push(n); }
    return palIdx.get(n);
  };
  const pal = new Array(size * size).fill(-1);
  const hs = new Array(size * size).fill(0);
  const ws = new Array(size * size).fill(0);
  const dc = new Array(size * size).fill(-1); // walk-through decoration on top (flower, grass, torch...)
  const lg = new Array(size * size).fill(0);  // 1 = a tree trunk is under this canopy

  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      const i = (dz + r) * size + (dx + r);
      let waterDepth = 0;
      let waterTop = 0;
      for (let y = top; y >= bottom; y--) {
        const blk = bot.blockAt(base.offset(dx, y - by, dz), false);
        if (!blk) break; // chunk not loaded
        const n = blk.name;
        if (AIR.has(n)) continue;
        if (n === "water" || n === "bubble_column") {
          if (!waterDepth) waterTop = y;
          waterDepth++;
          continue;
        }
        if (n === "lava") { pal[i] = idxOf(n); hs[i] = y; break; }
        if (blk.boundingBox === "empty") { if (dc[i] === -1 && !waterDepth) dc[i] = idxOf(n); continue; } // grass, flowers, torches...
        pal[i] = idxOf(n);
        hs[i] = waterDepth ? waterTop : y;
        ws[i] = waterDepth;
        if (n.endsWith("_leaves") && !waterDepth) {
          for (let yy = y - 1; yy >= Math.max(bottom, y - 14); yy--) {
            const b2 = bot.blockAt(base.offset(dx, yy - by, dz), false);
            if (!b2) break;
            if (/_log$|_wood$|_stem$/.test(b2.name)) { lg[i] = 1; break; }
            if (!AIR.has(b2.name) && !b2.name.endsWith("_leaves")) break;
          }
        }
        break;
      }
      if (pal[i] === -1 && waterDepth) { pal[i] = idxOf("water"); hs[i] = waterTop; ws[i] = waterDepth; }
    }
  }

  const data = {
    success: true, r, size, mode: inside ? "inside" : "surface",
    bx: base.x, by, bz: base.z,
    ...nearbyEntities(r),
    palette, pal, hs, ws, dc, lg,
  };
  worldCache = { key, at: Date.now(), data };
  return data;
}

function blockAtWorld(x, y, z) {
  const b0 = bot.entity.position.floored();
  const pt = b0.offset(Math.floor(x) - b0.x, Math.floor(y) - b0.y, Math.floor(z) - b0.z);
  return { pt, blk: bot.blockAt(pt) };
}

// kind: dig | place | use      (x, y, z = block coordinates)
async function interact(kind, x, y, z) {
  if (!ready()) return fail("Bot is not connected");
  if (![x, y, z].every(Number.isFinite)) return fail("Bad coordinates");
  try {
    const { pt, blk } = blockAtWorld(x, y, z);
    if (!blk || AIR.has(blk.name)) return fail("No block there");
    const center = pt.offset(0.5, 0.5, 0.5);
    if (bot.entity.position.distanceTo(center) > 5.5) return fail("Too far - walk closer first");
    enterManual();
    await bot.lookAt(center, true);
    if (kind === "dig") {
      if (!blk.diggable) return fail(`${blk.name} cannot be mined`);
      await bot.dig(blk);
      return ok(`Mined ${blk.name}`);
    }
    if (kind === "use") {
      await bot.activateBlock(blk);
      return ok(`Used ${blk.name}`);
    }
    if (kind === "place") {
      const up = new (bot.entity.position.constructor)(0, 1, 0);
      await bot.placeBlock(blk, up);
      return ok("Placed block");
    }
    return fail("Unknown action");
  } catch (e) {
    return fail(e.message || "Action failed");
  }
}

// Minecraft-style crosshair actions (3D view): "left" = hit the mob in front, else break the block;
// "right" = use the block (door, chest, table...) or place the held block against the face you look at.
const USABLE = /(door|chest|barrel|button|lever|crafting_table|furnace|smoker|blast_furnace|anvil|enchanting_table|_bed$|^bed|trapdoor|fence_gate|shulker_box|loom|cartography_table|grindstone|stonecutter|smithing_table|note_block|jukebox|dispenser|dropper|hopper|beacon|brewing_stand|lectern|composter)/;
const FACES = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
async function cursorAction(kind) {
  if (!ready()) return fail("Bot is not connected");
  try {
    enterManual();
    if (kind === "left") {
      const ent = bot.entityAtCursor ? bot.entityAtCursor(4) : null;
      if (ent && ent !== bot.entity) {
        bot.attack(ent);
        await new Promise((r) => setTimeout(r, 520)); // attack cooldown, like holding the button in Minecraft
        return ok(`Hit ${ent.username || ent.name || "mob"}`);
      }
      const blk = bot.blockAtCursor(5);
      if (!blk || AIR.has(blk.name)) return fail("Nothing in front of you");
      if (!blk.diggable) return fail(`${blk.name} cannot be mined`);
      await bot.dig(blk, "ignore");
      return ok(`Mined ${blk.name}`);
    }
    if (kind === "right") {
      const blk = bot.blockAtCursor(5);
      if (!blk) return fail("Nothing in front of you");
      if (USABLE.test(blk.name) && !bot.controlState.sneak) {
        await bot.activateBlock(blk);
        return ok(`Used ${blk.name}`);
      }
      if (!bot.heldItem) return fail("Nothing in your hand");
      const f = FACES[blk.face];
      if (!f) return fail("Can't place there");
      const V = bot.entity.position.constructor;
      await bot.placeBlock(blk, new V(f[0], f[1], f[2]));
      return ok("Placed block");
    }
    return fail("Unknown action");
  } catch (e) {
    return fail(e.message || "Action failed");
  }
}

function attackEntity(id) {
  if (!ready()) return fail("Bot is not connected");
  let e = id != null ? bot.entities[id] : null;
  if (!e) {
    // no id: hit the closest mob / player in reach
    let best = Infinity;
    for (const c of Object.values(bot.entities)) {
      if (!c || c === bot.entity || !c.position || !(c.type === "mob" || c.type === "hostile" || c.type === "animal" || c.type === "player")) continue;
      const d = bot.entity.position.distanceTo(c.position);
      if (d < best) { best = d; e = c; }
    }
  }
  if (!e || !e.position) return fail("Nothing to attack");
  if (bot.entity.position.distanceTo(e.position) > 4.5) return fail("Too far - walk closer first");
  enterManual();
  try {
    bot.lookAt(e.position.offset(0, (e.height || 1.6) * 0.8, 0), true);
    bot.attack(e);
    return ok(`Attacked ${e.username || e.name || "entity"}`);
  } catch (err) {
    return fail(err.message);
  }
}

// op: move {from,to} | drop {slot,all} | equip {slot} | eat {slot}
async function inventoryOp(b) {
  if (!ready()) return fail("Bot is not connected");
  const slot = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 45 ? n : -1; };
  try {
    if (b.op === "move") {
      const from = slot(b.from), to = slot(b.to);
      if (from < 0 || to < 0) return fail("Bad slot");
      if (from === to) return ok("Same slot");
      if (!bot.inventory.slots[from]) return fail("Empty slot"); // moving air would leave an item stuck on the cursor
      await bot.moveSlotItem(from, to);
      return ok("Moved");
    }
    if (b.op === "hotswap") {
      // vanilla "hover + number key": swaps any slot with a hotbar slot (works with empty slots too)
      const sl = slot(b.slot), n = Number(b.n);
      if (sl < 0 || !(n >= 0 && n <= 8)) return fail("Bad slot");
      await bot.clickWindow(sl, n, 2);
      return ok("Swapped");
    }
    if (b.op === "bestarmor") {
      const n = await wearBestArmor();
      return n ? ok(`Wearing ${n} better armor piece${n > 1 ? "s" : ""}`) : ok("Already wearing the best armor");
    }
    if (b.op === "sort") {
      // selection-sort the 27 main slots by item name, then biggest stack first
      const key = (it) => (it ? `${it.name}\u0000${String(1000 - it.count).padStart(4, "0")}` : "\uffff");
      for (let i = 9; i < 36; i++) {
        let min = i;
        for (let j = i + 1; j < 36; j++) if (key(bot.inventory.slots[j]) < key(bot.inventory.slots[min])) min = j;
        if (min !== i && key(bot.inventory.slots[min]) !== key(bot.inventory.slots[i])) await bot.moveSlotItem(min, i);
      }
      return ok("Inventory sorted");
    }
    const s = slot(b.slot);
    const item = s >= 0 ? bot.inventory.slots[s] : null;
    if (!item) return fail("Empty slot");
    if (b.op === "drop") {
      if (b.all) await bot.tossStack(item); else await bot.toss(item.type, item.metadata, 1);
      return ok(`Dropped ${item.displayName || item.name}`);
    }
    if (b.op === "equip") {
      await bot.equip(item, armorDest(item.name));
      return ok(`Equipped ${item.displayName || item.name}`);
    }
    if (b.op === "eat") {
      await bot.equip(item, "hand");
      await bot.consume();
      return ok("Ate");
    }
    return fail("Unknown inventory action");
  } catch (e) {
    return fail(e.message || "Inventory action failed");
  }
}

// ---------------------------------------------------------------- state ---
// Block under the crosshair - shown in the 3D view like the vanilla debug target.
function lookingAt() {
  try {
    if (!ready() || !isManual() || !bot.blockAtCursor) return null;
    const b = bot.blockAtCursor(5);
    return b && !AIR.has(b.name) ? b.name : null;
  } catch (_) { return null; }
}

function getState() {
  const now = Date.now();
  let status = "offline";
  if (st.connected) status = "online";
  else if (isReconnecting) status = "reconnecting";
  else if (st.connecting) status = "connecting";
  else if (!running) status = "stopped";

  const s = {
    status,
    running,
    connected: st.connected,
    uptime: st.connected ? Math.floor((now - st.connectedAt) / 1000) : 0,
    processUptime: Math.floor((now - st.startedAt) / 1000),
    reconnectAttempts: st.reconnectAttempts,
    nextCycleIn: st.cycleAt ? Math.max(0, Math.ceil((st.cycleAt - now) / 1000)) : 0,
    nextReconnectIn: st.nextReconnectAt ? Math.max(0, Math.ceil((st.nextReconnectAt - now) / 1000)) : 0,
    lastActivity: st.lastActivity,
    lastKick: st.lastKick,
    server: { host: cfg.serverHost(), port: cfg.serverPort(), version: bot && bot.version ? bot.version : config.server.version || "auto" },
    username: cfg.botUsername(),
    manual: isManual() ? Math.ceil((st.manualUntil - now) / 1000) : 0,
    follow: st.followTarget,
    viewer: viewer3d.status(),
    farm: farmState(),
    target: lookingAt(),
    sleeping: !!(bot && bot.isSleeping),
    window: (() => { const w = bot && st.connected && bot.currentWindow; return w ? { id: w.id, type: String(w.type || "") } : null; })(),
    memoryMB: Math.round((process.memoryUsage().heapUsed / 1048576) * 10) / 10,
    errorCount: st.errors.length,
    history: st.history.slice(-25),
    errors: st.errors.slice(-5),
    controls: {},
    vitals: null,
    position: null,
    players: [],
    inventory: [],
    slots: [],
    hotbar: [],
    heldSlot: 0,
  };

  if (bot && st.connected) {
    try {
      const e = bot.entity;
      if (e && e.position) {
        s.position = { x: e.position.x, y: e.position.y, z: e.position.z, yaw: e.yaw, pitch: e.pitch };
      }
      s.vitals = {
        health: bot.health,
        food: bot.food,
        saturation: bot.foodSaturation,
        level: bot.experience ? bot.experience.level : 0,
        xp: bot.experience ? bot.experience.progress : 0,
        gameMode: bot.game ? bot.game.gameMode : null,
        dimension: bot.game ? bot.game.dimension : null,
        timeOfDay: bot.time ? bot.time.timeOfDay : null,
        raining: !!bot.isRaining,
        ping: bot.player ? bot.player.ping : null,
      };
      for (const c of CONTROLS) s.controls[c] = !!(bot.controlState && bot.controlState[c]);
      s.players = Object.values(bot.players || {}).map((p) => ({
        name: p.username,
        ping: p.ping,
        self: p.username === bot.username,
      }));
      s.heldSlot = bot.quickBarSlot || 0;
      const slim = (i) => (i ? { slot: i.slot, name: i.name, label: i.displayName || i.name, count: i.count, d: i.maxDurability ? Math.max(0, 1 - (i.durabilityUsed || 0) / i.maxDurability) : null } : null);
      s.inventory = bot.inventory.items().map(slim);
      const hs = bot.inventory.hotbarStart || 36;
      s.hotbar = Array.from({ length: 9 }, (_, i) => slim(bot.inventory.slots[hs + i]));
      s.slots = Array.from({ length: 46 }, (_, i) => slim(bot.inventory.slots[i]));
    } catch (e) {
      /* partial state is fine */
    }
  }
  return s;
}

function getPlayers() {
  return getState().players;
}

// -------------------------------------------------------------- discord ---
let lastDiscordSend = 0;
function sendDiscordWebhook(content, color = 0x0099ff) {
  const d = config.discord;
  if (!d.enabled || !d.webhookUrl) return;
  const now = Date.now();
  if (now - lastDiscordSend < 5000) return addLog("[Discord] Rate limited - skipping webhook");
  lastDiscordSend = now;
  try {
    const url = new URL(d.webhookUrl);
    const payload = JSON.stringify({
      username: config.name,
      embeds: [
        {
          description: content,
          color,
          timestamp: new Date().toISOString(),
          footer: { text: "Bot_of_Danilabs" },
        },
      ],
    });
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) },
      },
      (res) => res.resume(),
    );
    req.on("error", (e) => addLog(`[Discord] Error sending webhook: ${e.message}`));
    req.write(payload);
    req.end();
  } catch (e) {
    addLog(`[Discord] Bad webhook: ${e.message}`);
  }
}

module.exports = {
  start, stop, restart, crashRecover, applyModules,
  control, walk, jump, look, goto, follow, stopAll, resumeAuto, selectHotbar, eatNow, chat,
  heartbeat, moveDir, getWorld, interact, cursorAction, windowOp, waypointOp, farmOp, wpList, attackEntity, inventoryOp,
  getState, getPlayers, CONTROLS,
  isRunning: () => running,
  isBusy: () => isReconnecting,
};

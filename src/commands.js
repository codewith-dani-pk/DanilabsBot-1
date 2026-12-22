"use strict";
// Bot_of_Danilabs - console command parser.
//   .command   -> handled by the dashboard/bot itself
//   /command   -> sent to the Minecraft server as-is (a few legacy ones are local)
//   anything else -> normal chat

const bm = require("./botManager");
const { addLog } = require("./logger");

const COMMANDS = [
  { name: ".help", desc: "Show every dashboard command", type: "local" },
  { name: ".status", desc: "Connection status, uptime, reconnects", type: "local" },
  { name: ".pos", desc: "Bot coordinates", type: "local" },
  { name: ".players", desc: "Who is online", type: "local" },
  { name: ".inv", desc: "List inventory", type: "local" },
  { name: ".jump", desc: "Jump once", type: "local" },
  { name: ".sneak", desc: "Toggle sneak  [on|off]", type: "local" },
  { name: ".sprint", desc: "Toggle sprint  [on|off]", type: "local" },
  { name: ".walk", desc: "Walk  <forward|back|left|right> [seconds]", type: "local" },
  { name: ".look", desc: "Look  <north|south|east|west|up|down|level>", type: "local" },
  { name: ".goto", desc: "Pathfind to  <x> <y> <z>", type: "local" },
  { name: ".follow", desc: "Follow a nearby player  <name>", type: "local" },
  { name: ".stop", desc: "Stop moving / following", type: "local" },
  { name: ".auto", desc: "Resume automation (leave manual mode)", type: "local" },
  { name: ".hotbar", desc: "Select hotbar slot  <1-9>", type: "local" },
  { name: ".eat", desc: "Eat food now", type: "local" },
  { name: ".say", desc: "Send chat message  <text>", type: "local" },
  { name: ".reconnect", desc: "Restart the bot connection", type: "local" },
  { name: "/list", desc: "Server: list players", type: "server" },
  { name: "/tp", desc: "Server: teleport  <player>", type: "server" },
  { name: "/gamemode", desc: "Server: change gamemode", type: "server" },
  { name: "/time set day", desc: "Server: set time", type: "server" },
  { name: "/home", desc: "Server: go home (if the plugin exists)", type: "server" },
  { name: "/spawn", desc: "Server: go to spawn", type: "server" },
];

const done = (msg, success = true) => ({ success, msg });

function run(raw) {
  const input = String(raw || "").trim();
  if (!input) return done("Empty command.", false);
  addLog(`[Console] > ${input}`);

  // legacy aliases from the original bot
  const legacy = { "/help": ".help", "/pos": ".pos", "/coords": ".pos", "/status": ".status" };
  const line = legacy[input.toLowerCase()] || input;

  if (line.startsWith(".")) return runLocal(line);
  return bm.chat(line);
}

function runLocal(line) {
  const [cmd, ...args] = line.slice(1).split(/\s+/);
  const state = () => bm.getState();
  const flag = (v) => (v === "on" ? true : v === "off" ? false : undefined);

  switch (cmd.toLowerCase()) {
    case "help":
      return done(
        ["Dashboard commands (prefix with .):"]
          .concat(COMMANDS.filter((c) => c.type === "local").map((c) => `  ${c.name.padEnd(11)} ${c.desc}`))
          .concat(["", "  /anything    sent to the server as a command", "  plain text   sent as chat"])
          .join("\n"),
      );
    case "status": {
      const s = state();
      return done(`Status: ${s.status} | Uptime: ${s.uptime}s | Reconnects: ${s.reconnectAttempts} | Mode: ${s.manual ? "manual " + s.manual + "s" : "auto"}`);
    }
    case "pos": {
      const p = state().position;
      return p
        ? done(`Position: X=${Math.floor(p.x)} Y=${Math.floor(p.y)} Z=${Math.floor(p.z)}`)
        : done("Position unavailable (bot not spawned).", false);
    }
    case "players": {
      const pl = state().players;
      return done(pl.length ? `Online (${pl.length}): ${pl.map((p) => p.name).join(", ")}` : "No player data.", !!pl.length);
    }
    case "inv": {
      const inv = state().inventory;
      return done(inv.length ? inv.map((i) => `${i.count}x ${i.label}`).join(", ") : "Inventory is empty.");
    }
    case "jump":
      return bm.jump();
    case "sneak":
    case "sprint": {
      const cur = state().controls[cmd.toLowerCase()];
      const want = flag(args[0]);
      return bm.control(cmd.toLowerCase(), want === undefined ? !cur : want, true);
    }
    case "walk":
      return bm.walk((args[0] || "forward").toLowerCase(), args[1]);
    case "look":
      if (args.length === 2 && args.every((a) => !isNaN(a))) return bm.look({ yaw: +args[0], pitch: +args[1] });
      return bm.look({ dir: (args[0] || "").toLowerCase() });
    case "goto":
      return bm.goto(+args[0], +args[1], +args[2]);
    case "follow":
      return args[0] ? bm.follow(args[0]) : done("Usage: .follow <player>", false);
    case "stop":
      return bm.stopAll();
    case "auto":
      return bm.resumeAuto();
    case "hotbar":
      return bm.selectHotbar(Number(args[0]) - 1);
    case "eat":
      return bm.eatNow();
    case "say":
      return args.length ? bm.chat(args.join(" ")) : done("Usage: .say <message>", false);
    case "reconnect":
      return bm.restart();
    default:
      return done(`Unknown command ".${cmd}" - try .help`, false);
  }
}

module.exports = { run, COMMANDS };

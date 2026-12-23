/* Bot_of_Danilabs dashboard – made by Danilabs */
(() => {
  "use strict";

  /* ------------------------------------------------------------ helpers */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  };
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
    }
    kids.flat().forEach((c) => el.append(c instanceof Node ? c : document.createTextNode(c ?? "")));
    return el;
  };
  const fmtUp = (s) => {
    s = Math.max(0, Math.floor(s));
    const d = Math.floor(s / 86400), hr = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (d) return `${d}d ${hr}h ${m}m`;
    if (hr) return `${hr}h ${m}m ${sec}s`;
    if (m) return `${m}m ${sec}s`;
    return `${sec}s`;
  };
  const pad2 = (n) => String(n).padStart(2, "0");
  const clock = (ts) => { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };

  function toast(msg, kind = "info") {
    const t = h("div", { class: `toast ${kind}`, role: "status" }, msg);
    $("#toasts").append(t);
    setTimeout(() => t.remove(), kind === "err" ? 5000 : 2800);
  }

  async function api(path, body) {
    try {
      const r = await fetch(path, body === undefined ? {} : {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = await r.json();
      if (r.status === 401 && j && j.login) { location.replace("/login.html"); }
      return j;
    } catch (e) {
      return { success: false, msg: "Cannot reach the bot server" };
    }
  }
  const result = (r, okMsg) => { if (r && r.success) okMsg && toast(okMsg || r.msg, "ok"); else toast((r && r.msg) || "Failed", "err"); return r; };

  /* -------------------------------------------------------------- state */
  let S = null;            // latest bot state
  let settings = null;     // latest settings (secrets stripped)
  let COMMANDS = [];

  /* ---------------------------------------------------------- rendering */
  const setText = (id, v) => { const el = document.getElementById(id); if (el && el.textContent !== String(v)) el.textContent = v; };
  const FACE = ["N", "NW", "W", "SW", "S", "SE", "E", "NE"]; // mineflayer yaw: 0 = north, 90deg = west
  const LABEL = { unavailable: "Not available here", online: "Connected", connecting: "Connecting…", reconnecting: "Reconnecting", stopped: "Stopped", offline: "Disconnected" };
  let lastInv = "", lastPlayers = "";

  function renderFarm(F) {
    if (!F) return;
    const on = F.enabled && F.spot;
    setText("fm-state", on ? "on" : "off");
    setText("fm-info", F.spot ? `Spot ${F.spot.x}, ${F.spot.y}, ${F.spot.z} · ${on ? (F.status || "…") : "stopped"} · mined this session: ${F.mined}` : "No spot saved yet.");
    const t = $("#fm-toggle"); t.textContent = on ? "Stop" : "Start"; t.disabled = !F.spot;
    $("#fm-clear").disabled = !F.spot;
  }
  function renderState() {
    if (!S) return;
    window.dispatchEvent(new CustomEvent("bot-state", { detail: S }));
    const st = S.status;
    renderFarm(S.farm);
    setText("lc-name", S.username || "Bot");
    setText("lc-sub", `${S.server.host}:${S.server.port} · ${S.server.version || "auto"}`);
    const lcs = $("#lc-state"); lcs.dataset.s = S.status; setText("lc-state", S.status === "reconnecting" ? `Reconnecting ${S.nextReconnectIn}s` : LABEL[S.status] || S.status);
    const label = st === "reconnecting" ? `Reconnecting in ${S.nextReconnectIn}s` : LABEL[st] || st;
    $("#top-pill").dataset.s = st;
    setText("top-pill-t", label);
    $("#hero").dataset.s = st;
    setText("st-label", label);
    let detail = "Waiting for the bot";
    if (st === "online") detail = `Playing as ${S.username}`;
    else if (st === "stopped") detail = "Press Start to connect";
    else if (S.lastKick) detail = "Kicked: " + S.lastKick.text.slice(0, 80);
    else if (st === "connecting") detail = "Joining the server – can take up to 2 min on Aternos";
    setText("st-detail", detail);
    setText("st-uptime", st === "online" ? fmtUp(S.uptime) : "—");
    setText("st-mode", !S.connected ? "—" : S.follow ? `Following ${S.follow}` : S.manual ? `Manual (${S.manual}s)` : "Automatic");
    setText("st-server", `${S.server.host}:${S.server.port}`);
    setText("st-version", S.server.version || "auto");
    setText("st-ping", S.vitals && S.vitals.ping != null ? S.vitals.ping + " ms" : "—");
    setText("st-reco", S.reconnectAttempts);

    // vitals
    const v = S.vitals, p = S.position;
    const pct = (n, max) => (v && n != null ? Math.max(0, Math.min(100, (n / max) * 100)) : 0) + "%";
    $("#bar-hp").style.width = pct(v && v.health, 20);
    $("#bar-food").style.width = pct(v && v.food, 20);
    $("#bar-xp").style.width = pct(v && v.xp, 1);
    setText("v-hp", v ? `${Math.ceil(v.health)} / 20` : "—");
    setText("v-food", v ? `${v.food} / 20` : "—");
    setText("v-xp", v ? `Lv ${v.level}` : "—");
    setText("c-x", p ? Math.floor(p.x) : "—");
    setText("c-y", p ? Math.floor(p.y) : "—");
    setText("c-z", p ? Math.floor(p.z) : "—");
    if (p) {
      const deg = (((p.yaw * 180) / Math.PI) % 360 + 360) % 360;
      setText("v-face", FACE[Math.round(deg / 45) % 8]);
    } else setText("v-face", "—");
    setText("v-gm", v && v.gameMode ? v.gameMode : "—");
    setText("v-dim", v && v.dimension ? String(v.dimension).replace("minecraft:", "") : "—");
    if (v && v.timeOfDay != null) {
      const hr = (v.timeOfDay / 1000 + 6) % 24;
      setText("v-time", `${pad2(Math.floor(hr))}:${pad2(Math.floor((hr % 1) * 60))}${v.raining ? " · rain" : ""}`);
    } else setText("v-time", "—");

    // control pad reflects the server's truth
    const c = S.controls || {};
    $$("[data-hold]").forEach((b) => b.classList.toggle("on", !!c[b.dataset.hold] || held.has(b.dataset.hold)));
    $$("[data-latch]").forEach((b) => { const on = !!c[b.dataset.latch]; b.setAttribute("aria-pressed", on); b.classList.toggle("on", on); });
    const mb = $("#manual-bar");
    mb.classList.toggle("on", !!(S.manual || S.follow));
    mb.firstChild.textContent = S.follow ? `Following ${S.follow}. ` : S.manual ? `Manual mode – automation paused for ${S.manual}s. ` : "Auto mode – automation is driving the bot. ";
    $("#btn-resume").hidden = !(S.manual || S.follow);

    // players
    const plKey = JSON.stringify(S.players);
    if (plKey !== lastPlayers) {
      lastPlayers = plKey;
      setText("pl-count", S.players.length);
      const ul = $("#pl-list");
      ul.replaceChildren(...(S.players.length ? S.players.map((pl) => h("li", {},
        h("span", {}, pl.name, pl.self ? h("small", { class: "muted" }, "  (bot)") : ""),
        pl.self ? h("small", { class: "muted" }, pl.ping != null ? pl.ping + "ms" : "") :
          h("span", {}, h("button", { class: "btn sm ghost", onclick: () => sendCommand(`.follow ${pl.name}`) }, "Follow"),
            h("button", { class: "btn sm ghost", onclick: () => { const i = $("#c-input"); i.value = `/msg ${pl.name} `; i.focus(); setTab("console"); } }, "Msg")),
      )) : [h("li", { class: "muted" }, S.connected ? "Nobody else online" : "Not connected")]));
    }

    // inventory
    const invKey = JSON.stringify([S.inventory, S.hotbar, S.heldSlot]);
    if (invKey !== lastInv) {
      lastInv = invKey;
      const mkSlots = () => Array.from({ length: 9 }, (_, i) => {
        const it = S.hotbar[i];
        return h("button", { class: "slot" + (S.heldSlot === i ? " sel" : ""), "data-n": i + 1, title: it ? `${it.label} ×${it.count}` : "Empty",
          "aria-label": `Hotbar slot ${i + 1}${it ? ": " + it.label : ""}`, onclick: () => api("/api/control", { action: "hotbar", slot: i }) },
          it ? it.name.split("_").slice(-2).map((w) => w[0]).join("").toUpperCase() : "", it && it.count > 1 ? h("em", {}, it.count) : "");
      });
      $("#hotbar").replaceChildren(...mkSlots());
      $("#hotbar-mini").replaceChildren(...mkSlots());
      $("#inv-list").replaceChildren(...(S.inventory.length ? S.inventory.map((it) => h("li", {}, h("span", {}, it.label), h("b", {}, "×" + it.count)))
        : [h("li", { class: "muted" }, S.connected ? "Inventory is empty" : "Not connected")]));
    }

    // system
    setText("y-mem", S.memoryMB + " MB");
    setText("y-up", fmtUp(S.processUptime));
    setText("y-err", S.errorCount);
    const ev = $("#y-errs");
    const eKey = JSON.stringify(S.errors);
    if (ev.dataset.k !== eKey) {
      ev.dataset.k = eKey;
      ev.replaceChildren(...S.errors.map((e) => h("li", {}, `${clock(e.time)} ${e.message}`.slice(0, 160))));
    }
  }

  /* ------------------------------------------------------------ console */
  const MAXLINES = 600;
  const entries = [];
  let filter = "all";
  let query = "";
  const logEl = () => $("#c-log");

  const matches = (e) => {
    if (filter === "chat" && e.src !== "chat") return false;
    if (filter === "log" && e.src !== "log") return false;
    if (filter === "err" && !(e.src === "log" && (e.cls === "error" || e.cls === "warn"))) return false;
    return !query || e.text.toLowerCase().includes(query);
  };
  const lineEl = (e) => {
    const body = h("span", {});
    const m = e.src === "chat" && /^<([^>]+)>\s?([\s\S]*)$/.exec(e.text);
    if (m) body.append(h("span", { class: "who" }, `<${m[1]}> `), m[2]); else body.append(e.text);
    return h("div", { class: `ln ${e.cls}` }, h("time", {}, clock(e.ts)), body);
  };
  let autoScroll = true;
  function paintAll() {
    const el = logEl();
    const list = entries.filter(matches).slice(-MAXLINES);
    el.replaceChildren(...(list.length ? list.map(lineEl) : [h("div", { class: "c-empty" }, "Nothing here yet")]));
    stick();
  }
  function stick() { if (autoScroll) logEl().scrollTop = logEl().scrollHeight; }
  let actQueued = false;
  function renderActivity() {
    actQueued = false;
    const el = document.getElementById("st-activity"); if (!el) return;
    const pick = entries.filter((e) => e.src === "chat" || ["control", "success", "warn", "error"].includes(e.cls)).slice(-5).reverse();
    el.replaceChildren(...(pick.length ? pick.map((e) => h("li", { class: e.cls }, h("time", {}, clock(e.ts)), h("span", {}, e.text))) : [h("li", { class: "muted" }, "Nothing yet")]));
  }
  function pushEntry(e) {
    entries.push(e);
    if (!actQueued) { actQueued = true; requestAnimationFrame(renderActivity); }
    if (entries.length > MAXLINES * 2) entries.splice(0, entries.length - MAXLINES);
    if (!matches(e)) return;
    const el = logEl();
    const empty = $(".c-empty", el);
    if (empty) empty.remove();
    el.append(lineEl(e));
    while (el.childElementCount > MAXLINES) el.firstChild.remove();
    stick();
  }
  const fromLog = (l) => ({ src: "log", cls: l.level, ts: l.ts, text: l.text, id: l.id });
  const fromChat = (c) => ({ src: "chat", cls: c.kind === "chat" ? "chat" : "system", ts: c.ts, text: c.text, id: c.id });
  const localLine = (text, cls = "control") => pushEntry({ src: "log", cls, ts: Date.now(), text });

  $$(".seg button").forEach((b) => b.addEventListener("click", () => {
    filter = b.dataset.filter;
    $$(".seg button").forEach((x) => x.setAttribute("aria-selected", x === b));
    paintAll();
  }));
  $("#c-search").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); paintAll(); });
  $("#c-auto").addEventListener("change", (e) => { autoScroll = e.target.checked; stick(); });
  $("#c-clear").addEventListener("click", () => { entries.length = 0; paintAll(); api("/api/logs/clear", {}); });
  $("#c-save").addEventListener("click", () => {
    const txt = entries.map((e) => `[${clock(e.ts)}] ${e.text}`).join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/plain" })), download: `bot-of-danilabs-${Date.now()}.log` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  logEl().addEventListener("scroll", () => {
    const el = logEl();
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (atBottom !== autoScroll) { autoScroll = atBottom; $("#c-auto").checked = atBottom; }
  });

  /* commands, history, suggestions, quick buttons */
  const input = $("#c-input");
  let history = store.get("danilabs.history", []);
  let hIdx = -1;
  let sgIdx = -1;
  let chips = store.get("danilabs.chips", [".pos", ".players", ".inv", ".jump", ".status", ".auto"]);

  async function sendCommand(cmd) {
    cmd = cmd.trim();
    if (!cmd) return;
    if (history[history.length - 1] !== cmd) history.push(cmd);
    history = history.slice(-50);
    store.set("danilabs.history", history);
    hIdx = -1;
    const r = await api("/api/command", { command: cmd });
    if (r.msg && !String(r.msg).startsWith("Sent:")) r.msg.split("\n").forEach((l) => localLine(l, r.success ? "info" : "error"));
    else if (!r.success) toast(r.msg || "Failed", "err");
  }

  function renderChips() {
    $("#chips").replaceChildren(...chips.map((c, i) => h("span", { class: "chip" },
      h("span", { onclick: () => sendCommand(c), title: `Send ${c}`, role: "button", tabindex: 0,
        onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sendCommand(c); } } }, c),
      h("button", { "aria-label": `Remove ${c}`, title: "Remove", onclick: () => { chips.splice(i, 1); store.set("danilabs.chips", chips); renderChips(); } }, "×"))));
  }
  $("#c-star").addEventListener("click", () => {
    const v = input.value.trim();
    if (!v) return toast("Type a command first, then press ☆ to save it", "info");
    if (!chips.includes(v)) { chips.push(v); store.set("danilabs.chips", chips); renderChips(); toast("Saved quick button", "ok"); }
  });

  const sg = $("#suggest");
  function hideSuggest() { sg.hidden = true; sg.replaceChildren(); sgIdx = -1; }
  function showSuggest() {
    const v = input.value.toLowerCase();
    if (!(v.startsWith(".") || v.startsWith("/")) || !v) return hideSuggest();
    const list = COMMANDS.filter((c) => c.name.startsWith(v) && c.name !== v.trim()).slice(0, 8);
    if (!list.length) return hideSuggest();
    sg.replaceChildren(...list.map((c) => h("div", { class: "sg", role: "option", onmousedown: (e) => { e.preventDefault(); input.value = c.name + " "; hideSuggest(); input.focus(); } },
      h("b", {}, c.name), h("span", {}, c.desc))));
    sgIdx = -1; sg.hidden = false;
  }
  function moveSg(d) {
    const items = $$(".sg", sg);
    sgIdx = Math.max(0, Math.min(items.length - 1, sgIdx + d));
    items.forEach((el, i) => el.classList.toggle("act", i === sgIdx));
  }
  input.addEventListener("input", showSuggest);
  input.addEventListener("blur", () => setTimeout(hideSuggest, 120));
  input.addEventListener("keydown", (e) => {
    const open = !sg.hidden;
    if (e.key === "ArrowDown" && open) { e.preventDefault(); moveSg(1); }
    else if (e.key === "ArrowUp" && open) { e.preventDefault(); moveSg(-1); }
    else if ((e.key === "Tab" || (e.key === "Enter" && sgIdx >= 0)) && open) {
      e.preventDefault();
      const pick = $$(".sg", sg)[Math.max(0, sgIdx)];
      if (pick) { input.value = $("b", pick).textContent + " "; hideSuggest(); }
    } else if (e.key === "Escape") hideSuggest();
    else if (e.key === "ArrowUp" && history.length) {
      e.preventDefault();
      hIdx = hIdx < 0 ? history.length - 1 : Math.max(0, hIdx - 1);
      input.value = history[hIdx];
    } else if (e.key === "ArrowDown" && hIdx >= 0) {
      e.preventDefault();
      hIdx++;
      if (hIdx >= history.length) { hIdx = -1; input.value = ""; } else input.value = history[hIdx];
    }
  });
  $("#c-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value;
    input.value = "";
    hideSuggest();
    sendCommand(v);
  });

  /* ---------------------------------------------------------- control pad */
  const held = new Set();
  const timers = {};
  const sendHold = (name, on, latch) => api("/api/control", { control: name, state: on, latch: !!latch });

  function press(name) {
    if (held.has(name)) return;
    held.add(name);
    sendHold(name, true);
    timers[name] = setInterval(() => sendHold(name, true), 600); // dead-man refresh
    renderState();
  }
  function release(name) {
    if (!held.has(name)) return;
    held.delete(name);
    clearInterval(timers[name]);
    sendHold(name, false);
    renderState();
  }
  $$("[data-hold]").forEach((b) => {
    const n = b.dataset.hold;
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); press(n); });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((ev) => b.addEventListener(ev, () => release(n)));
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    b.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); press(n); } });
    b.addEventListener("keyup", (e) => { if (e.key === "Enter" || e.key === " ") release(n); });
  });
  $$("[data-latch]").forEach((b) => b.addEventListener("click", async () => {
    const n = b.dataset.latch;
    const on = !(S && S.controls && S.controls[n]);
    const r = await sendHold(n, on, true);
    if (!r.success) toast(r.msg, "err");
  }));
  $("#btn-halt").addEventListener("click", async () => result(await api("/api/control", { action: "stop" })));
  $("#btn-resume").addEventListener("click", async () => result(await api("/api/control", { action: "resume" }), "Automation resumed"));
  $$("[data-look]").forEach((b) => b.addEventListener("click", async () => {
    const r = await api("/api/control", { action: "look", ...JSON.parse(b.dataset.look) });
    if (!r.success) toast(r.msg, "err");
  }));
  $("#goto-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    result(await api("/api/control", { action: "goto", x: +$("#g-x").value, y: +$("#g-y").value, z: +$("#g-z").value }), "Walking…");
  });
  $("#g-here").addEventListener("click", () => {
    if (!S || !S.position) return toast("Bot position unknown", "err");
    $("#g-x").value = Math.floor(S.position.x); $("#g-y").value = Math.floor(S.position.y); $("#g-z").value = Math.floor(S.position.z);
  });
  $("#btn-eat").addEventListener("click", async () => result(await api("/api/control", { action: "eat" })));

  // keyboard controls (opt-in, never while typing, never with Ctrl/Cmd/Alt)
  const kbd = $("#kbd-toggle");
  kbd.checked = store.get("danilabs.kbd", false);
  kbd.addEventListener("change", () => { store.set("danilabs.kbd", kbd.checked); toast(kbd.checked ? "Keyboard controls on" : "Keyboard controls off", "info"); });
  const KEYS = { KeyW: "forward", KeyA: "left", KeyS: "back", KeyD: "right", Space: "jump" };
  const typing = () => { const t = document.activeElement; return t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || (t && t.isContentEditable); };
  addEventListener("keydown", (e) => {
    if (!kbd.checked || typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (KEYS[e.code]) { e.preventDefault(); if (!e.repeat) press(KEYS[e.code]); }
    else if (e.key === "Shift" && !e.repeat) { held.add("sneak"); sendHold("sneak", true, true); }
    else if (e.code === "KeyQ" && !e.repeat) $('[data-latch="sprint"]').click();
    else if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const m = { ArrowLeft: { dyaw: 15 }, ArrowRight: { dyaw: -15 }, ArrowUp: { dpitch: 10 }, ArrowDown: { dpitch: -10 } }[e.key];
      api("/api/control", { action: "look", ...m });
    }
  });
  addEventListener("keyup", (e) => {
    if (KEYS[e.code]) release(KEYS[e.code]);
    else if (e.key === "Shift" && held.has("sneak")) { held.delete("sneak"); sendHold("sneak", false, true); }
  });
  addEventListener("blur", () => { [...held].forEach((n) => (n === "sneak" ? (held.delete(n), sendHold(n, false, true)) : release(n))); });

  /* ------------------------------------------------------ start / stop */
  $("#lc-start").addEventListener("click", async () => result(await api("/api/start", {}), "Starting bot…"));
  $("#lc-stop").addEventListener("click", async () => result(await api("/api/stop", {}), "Bot stopped"));
  $("#lc-restart").addEventListener("click", async () => result(await api("/api/restart", {}), "Restarting…"));
  $$(".chip-t input[data-p]").forEach((el) => el.addEventListener("change", () => saveSettings({ [el.dataset.p]: el.checked })));
  $("#btn-start").addEventListener("click", async () => result(await api("/api/start", {}), "Starting bot…"));
  $("#btn-stop").addEventListener("click", async () => result(await api("/api/stop", {}), "Bot stopped"));
  $("#btn-restart").addEventListener("click", async () => result(await api("/api/restart", {}), "Restarting…"));

  /* ----------------------------------------------------------- settings */
  const get = (o, p) => p.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
  const SWITCHES = [
    { g: "Keep-alive", items: [
      { p: "utils.anti-afk.enabled", t: "Anti-AFK", d: "Arm swings, hotbar changes, short walks" },
      { p: "utils.anti-afk.sneak", t: "Hold sneak", d: "Applied on the next reconnect" },
      { p: "utils.auto-reconnect", t: "Auto-reconnect", d: "Rejoin after a kick or disconnect" },
      { p: "utils.auto-disconnect.enabled", t: "Auto-disconnect", d: "The bot leaves the server by itself, then joins again. Not while you play by hand", num: { p: "utils.auto-disconnect.every", min: 1, max: 1440, unit: "min online" } },
      { p: "utils.auto-disconnect.rejoin", t: "Rejoin after", d: "How long the bot stays out before joining again (60 = 1 minute)", num: { p: "utils.auto-disconnect.rejoin", min: 5, max: 3600, unit: "sec", only: true } },
    ] },
    { g: "Movement", items: [
      { p: "movement.enabled", t: "Movement (master)", d: "Turns all movement below on/off" },
      { p: "movement.circle-walk.enabled", t: "Circle walk", d: "Wander around its position", num: { p: "movement.circle-walk.radius", min: 1, max: 32, unit: "blocks" } },
      { p: "movement.look-around.enabled", t: "Look around", d: "Random head turns", num: { p: "movement.look-around.interval", min: 500, max: 60000, unit: "ms" } },
      { p: "movement.random-jump.enabled", t: "Random jump", d: "Only used when circle walk is off", num: { p: "movement.random-jump.interval", min: 1000, max: 120000, unit: "ms" } },
    ] },
    { g: "Combat & safety", items: [
      { p: "modules.combat", t: "Fight mobs", d: "Attacks hostile mobs within 4 blocks" },
      { p: "combat.auto-eat", t: "Auto-eat", d: "Eats food from the inventory when hunger drops below 14" },
      { p: "auto.sleep", t: "Sleep at night", d: "Walks to the nearest bed (within 48 blocks) and sleeps until morning. Skipped while you play by hand" },
      { p: "auto.armor", t: "Auto-armor", d: "Wears the best armor found in the inventory" },
      { p: "auto.jump", t: "Auto-jump", d: "While you walk by hand, hops up one-block steps" },
      { p: "auto.collect", t: "Auto-collect drops", d: "Walks to dropped items nearby when idle" },
      { p: "auto.flee", t: "Auto-flee", d: "Runs away from mobs at 3 hearts or less" },
      { p: "auto.watch", t: "Position monitor", d: "Logs teleports and sudden jumps in position" },
      { p: "modules.avoidMobs", t: "Avoid mobs & players", d: "Backs off; ignored while Fight mobs is on" },
    ] },
    { g: "Chat", items: [
      { p: "modules.chat", t: "Chat module", d: "Needed for replies, !tp and Discord chat" },
      { p: "chat.respond", t: 'Reply to "hi" / "hello"', d: "Greets players by name" },
      { p: "chat.allow-tp", t: "Allow !tp for owners", d: "Owners can type “!tp name” in chat" },
      { p: "chat.owners", t: "Owners", d: "Comma-separated player names", list: true },
    ] },
    { g: "Dashboard", items: [
      { p: "dashboard.manual-timeout", t: "Manual mode lasts", d: "Seconds automation stays paused after you move the bot", num: { p: "dashboard.manual-timeout", min: 3, max: 600, unit: "sec", only: true } },
      { p: "viewer.enabled", t: "3D view", d: "Real 3D world in Manual Play (needs prismarine-viewer). Reconnect to apply" },
      { p: "viewer.firstPerson", t: "3D: first-person camera", d: "Off = third-person orbit camera (drag to orbit, wheel to zoom). You can also switch live in Manual Play with U or the camera button" },
      { p: "viewer.viewDistance", t: "3D view distance", d: "Chunks you can see in 3D (2-12). Lower is faster on phones", num: { p: "viewer.viewDistance", min: 2, max: 12, unit: "chunks", only: true } },
    ] },
  ];

  async function saveSettings(changes, extra = {}) {
    const r = await api("/api/settings", { changes, ...extra });
    if (r.settings) { settings = r.settings; fillSettings(); }
    const bad = Object.entries(r.rejected || {});
    if (bad.length) toast(bad.map(([k, v]) => `${k.split(".").pop()}: ${v}`).join(", "), "err");
    else if (r.applied && r.applied.length) toast(r.needsRestart && !extra.restart ? "Saved – reconnect to apply" : "Saved", "ok");
    return r;
  }

  function buildSwitches() {
    const root = $("#switches");
    root.replaceChildren();
    for (const grp of SWITCHES) {
      root.append(h("div", { class: "sw-group" }, grp.g));
      for (const it of grp.items) {
        const id = "sw-" + it.p.replace(/\W+/g, "-");
        const left = h("div", { class: "sw-t" }, h("b", {}, it.t), h("small", {}, it.d));
        const row = h("div", { class: "sw" }, left);
        if (it.num) {
          row.append(h("input", { class: "sw-num", type: "number", min: it.num.min, max: it.num.max, "data-num": it.num.p, "aria-label": `${it.t} (${it.num.unit})`, title: it.num.unit,
            onchange: (e) => saveSettings({ [it.num.p]: Number(e.target.value) }) }));
        }
        if (it.list) {
          row.append(h("input", { class: "sw-num", style: "width:150px", type: "text", "data-list": it.p, "aria-label": it.t, placeholder: "name1, name2",
            onchange: (e) => saveSettings({ [it.p]: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) }) }));
        } else if (!(it.num && it.num.only)) {
          row.append(h("label", { class: "toggle-sw" }, h("input", { type: "checkbox", id, "data-p": it.p, "aria-label": it.t,
            onchange: (e) => saveSettings({ [it.p]: e.target.checked }) }), h("i")));
        }
        root.append(row);
      }
    }
  }

  async function farmCall(action, extra) {
    const r = await api("/api/farm", { action, ...extra });
    toast(r.msg || (r.success ? "Done" : "Failed"), r.success ? "ok" : "err");
  }
  function fillSettings() {
    if (!settings) return;
    $$("[data-p]").forEach((el) => { el.checked = !!get(settings, el.dataset.p); });
    $$("[data-num]").forEach((el) => { if (document.activeElement !== el) el.value = get(settings, el.dataset.num); });
    $$("[data-list]").forEach((el) => { if (document.activeElement !== el) el.value = (get(settings, el.dataset.list) || []).join(", "); });
    const cm = settings.utils["chat-messages"];
    if (document.activeElement !== $("#msg-text")) $("#msg-text").value = cm.messages.join("\n");
    if (document.activeElement !== $("#msg-delay")) $("#msg-delay").value = cm["repeat-delay"];
    $("#msg-on").checked = cm.enabled;
    const fields = { "s-ip": settings.server.ip, "s-port": settings.server.port, "s-user": settings["bot-account"].username, "s-ver": settings.server.version };
    for (const [id, v] of Object.entries(fields)) if (document.activeElement !== $("#" + id)) $("#" + id).value = v;
    const fl = settings._flags || {};
    const A = settings;
    if (document.activeElement !== $("#a-type")) $("#a-type").value = A["bot-account"].type || "offline";
    $("#a-auth-on").checked = !!A.utils["auto-auth"].enabled;
    $("#a-creative").checked = !!A.server["try-creative"];
    $("#a-pos-on").checked = !!A.position.enabled;
    const fv = { "a-rc": A.utils["auto-reconnect-delay"], "a-rcmax": A.utils["max-reconnect-delay"], "a-px": A.position.x, "a-py": A.position.y, "a-pz": A.position.z, "a-dport": A.dashboard.port };
    for (const [id, v] of Object.entries(fv)) if (document.activeElement !== $("#" + id)) $("#" + id).value = v;
    $("#a-pw-state").textContent = fl.accountPasswordSet ? "· saved ✓ (hidden)" : "· not set";
    $("#a-auth-state").textContent = fl.authPasswordSet ? "· saved ✓ (hidden)" : "· not set";
    const en = $("#env-note");
    en.hidden = !(fl.envOverrides && fl.envOverrides.length);
    if (!en.hidden) en.textContent = "Environment variables override these fields: " + fl.envOverrides.join(", ");
    $("#d-on").checked = settings.discord.enabled;
    $("#d-conn").checked = settings.discord.events.connect;
    $("#d-disc").checked = settings.discord.events.disconnect;
    $("#d-chat").checked = settings.discord.events.chat;
    $("#d-state").textContent = settings._flags.webhookSet ? "· saved ✓ (hidden)" : "· not set";
  }

  $("#msg-save").addEventListener("click", () => saveSettings({
    "utils.chat-messages.messages": $("#msg-text").value.split("\n").map((l) => l.trim()).filter(Boolean),
    "utils.chat-messages.repeat-delay": Number($("#msg-delay").value),
    "utils.chat-messages.enabled": $("#msg-on").checked,
  }));
  $("#s-save").addEventListener("click", () => {
    if (!$("#s-ip").value.trim()) return toast("Server address is required", "err");
    if (!$("#s-user").value.trim()) return toast("Bot username is required", "err");
    saveSettings({
      "server.ip": $("#s-ip").value, "server.port": Number($("#s-port").value),
      "bot-account.username": $("#s-user").value, "server.version": $("#s-ver").value,
    }, { restart: true });
  });
  $("#a-save").addEventListener("click", () => {
    const ch = {
      "bot-account.type": $("#a-type").value, "utils.auto-auth.enabled": $("#a-auth-on").checked,
      "server.try-creative": $("#a-creative").checked, "position.enabled": $("#a-pos-on").checked,
      "utils.auto-reconnect-delay": Number($("#a-rc").value), "utils.max-reconnect-delay": Number($("#a-rcmax").value),
      "position.x": Number($("#a-px").value) || 0, "position.y": Number($("#a-py").value) || 0, "position.z": Number($("#a-pz").value) || 0,
    };
    if ($("#a-pw").value) ch["bot-account.password"] = $("#a-pw").value;
    if ($("#a-auth-pw").value) ch["utils.auto-auth.password"] = $("#a-auth-pw").value;
    saveSettings(ch, { restart: true }).then((r) => { $("#a-pw").value = ""; $("#a-auth-pw").value = ""; });
  });
  function showRecovery(key) {
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;z-index:99999;background:#000c;display:grid;place-items:center;padding:16px";
    ov.innerHTML = `<div style="max-width:380px;width:100%;background:#141922;color:#e8ecf1;border:1px solid #263041;border-radius:14px;padding:22px;text-align:center;font:15px/1.4 system-ui,sans-serif">
      <div style="font-size:34px">🔑</div><h3 style="margin:6px 0">Your new recovery key</h3>
      <p style="color:#a9b4c4;margin:0 0 12px">Shown once. It resets the password if you forget it. The old key no longer works.</p>
      <div style="font:700 19px ui-monospace,Menlo,monospace;border:1px dashed #3ddc84;border-radius:10px;padding:12px 6px;user-select:all;word-break:break-all"></div>
      <div style="display:flex;gap:8px;margin-top:14px"><button data-c style="flex:1;padding:11px;border:0;border-radius:9px;background:#26324a;color:#fff;font:inherit;cursor:pointer">Copy</button><button data-d style="flex:1;padding:11px;border:0;border-radius:9px;background:#3ddc84;color:#06210f;font:700 15px system-ui,sans-serif;cursor:pointer">I saved it</button></div></div>`;
    ov.querySelector("div div:nth-of-type(2)").textContent = key;
    ov.querySelector("[data-c]").onclick = async (e) => { try { await navigator.clipboard.writeText(key); e.target.textContent = "Copied ✓"; } catch (_) {} };
    ov.querySelector("[data-d]").onclick = () => ov.remove();
    document.body.appendChild(ov);
  }
  $("#fm-set").addEventListener("click", () => farmCall("set", { start: true }));
  $("#fm-toggle").addEventListener("click", () => farmCall(S && S.farm && S.farm.enabled ? "off" : "on"));
  $("#fm-clear").addEventListener("click", () => farmCall("clear"));
  $("#fm-blocks").addEventListener("change", (e) => saveSettings({ "farm.blocks": e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) }));
  $("#a-newkey").addEventListener("click", async () => {
    const r = await api("/api/recovery-key", { current: $("#a-cur").value });
    if (!result(r, "New recovery key created").success) return;
    $("#a-cur").value = ""; showRecovery(r.recoveryKey);
  });
  const lockNow = async () => { await api("/api/logout", {}); location.replace("/login.html"); };
  $("#a-lock").addEventListener("click", lockNow);
  $("#a-logoutall").addEventListener("click", async () => {
    if (!confirm("Log out every device (including this one)?")) return;
    await api("/api/logout-all", {}); location.replace("/login.html");
  });
  $("#a-dsave").addEventListener("click", async () => {
    store.set("danilabs.idle", $("#a-idle").value); armIdle();
    if ($("#a-dpw").value) {
      const r = await api("/api/password", { current: $("#a-cur").value, password: $("#a-dpw").value });
      if (!result(r, "Password changed - other devices were logged out").success) return;
      $("#a-cur").value = ""; $("#a-dpw").value = "";
      if (r.recoveryKey) showRecovery(r.recoveryKey);
    }
    saveSettings({ "dashboard.port": Number($("#a-dport").value) });
  });
  // auto-lock after idle
  let idleT = null;
  function armIdle() {
    clearTimeout(idleT);
    const m = Number(store.get("danilabs.idle", "0")) || 0;
    if (m) idleT = setTimeout(() => { if (!document.body.classList.contains("playing")) lockNow(); else armIdle(); }, m * 60000);
  }
  ["pointerdown", "keydown", "touchstart"].forEach((ev) => addEventListener(ev, () => { if (idleT) armIdle(); }, { passive: true }));
  $("#a-idle").value = store.get("danilabs.idle", "0");
  api("/api/session").then((s) => { $("#a-lock-note").textContent = s.env ? "Your password currently comes from the DASHBOARD_PASSWORD setting. Set a new one here and it is saved from the dashboard instead (DASHBOARD_PASSWORD still works as an emergency way in)." : "Change your password here any time. It is stored as a salted hash, never in plain text. Forgot it? Use \"Forgot password?\" on the login page with your recovery key."; });
  armIdle();
  $("#d-save").addEventListener("click", () => {
    const ch = {
      "discord.enabled": $("#d-on").checked, "discord.events.connect": $("#d-conn").checked,
      "discord.events.disconnect": $("#d-disc").checked, "discord.events.chat": $("#d-chat").checked,
    };
    if ($("#d-url").value.trim()) ch["discord.webhookUrl"] = $("#d-url").value.trim();
    saveSettings(ch).then((r) => { if (r.success) $("#d-url").value = ""; });
  });
  $("#d-clear").addEventListener("click", () => saveSettings({ "discord.webhookUrl": "__clear__", "discord.enabled": false }));

  /* -------------------------------------------------------------- layout */
  const grid = $("#grid");
  const DEFAULT = {
    order: ["launcher", "status", "vitals", "control", "console", "players", "inventory", "automation", "messages", "connection", "account", "about"],
    sizes: { launcher: "m", account: "m", status: "s", vitals: "s", control: "s", console: "l", players: "s", inventory: "s", automation: "m", messages: "m", connection: "m", about: "m" },
    folded: ["messages", "connection", "account", "about"],
  };
  const PRESETS = {
    balanced: DEFAULT,
    control: {
      order: ["launcher", "control", "status", "vitals", "inventory", "console", "players", "automation", "messages", "connection", "account", "about"],
      sizes: { ...DEFAULT.sizes, control: "l", console: "l", inventory: "s" }, folded: [],
    },
    console: {
      order: ["console", "launcher", "status", "control", "players", "vitals", "inventory", "automation", "messages", "connection", "account", "about"],
      sizes: { ...DEFAULT.sizes, console: "l", control: "s" }, folded: ["messages", "connection", "account", "about"],
    },
    monitor: {
      order: ["launcher", "status", "vitals", "players", "console", "inventory", "control", "automation", "messages", "connection", "account", "about"],
      sizes: { ...DEFAULT.sizes, console: "f", players: "s", inventory: "s" }, folded: ["control", "automation", "messages", "connection", "account", "about"],
    },
  };
  const NEXT = { s: "m", m: "l", l: "f", f: "s" };
  let layout = normalize(store.get("danilabs.layout.v3", null));
  let locked = store.get("danilabs.locked", false);

  function normalize(l) {
    const base = JSON.parse(JSON.stringify(DEFAULT));
    if (!l || typeof l !== "object") return base;
    const known = new Set(base.order);
    const order = (Array.isArray(l.order) ? l.order : []).filter((id) => known.has(id));
    base.order.forEach((id) => { if (!order.includes(id)) order.push(id); });
    return { order, sizes: { ...base.sizes, ...(l.sizes || {}) }, folded: (l.folded || []).filter((id) => known.has(id)) };
  }
  const cards = () => $$(".card", grid);
  const cardById = (id) => cards().find((c) => c.dataset.id === id);

  function applyLayout() {
    return; // layout is fixed and designed per page (see dash.css)
    // eslint-disable-next-line no-unreachable
    layout.order.forEach((id) => { const c = cardById(id); if (c) grid.append(c); });
    cards().forEach((c) => {
      c.dataset.size = layout.sizes[c.dataset.id] || "s";
      const folded = layout.folded.includes(c.dataset.id);
      c.classList.toggle("folded", folded);
      const f = $(".fold", c);
      f.textContent = folded ? "+" : "–";
      f.setAttribute("aria-expanded", !folded);
    });
    document.body.classList.toggle("locked", locked);
    $("#lock-btn").textContent = locked ? "Unlock layout" : "Lock layout";
    schedulePack();
  }
  const saveLayout = () => store.set("danilabs.layout.v3", layout);
  const readOrder = () => (layout.order = cards().map((c) => c.dataset.id));

  cards().forEach((c) => {
    const id = c.dataset.id;
    $(".size", c).addEventListener("click", () => { layout.sizes[id] = NEXT[layout.sizes[id] || "s"]; saveLayout(); applyLayout(); });
    $(".fold", c).addEventListener("click", () => {
      layout.folded = layout.folded.includes(id) ? layout.folded.filter((x) => x !== id) : [...layout.folded, id];
      saveLayout(); applyLayout();
    });
    // keyboard reorder
    $(".grip", c).addEventListener("keydown", (e) => {
      if (locked) return;
      const dir = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
      if (!dir) return;
      e.preventDefault();
      const i = layout.order.indexOf(id), j = i + dir;
      if (j < 0 || j >= layout.order.length) return;
      [layout.order[i], layout.order[j]] = [layout.order[j], layout.order[i]];
      saveLayout(); applyLayout(); $(".grip", c).focus();
    });
    // pointer drag
    $(".grip", c).addEventListener("pointerdown", (e) => startDrag(e, c));
  });

  function startDrag(e, card) {
    if (locked || e.button > 0) return;
    e.preventDefault();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const rect = card.getBoundingClientRect();
    const offX = e.clientX - rect.left, offY = e.clientY - rect.top;
    const ghost = card.cloneNode(true);
    ghost.classList.add("drag-ghost");
    ghost.style.width = rect.width + "px";
    ghost.style.height = rect.height + "px";
    ghost.style.gridRowEnd = "auto";
    document.body.append(ghost);
    card.classList.add("dragging");
    document.body.classList.add("is-dragging");
    let lastTarget = null;
    let raf = 0, py = e.clientY;

    const place = (x, y) => { ghost.style.left = x - offX + "px"; ghost.style.top = y - offY + "px"; };
    place(e.clientX, e.clientY);

    const edgeScroll = () => {
      const m = 70;
      if (py < m + 56) scrollBy(0, -14); else if (py > innerHeight - m) scrollBy(0, 14);
      raf = requestAnimationFrame(edgeScroll);
    };
    raf = requestAnimationFrame(edgeScroll);

    const move = (ev) => {
      py = ev.clientY;
      place(ev.clientX, ev.clientY);
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = under && under.closest(".card");
      if (!target || target === card || target === lastTarget || target.classList.contains("drag-ghost")) {
        if (!target) lastTarget = null;
        return;
      }
      lastTarget = target;
      const all = cards();
      if (all.indexOf(card) < all.indexOf(target)) target.after(card); else target.before(card);
      schedulePack();
    };
    const end = () => {
      cancelAnimationFrame(raf);
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      ghost.remove();
      card.classList.remove("dragging");
      document.body.classList.remove("is-dragging");
      readOrder(); saveLayout();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  }

  // Masonry: 4px rows, each card spans as many rows as its height needs.
  const ROW = 4;
  const mq = matchMedia("(min-width: 900px)");
  let packQueued = false;
  function pack() {
    packQueued = false;
    grid.classList.remove("masonry"); cards().forEach((c) => (c.style.gridRowEnd = "")); return;
    const on = mq.matches;
    grid.classList.toggle("masonry", on);
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 14;
    cards().forEach((c) => { c.style.gridRowEnd = on ? `span ${Math.ceil((c.offsetHeight + gap) / ROW)}` : "auto"; });
  }
  function schedulePack() { if (!packQueued) { packQueued = true; requestAnimationFrame(pack); } }
  const ro = new ResizeObserver(schedulePack);
  cards().forEach((c) => ro.observe(c));
  mq.addEventListener("change", schedulePack);
  addEventListener("resize", schedulePack);

  // layout menu
  const menu = $("#layout-menu"), menuBtn = $("#layout-btn");
  if (menu && menuBtn) {
  const closeMenu = () => { menu.hidden = true; menuBtn.setAttribute("aria-expanded", "false"); };
  menuBtn.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; menuBtn.setAttribute("aria-expanded", String(!menu.hidden)); });
  addEventListener("click", (e) => { if (!menu.contains(e.target)) closeMenu(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
  $$("[data-preset]", menu).forEach((b) => b.addEventListener("click", () => {
    layout = normalize(PRESETS[b.dataset.preset]); saveLayout(); applyLayout(); closeMenu(); toast(`Layout: ${b.textContent}`, "ok");
  }));
  $("#lock-btn").addEventListener("click", () => { locked = !locked; store.set("danilabs.locked", locked); applyLayout(); closeMenu(); });
  $("#reset-btn").addEventListener("click", () => { layout = normalize(null); saveLayout(); applyLayout(); closeMenu(); toast("Layout reset", "ok"); });
  }

  // mobile tabs
  const PAGES = {
    home: ["Overview", "Your bot, the server it keeps awake, and one button to take over."],
    control: ["Control", "Walk, jump, look around and check what the bot is holding."],
    console: ["Console", "Live chat and bot log. Type a message, a /command or a .bot command."],
    auto: ["Automation", "Switch every automatic behaviour on or off, follow a player, set chat messages."],
    server: ["Server", "The Minecraft server the bot is on, and who is online."],
    health: ["System health", "How the machine running the bot is doing, and every connect / disconnect."],
    setup: ["Settings", "Server, account, security and alerts."],
  };
  function setTab(t) {
    document.body.dataset.tab = t;
    setText("ph-title", PAGES[t][0]); setText("ph-sub", PAGES[t][1]);
    $$("[data-tabbtn]").forEach((b) => (b.dataset.tab === t ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    store.set("danilabs.tab", t);
    schedulePack();
    if (t === "console") requestAnimationFrame(stick);
  }
  $$("[data-tabbtn]").forEach((b) => b.addEventListener("click", () => { setTab(b.dataset.tab); scrollTo(0, 0); }));

  // theme
  const root = document.documentElement;
  root.dataset.theme = store.get("danilabs.theme", matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  $("#theme-btn").addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    store.set("danilabs.theme", root.dataset.theme);
    $('meta[name="theme-color"]').content = root.dataset.theme === "dark" ? "#0c0f14" : "#ffffff";
  });

  /* ------------------------------------------------------- live stream */
  function connect() {
    const es = new EventSource("/api/events");
    es.addEventListener("init", (e) => {
      const d = JSON.parse(e.data);
      S = d.state; settings = d.settings; COMMANDS = d.commands;
      $("#y-ver").textContent = "v" + d.version;
      window.__runtime = d.runtime; window.dispatchEvent(new CustomEvent("bot-runtime", { detail: d.runtime }));
      entries.length = 0;
      [...d.logs.map(fromLog), ...d.chat.map(fromChat)].sort((a, b) => a.ts - b.ts || a.id - b.id).forEach((x) => entries.push(x));
      paintAll(); fillSettings(); renderState();
    });
    es.addEventListener("state", (e) => { S = JSON.parse(e.data); renderState(); });
    es.addEventListener("cleared", () => { entries.length = 0; paintAll(); });
    es.addEventListener("log", (e) => pushEntry(fromLog(JSON.parse(e.data))));
    es.addEventListener("chat", (e) => { const c = JSON.parse(e.data); pushEntry(fromChat(c)); window.dispatchEvent(new CustomEvent("bot-chat", { detail: c })); });
    es.onopen = () => { $("#offline-bar").hidden = true; };
    es.onerror = () => { $("#offline-bar").hidden = false; fetch("/api/session").then((r) => r.json()).then((j) => { if (!j.authed) location.replace("/login.html"); }).catch(() => {}); };
  }

  window.__dash = { toast, api, store, get S() { return S; }, get settings() { return settings; }, saveSettings: (c, x) => saveSettings(c, x), setTab };

  /* --------------------------------------------------------------- boot */
  // installable app (PWA)
  let deferredInstall = null;
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e; $("#install-btn").hidden = false; });
  addEventListener("appinstalled", () => { deferredInstall = null; $("#install-btn").hidden = true; toast("App installed", "ok"); });
  $("#install-btn").addEventListener("click", async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => {});
    deferredInstall = null; $("#install-btn").hidden = true;
  });
  const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIOS && !isStandalone) setTimeout(() => toast("iPhone/iPad: tap Share → Add to Home Screen to install", "info"), 2500);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

  buildSwitches();
  renderChips();
  applyLayout();
  const hash = location.hash.replace("#", "");
  setTab(["home", "control", "auto", "console", "server", "health", "setup"].includes(hash) ? hash : store.get("danilabs.tab", "home"));
  connect();
})();

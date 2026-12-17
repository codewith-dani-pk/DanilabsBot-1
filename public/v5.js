/* Bot_of_Danilabs v5 - Automation / Server / Health pages */
(() => {
  "use strict";
  const D = () => window.__dash;
  const $ = (s) => document.querySelector(s);
  const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === "class") e.className = v; else e.setAttribute(k, v); } e.append(...kids.flat().filter((x) => x != null)); return e; };
  const dur = (sec) => { sec = Math.max(0, Math.floor(sec)); const d = Math.floor(sec / 86400), hr = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60); return d ? `${d}d ${hr}h` : hr ? `${hr}h ${m}m` : m ? `${m}m ${sec % 60}s` : `${sec}s`; };
  const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour12: false });
  const kv = (box, rows) => box.replaceChildren(...rows.map(([k, v, cls, pct]) => h("div", {}, h("dt", {}, k), h("dd", { class: cls || "" }, String(v), pct != null ? h("span", { class: "meter" }, h("i", { style: `width:${Math.max(0, Math.min(100, pct))}%` })) : null))));
  let S = null, sys = null;

  // ---------------- Follow + timeout (Automation page)
  const cmd = (command) => D().api("/api/command", { command }).then((r) => { D().toast(r.msg || (r.success ? "Done" : "Failed"), r.success ? "ok" : "err"); return r; });
  $("#fo-go").addEventListener("click", () => { const n = $("#fo-name").value.trim(); if (!n) return D().toast("Type a player name first", "err"); cmd(".follow " + n); });
  $("#fo-stop").addEventListener("click", () => cmd(".stop"));
  $("#fo-timeout-save").addEventListener("click", async () => { const r = await D().saveSettings({ "utils.connection-timeout": Number($("#fo-timeout").value) }); });
  let timeoutFilled = false;

  // ---------------- state-driven pages
  const LOGLBL = { online: "Online", connecting: "Connecting", reconnecting: "Reconnecting", stopped: "Stopped", offline: "Offline", unavailable: "Unavailable" };
  function paintState() {
    if (!S) return;
    const st = $("#fo-state"); st.textContent = S.follow ? "following " + S.follow : "idle";
    const dl = $("#fo-list"); const names = (S.players || []).filter((p) => !p.self).map((p) => p.name);
    if (dl.dataset.k !== names.join()) { dl.dataset.k = names.join(); dl.replaceChildren(...names.map((n) => h("option", { value: n }))); }
    if (!timeoutFilled && D().settings) { $("#fo-timeout").value = D().settings.utils["connection-timeout"] || 150; timeoutFilled = true; }

    $("#sv-state").textContent = LOGLBL[S.status] || S.status;
    const v = S.vitals || {}, tod = v.timeOfDay;
    const clk = tod == null ? "—" : (() => { const t = (Math.floor(tod / 1000) + 6) % 24; return `${String(t).padStart(2, "0")}:${String(Math.floor((tod % 1000) / 1000 * 60)).padStart(2, "0")} ${tod < 12000 ? "(day)" : "(night)"}`; })();
    kv($("#sv-kv"), [
      ["Address", `${S.server.host}:${S.server.port}`], ["Game version", S.server.version || "auto"],
      ["Bot name", S.username], ["Connection", LOGLBL[S.status] || S.status, S.connected ? "ok" : "bad"],
      ["Connected for", S.connected ? dur(S.uptime) : "—"], ["Bot ping", v.ping != null ? v.ping + " ms" : "—"],
      ["Game mode", v.gameMode || "—"], ["World", (v.dimension || "—").replace("minecraft:", "")],
      ["In-game time", clk], ["Weather", S.connected ? (v.raining ? "Rain" : "Clear") : "—"],
      ["Players online", (S.players || []).length],
      ["Last kick", S.lastKick ? S.lastKick.text.slice(0, 80) : "none"],
    ]);
    const pl = S.players || [];
    $("#sv-count").textContent = pl.length;
    $("#sv-players").replaceChildren(...(pl.length ? pl.map((p) => h("li", {}, h("span", {}, p.name + (p.self ? " (bot)" : "")), h("span", { class: "muted" }, p.ping != null ? p.ping + " ms" : ""))) : [h("li", { class: "muted" }, S.connected ? "Nobody else is online." : "The bot is not connected.")]));

    const hist = (S.history || []).slice().reverse();
    $("#hl-hcount").textContent = hist.length; $("#hl-hempty").hidden = hist.length > 0;
    $("#hl-hist").replaceChildren(...hist.map((e) => h("li", {}, h("span", { class: "t" }, clock(e.time)), h("span", { class: "m" }, e.text), h("span", { class: "k " + e.type }, e.type))));
  }
  window.addEventListener("bot-state", (e) => { S = e.detail; paintState(); });

  // ---------------- system health (polled while the page is open)
  async function loadSys() {
    if (document.body.dataset.tab !== "health" || document.hidden) return;
    const r = await D().api("/api/system");
    if (!r || r.success === false) return;
    sys = r;
    const m = r.memory, rt = r.runtime;
    $("#hl-mode").textContent = rt.mode;
    const note = $("#hl-note"); note.hidden = rt.mode !== "serverless"; note.textContent = rt.note;
    kv($("#hl-kv"), [
      ["Runs on", rt.platform], ["Bot can stay connected", rt.botSupported ? "Yes" : "No (serverless)", rt.botSupported ? "ok" : "bad"],
      ["Bot status", LOGLBL[r.bot.status] || r.bot.status], ["Reconnect attempts", r.bot.reconnectAttempts],
      ["Process uptime", dur(r.processUptime)], ["Machine uptime", dur(r.systemUptime)],
      ["Bot memory (heap)", `${m.heapMB} MB`], ["Process memory (RSS)", `${m.rssMB} MB`],
      ["System memory", `${m.totalMB - m.freeMB} / ${m.totalMB} MB`, "", (m.totalMB - m.freeMB) / m.totalMB * 100],
      ["CPU load (1/5/15 min)", r.load.join(" · ") + `  (${r.cpus} cores)`],
      ["Node.js / OS", `${r.node} · ${r.os}`], ["Dashboard version", "v" + r.version],
      ["Open dashboards", r.sseClients], ["Settings can be saved", r.settingsWritable ? "Yes" : "No (read-only host)", r.settingsWritable ? "ok" : "bad"],
      ["Password stored in", r.auth.source === "environment" ? "environment variable" : "hashed file"],
    ]);
  }
  setInterval(loadSys, 5000);
  document.addEventListener("click", (e) => { if (e.target.closest('[data-tabbtn][data-tab="health"]')) setTimeout(loadSys, 50); });
  if (location.hash === "#health") setTimeout(loadSys, 800);
})();

// Serverless host (e.g. Vercel): be honest that the bot cannot stay online here.
window.addEventListener("bot-runtime", (e) => {
  const r = e.detail;
  if (!r || r.mode !== "serverless" || document.getElementById("rt-banner")) return;
  const b = document.createElement("div");
  b.id = "rt-banner"; b.className = "offline-bar"; b.style.background = "var(--warn)"; b.style.color = "#111";
  b.textContent = "⚠ " + r.note;
  document.querySelector(".topbar").after(b);
});

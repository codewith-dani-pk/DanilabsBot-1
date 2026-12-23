/* Bot_of_Danilabs – Manual Play (launcher-style game view). Made by Danilabs.
   Top-down block view + player/mob markers, PC keyboard/mouse, Pojav-style editable touch buttons, inventory, chat. */
(() => {
  "use strict";
  const D = window.__dash;
  if (!D) return;
  const { api, toast, store } = D;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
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
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad2 = (n) => String(n).padStart(2, "0");

  /* ------------------------------------------------------------ settings */
  const KEYDEFS = [
    ["up", "Move north (up)", "KeyW"], ["down", "Move south (down)", "KeyS"],
    ["left", "Move west (left)", "KeyA"], ["right", "Move east (right)", "KeyD"],
    ["jump", "Jump", "Space"], ["sneak", "Sneak (hold)", "ShiftLeft"], ["sprint", "Sprint (toggle)", "KeyF"],
    ["inv", "Inventory", "KeyE"], ["chat", "Chat", "KeyT"], ["drop", "Drop held item (Shift = whole stack)", "KeyQ"],
    ["eat", "Eat", "KeyG"], ["attack", "Attack nearest", "KeyR"],
    ["tWalk", "Tool: Walk", "KeyZ"], ["tMine", "Tool: Mine", "KeyX"], ["tPlace", "Tool: Place", "KeyC"],
    ["tUse", "Tool: Use", "KeyV"], ["tAttack", "Tool: Attack", "KeyB"], ["tInfo", "Tool: Look (what is this block?)", "KeyI"], ["legend", "Map legend", "KeyL"],
    ["view3d", "2D map / 3D view", "KeyN"], ["camera", "Camera: 1st / 3rd person", "KeyU"], ["farm", "Stone farm on / off", "KeyJ"], ["places", "Saved places", "KeyK"], ["zoomIn", "Zoom in", "Equal"], ["zoomOut", "Zoom out", "Minus"], ["mode", "Surface / Inside view", "KeyM"],
    ["stop", "Stop walking", "KeyP"], ["menu", "Settings", "KeyO"],
  ];
  const DEFAULT_KEYS = Object.fromEntries(KEYDEFS.map(([a, , k]) => [a, k]));
  let keys = { ...DEFAULT_KEYS, ...store.get("danilabs.play.keys.v1", {}) };

  const ACTIONS = {
    jump: ["Jump", "⤒"], sneak: ["Sneak", "⤓"], sprint: ["Sprint", "»"],
    places: ["Places", "📍"], cBreak: ["Break", "⛏"], cPlace: ["Place", "▣"], inv: ["Bag", "🎒"], chat: ["Chat", "💬"], drop: ["Drop", "⬇"], eat: ["Eat", "🍖"], attack: ["Hit", "⚔"],
    tWalk: ["Walk", "🚶"], tMine: ["Mine", "⛏"], tPlace: ["Place", "▣"], tUse: ["Use", "✋"], tAttack: ["Aim", "🎯"], tInfo: ["Look", "🔍"], legend: ["Legend", "🗺"],
    zoomIn: ["Zoom +", "＋"], zoomOut: ["Zoom −", "－"], mode: ["View", "👁"], stop: ["Stop", "■"], menu: ["Menu", "⚙"],
  };
  const TOOLS = { tWalk: "walk", tMine: "mine", tPlace: "place", tUse: "use", tAttack: "attack", tInfo: "info" };

  // x / y are percentages of the screen (centre of the button), size in px.
  // Two ready-made layouts: wide (phone sideways / tablet / PC) and tall (phone upright).
  const B = (id, act, x, y, size) => ({ id, kind: "btn", act, x, y, size, op: 80 });
  // Pojav-style: stick bottom-left, drag the free screen to look, Break (hold) + Place (hold / tap) on the right.
  const LAYOUT_L = [
    { id: "stick", kind: "stick", x: 13, y: 72, size: 130, op: 80 },
    { id: "hotbar", kind: "hotbar", x: 50, y: 92, size: 40, op: 100 },
    B("b-jump", "jump", 92, 72, 76), B("b-sneak", "sneak", 80, 86, 48), B("b-sprint", "sprint", 80, 68, 48),
    B("b-break", "cBreak", 92, 54, 62), B("b-place", "cPlace", 79, 54, 56),
    B("b-eat", "eat", 92, 90, 38), B("b-chat", "chat", 94, 24, 42), B("b-inv", "inv", 94, 37, 42),
  ];
  const LAYOUT_P = [
    { id: "stick", kind: "stick", x: 25, y: 80, size: 124, op: 80 },
    { id: "hotbar", kind: "hotbar", x: 50, y: 95.5, size: 34, op: 100 },
    B("b-jump", "jump", 82, 82, 72), B("b-sneak", "sneak", 62, 82, 44), B("b-sprint", "sprint", 44, 66, 46),
    B("b-break", "cBreak", 86, 64, 60), B("b-place", "cPlace", 64, 66, 54),
    B("b-eat", "eat", 91, 48, 40), B("b-chat", "chat", 91, 38, 40), B("b-inv", "inv", 91, 28, 40),
  ];
  const isPortrait = () => innerHeight > innerWidth * 1.05;
  const orient = () => (isPortrait() ? "p" : "l");
  const defaultTouch = () => JSON.parse(JSON.stringify(orient() === "p" ? LAYOUT_P : LAYOUT_L));
  const touchKey = () => "danilabs.play.touch.v4." + orient();
  const saveTouch = () => store.set(touchKey(), touchCfg);
  const loadTouch = () => {
    const saved = store.get(touchKey(), null);
    if (!Array.isArray(saved)) return defaultTouch();
    const out = saved.filter((b) => b && b.id && (b.kind === "stick" || b.kind === "hotbar" || ACTIONS[b.act]));
    for (const must of ["stick", "hotbar"]) if (!out.some((b) => b.id === must)) out.push(defaultTouch().find((d) => d.id === must));
    return out;
  };
  let curOrient = orient();
  let touchCfg = loadTouch();
  let touchMode = store.get("danilabs.play.touchmode", "auto"); // auto | on | off
  let opts = { sprintPush: true, haptics: true, dtSprint: true, gamepad: true, ...store.get("danilabs.play.opts", {}) };
  const saveOpts = () => store.set("danilabs.play.opts", opts);
  const buzz = (ms = 8) => { if (opts.haptics && navigator.vibrate) try { navigator.vibrate(ms); } catch (_) {} };
  let view = { chunks: true, grid: false, names: true, icons: true, danger: true, anim: true, ...store.get("danilabs.play.view", {}) };
  let ppb = store.get("danilabs.play.zoom", 16);
  let mode = store.get("danilabs.play.mode", "surface");
  let tool = "walk";

  const touchOn = () => touchMode === "on" || (touchMode === "auto" && matchMedia("(pointer: coarse)").matches);

  /* ---------------------------------------------------------- block colours */
  const COLORS = {
    wood: { oak: [162, 130, 78], spruce: [114, 84, 48], birch: [192, 175, 121], jungle: [160, 115, 81], acacia: [168, 90, 50], dark_oak: [66, 43, 20], mangrove: [117, 54, 48], cherry: [226, 178, 172], bamboo: [193, 173, 80], crimson: [126, 58, 82], warped: [43, 104, 99], pale_oak: [225, 215, 205] },
    dye: { white: [233, 236, 236], orange: [240, 118, 19], magenta: [189, 68, 179], light_blue: [58, 175, 217], yellow: [248, 197, 39], lime: [112, 185, 25], pink: [237, 141, 172], gray: [62, 68, 71], light_gray: [142, 142, 134], cyan: [21, 137, 145], purple: [121, 42, 172], blue: [53, 57, 157], brown: [114, 71, 40], green: [84, 109, 27], red: [160, 39, 34], black: [20, 21, 25] },
  };
  const RULES = [
    [/^water$/, [63, 118, 228]], [/lava|magma/, [226, 100, 16]],
    [/mycelium/, [111, 99, 105]], [/grass_block|podzol|^grass/, [92, 158, 52]], [/moss/, [90, 120, 40]],
    [/leaves|azalea/, [46, 120, 38]], [/mud/, [60, 54, 56]],
    [/dirt|farmland|rooted|dirt_path/, [134, 96, 67]],
    [/snow/, [245, 250, 250]], [/ice/, [160, 200, 250]],
    [/red_sand/, [190, 102, 32]], [/sandstone/, [216, 203, 155]], [/sand/, [219, 207, 163]], [/gravel/, [131, 127, 126]], [/clay/, [160, 166, 179]],
    [/deepslate/, [72, 72, 76]], [/blackstone|basalt/, [50, 44, 52]], [/bedrock/, [60, 60, 60]],
    [/coal_ore/, [75, 75, 75]], [/iron_ore/, [190, 160, 140]], [/gold_ore/, [200, 180, 80]], [/diamond_ore/, [92, 200, 200]], [/redstone_ore/, [150, 30, 30]], [/lapis_ore/, [38, 67, 138]], [/emerald_ore/, [40, 180, 90]], [/copper_ore/, [170, 100, 80]],
    [/cobble|mossy_stone/, [118, 118, 118]], [/andesite/, [136, 136, 136]], [/diorite/, [188, 188, 188]], [/granite/, [149, 103, 85]], [/tuff/, [108, 109, 102]], [/stone|furnace|dispenser|dropper/, [125, 125, 125]],
    [/netherrack|nether_wart_block/, [110, 54, 53]], [/nether_brick/, [44, 21, 26]], [/soul/, [81, 62, 50]], [/glowstone|shroomlight/, [240, 200, 100]], [/end_stone/, [219, 222, 158]], [/obsidian/, [20, 18, 30]],
    [/brick/, [150, 97, 83]], [/hay/, [166, 139, 12]], [/pumpkin/, [198, 118, 24]], [/melon/, [111, 145, 30]], [/cactus/, [11, 98, 31]], [/tnt/, [200, 40, 30]],
    [/crafting_table/, [160, 110, 60]], [/chest|barrel/, [160, 110, 40]], [/bookshelf/, [120, 95, 60]],
    [/iron_block|iron_bars/, [220, 220, 220]], [/gold_block/, [246, 208, 61]], [/diamond_block/, [98, 237, 228]], [/emerald_block/, [42, 203, 87]], [/coal_block/, [20, 20, 20]], [/copper|oxidized|weathered|exposed/, [192, 108, 80]],
    [/quartz/, [235, 229, 222]], [/prismarine/, [99, 171, 158]], [/sponge/, [195, 192, 74]], [/glass/, [175, 213, 219]],
  ];
  const colorCache = new Map();
  function colorOf(name) {
    if (colorCache.has(name)) return colorCache.get(name);
    let c = null;
    const dye = Object.keys(COLORS.dye).sort((a, b) => b.length - a.length).find((d) => name.startsWith(d + "_"));
    if (dye && /(concrete|wool|terracotta|glass|carpet|bed|shulker|banner|candle)/.test(name)) {
      c = COLORS.dye[dye].slice();
      if (name.includes("terracotta")) c = c.map((v) => v * 0.72);
      if (name.includes("glass")) c = c.map((v) => v * 0.5 + 110);
    }
    if (!c && name === "terracotta") c = [152, 94, 67];
    if (!c) {
      const wood = Object.keys(COLORS.wood).sort((a, b) => b.length - a.length).find((w) => name.startsWith(w + "_"));
      if (wood) {
        c = COLORS.wood[wood].slice();
        if (/_log$|_wood$|stripped|_stem$|_hyphae$/.test(name)) c = c.map((v) => v * 0.78);
      }
    }
    if (!c) { const r = RULES.find(([re]) => re.test(name)); if (r) c = r[1].slice(); }
    if (!c) { let hh = 0; for (const ch of name) hh = (hh * 31 + ch.charCodeAt(0)) >>> 0; const hue = hh % 360; c = hsl(hue, 0.35, 0.5); }
    colorCache.set(name, c);
    return c;
  }
  function hsl(hh, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => { const k = (n + hh / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return [f(0), f(8), f(4)];
  }
  const rgb = (c, k) => `rgb(${clamp(Math.round(c[0] * k), 0, 255)},${clamp(Math.round(c[1] * k), 0, 255)},${clamp(Math.round(c[2] * k), 0, 255)})`;
  const WATER = [48, 98, 210];

  /* ---------------------------------------------------- what is this block? */
  const ORE_ICON = { diamond: "💎", emerald: "💚", gold: "🟡", iron: "🔶", coal: "⚫", redstone: "🔴", lapis: "🔷", copper: "🟠", quartz: "⬜", netherite: "🟫" };
  const UTIL = [
    [/^(trapped_|ender_)?chest$/, "🧰", "Chest"], [/^barrel$/, "🛢", "Barrel"], [/^crafting_table$/, "🛠", "Crafting table"],
    [/furnace|smoker/, "♨", "Furnace"], [/_bed$/, "🛏", "Bed"], [/_door$/, "🚪", "Door"], [/_trapdoor$/, "▫", "Trapdoor"], [/fence_gate/, "🚧", "Gate"],
    [/^ladder$/, "🪜", "Ladder"], [/enchanting_table/, "📖", "Enchanting table"], [/^anvil|chipped_anvil|damaged_anvil/, "⚒", "Anvil"], [/bookshelf/, "📚", "Bookshelf"],
    [/spawner/, "👾", "Mob spawner"], [/^(sign|.*_sign)$/, "🪧", "Sign"], [/^(cauldron|water_cauldron|lava_cauldron)$/, "🫕", "Cauldron"],
    [/brewing_stand/, "⚗", "Brewing stand"], [/^lectern|loom|cartography|fletching|smithing|grindstone|stonecutter/, "🧰", "Work block"],
    [/^(beacon)$/, "🔆", "Beacon"], [/^(lodestone|respawn_anchor)$/, "🧲", "Special block"], [/^(farmland)$/, "🌾", "Farmland"],
    [/^(wheat|carrots|potatoes|beetroots)$/, "🌾", "Crop"], [/^(pumpkin|carved_pumpkin|melon)$/, "🎃", "Pumpkin / melon"], [/^hay_block$/, "🌾", "Hay bale"],
    [/^(nether_portal)$/, "🌀", "Nether portal"], [/^(end_portal|end_portal_frame)$/, "🌀", "End portal"], [/^(tnt)$/, "💥", "TNT"],
  ];
  const DANGER_RE = /^(fire|soul_fire|magma_block|cactus|sweet_berry_bush|campfire|soul_campfire|wither_rose|powder_snow|cobweb|tnt|pointed_dripstone|spawner|nether_portal)$/;
  const GROUND = [
    [/^grass_block$/, "🟩", "Grass"], [/^(dirt|coarse_dirt|rooted_dirt|dirt_path)$/, "🟫", "Dirt"], [/^(podzol|mycelium|mud|moss_block)$/, "🟫", "Soil"],
    [/sand$/, "🏖", "Sand"], [/^gravel$/, "▒", "Gravel"], [/snow/, "❄", "Snow"], [/ice$/, "🧊", "Ice (slippery)"],
    [/planks|_slab|_stairs|_fence/, "🏠", "Building (wood/stone)"], [/brick|concrete|terracotta|wool|glass|quartz|polished|smooth/, "🏠", "Building block"],
    [/^(stone|cobblestone|andesite|diorite|granite|deepslate|tuff|calcite|basalt|blackstone|netherrack|end_stone|bedrock|obsidian)/, "🪨", "Stone"],
  ];
  const decoOf = (n) => {
    if (!n) return null;
    if (/torch|lantern/.test(n)) return { icon: "🔦", label: "Torch" };
    if (/sapling|propagule/.test(n)) return { icon: "🌱", label: "Sapling" };
    if (/mushroom|fungus/.test(n)) return { icon: "🍄", label: "Mushroom" };
    if (/flower|poppy|dandelion|orchid|allium|tulip|daisy|cornflower|lily|rose|peony|lilac|azalea|bluet|sunflower/.test(n)) return { icon: "🌸", label: "Flowers" };
    if (/grass|fern|bush|vine|sugar_cane|bamboo|kelp|seagrass|dead_bush/.test(n)) return { icon: "🌿", label: "Tall grass / plants" };
    if (/rail/.test(n)) return { icon: "🛤", label: "Rail" };
    return null;
  };
  const nice = (n) => n.replace(/_/g, " ").replace(/^./, (m) => m.toUpperCase());
  function describe(c) {
    if (!c) return null;
    if (c.unknown) return { icon: "❔", label: "Not loaded yet", cat: "unknown", walk: false };
    const n = c.name, dco = decoOf(c.deco);
    let d;
    if (n === "lava") d = { icon: "🔥", label: "LAVA", cat: "lava", danger: true, walk: false, note: "Deadly - never walk here" };
    else if (c.water > 0 || n === "water") d = c.water >= 2
      ? { icon: "🌊", label: `Deep water (${c.water} blocks)`, cat: "water", walk: true, note: "Bot will swim" }
      : { icon: "💧", label: "Shallow water", cat: "water", walk: true };
    else if (/_leaves$/.test(n)) d = { icon: "🌳", label: c.trunk ? "Tree (leaves, trunk below)" : "Tree leaves", cat: "tree", walk: true, note: "Treetop" };
    else if (/_(log|wood|stem|hyphae)$/.test(n)) d = { icon: "🪵", label: "Tree trunk", cat: "tree", walk: true };
    else if (/_ore$|ancient_debris/.test(n)) {
      const k = Object.keys(ORE_ICON).find((o) => n.includes(o));
      d = { icon: ORE_ICON[k] || "⛏", label: nice(n), cat: "ore", walk: true, note: "Mine it with the ⛏ tool" };
    } else {
      const u = UTIL.find(([re]) => re.test(n));
      const g = !u && GROUND.find(([re]) => re.test(n));
      if (u) d = { icon: u[1], label: u[2], cat: "util", walk: true };
      else if (g) d = { icon: g[1], label: g[2], cat: "ground", walk: true };
      else d = { icon: "▪", label: nice(n), cat: "block", walk: true };
      if (DANGER_RE.test(n)) { d.danger = true; d.walk = false; d.cat = "danger"; d.note = "Dangerous"; d.icon = n === "cactus" ? "🌵" : n === "tnt" ? "💥" : "⚠"; }
    }
    if (dco && !d.danger) { d.deco = dco; if (d.cat === "ground") d.note = (d.note ? d.note + " · " : "") + `${dco.icon} ${dco.label}`; }
    if (c.cliff) d.note = (d.note ? d.note + " · " : "") + `⛰ steep drop (${c.cliff} blocks)`;
    return d;
  }
  const infoText = (c, w) => {
    const d = describe(c);
    if (!d) return "";
    if (c.unknown) return `${d.icon} ${d.label} · ${w.x}, ${w.z}`;
    return `${d.icon} ${d.label}${d.note ? " · " + d.note : ""}${d.danger ? " · ⚠ DANGER" : ""}${d.cat === "water" || d.label.toLowerCase().includes(nice(c.name).toLowerCase()) ? "" : " · " + nice(c.name)} · ${w.x}, ${c.y}, ${w.z}`;
  };

  /* -------------------------------------------------------------- DOM build */
  let root = null, cv = null, ctx = null;
  const ui = {};
  let isOpen = false;
  let PS = null; // latest bot state

  function build() {
    root = h("div", { id: "play", hidden: true, "data-touch": "0" },
      h("canvas", { id: "pl-map" }),
      h("iframe", { id: "pl-3d", title: "3D view", hidden: true, tabindex: "-1", allow: "fullscreen" }),
      h("div", { id: "pl-fx" }),
      h("div", { id: "pl-3dbadge", class: "pl-3db", hidden: true }),
      h("div", { id: "pl-3dload", hidden: true }, h("span", { id: "pl-3dload-t" }, "Loading 3D world…"), h("button", { class: "pl-ib", id: "pl-3dretry", hidden: true }, "⟳ Reload 3D")),
      h("div", { id: "pl-3dpad", hidden: true }, h("i", { class: "pl-cross" }), h("div", { class: "pl-target", id: "pl-target" }), h("div", { class: "pl-lockhint", id: "pl-lockhint" }, "Click to capture the mouse · Esc to release")),
      h("div", { class: "pl-banner", id: "pl-banner", hidden: true }),
      h("div", { class: "pl-hud" },
        h("div", { class: "pl-vit" },
          h("div", { class: "pl-hearts", id: "pl-hearts", title: "Health" }),
          h("div", { class: "pl-food", id: "pl-food", title: "Food" }),
          h("div", { class: "pl-xp", title: "Experience" }, h("i", { id: "pl-xpbar" }), h("b", { id: "pl-lvl" }, "0")),
        ),
        h("div", { class: "pl-pos", id: "pl-pos" }),
        h("div", { class: "pl-top-actions" },
          h("button", { class: "pl-ib", id: "pl-3dbtn", title: "Switch between the 2D map and the 3D view (N)" }, "🧊", h("span", { class: "lb" }, " 3D")),
          h("button", { class: "pl-ib", id: "pl-mode", title: "Surface / Inside view" }, "👁", h("span", { class: "lb" }, " Surface")),
          h("button", { class: "pl-ib", id: "pl-zi", title: "Zoom in" }, "＋"),
          h("button", { class: "pl-ib", id: "pl-zo", title: "Zoom out" }, "－"),
          h("button", { class: "pl-ib", id: "pl-inv", title: "Inventory" }, "🎒"),
          h("button", { class: "pl-ib", id: "pl-fs", title: "Fullscreen" }, "⛶"),
          h("button", { class: "pl-ib", id: "pl-touch", title: "Show / hide on-screen buttons" }, "🎮"),
          h("button", { class: "pl-ib", id: "pl-leg", title: "What do the colours and icons mean? (L)" }, "🗺"),
          h("button", { class: "pl-ib", id: "pl-mini", title: "Minimap on / off", hidden: true }, "🗺"),
          h("button", { class: "pl-ib", id: "pl-farm", title: "Stone farm: stand here, face this way, only mine stone (J)" }, "⛏"),
          h("button", { class: "pl-ib", id: "pl-cam", title: "Camera: first person / third person (U)", hidden: true }, "📷"),
          h("button", { class: "pl-ib", id: "pl-3dreload", title: "Reload the 3D view", hidden: true }, "⟳"),
          h("button", { class: "pl-ib", id: "pl-places", title: "Saved places (K)" }, "📍"),
          h("button", { class: "pl-ib", id: "pl-help", title: "How to play" }, "?"),
          h("button", { class: "pl-ib", id: "pl-menu", title: "Settings" }, "⚙"),
          h("button", { class: "pl-ib exit", id: "pl-exit", title: "Back to automatic mode (Esc)" }, "✕ Auto"),
        ),
      ),
      h("button", { class: "pl-fab", id: "pl-stopfab", hidden: true }, "■ Stop walking"),
      h("div", { class: "pl-tools", id: "pl-tools" }),
      h("div", { class: "pl-keys", id: "pl-keys", hidden: true }),
      h("div", { class: "pl-wait", id: "pl-wait", hidden: true }),
      h("div", { class: "pl-info", id: "pl-info" }),
      h("div", { class: "pl-warn", id: "pl-warn", hidden: true }),
      h("div", { class: "pl-legend", id: "pl-legend", hidden: true }),
      h("div", { class: "pl-msg", id: "pl-msg" }),
      h("div", { class: "pl-chat", id: "pl-chat" },
        h("div", { class: "pl-chat-log", id: "pl-chat-log" }),
        h("form", { id: "pl-chat-form", hidden: true, autocomplete: "off" },
          h("input", { id: "pl-chat-in", maxlength: 256, placeholder: "Chat, /server command or .bot command", spellcheck: "false" }),
          h("button", { class: "pl-ib", type: "submit" }, "Send")),
      ),
      h("div", { class: "pl-layer", id: "pl-layer" }),
      h("div", { class: "pl-edit", id: "pl-edit", hidden: true }),
      h("div", { class: "pl-modal", id: "pl-inv-win", hidden: true }),
      h("div", { class: "pl-modal", id: "pl-menu-win", hidden: true }),
      h("div", { class: "pl-modal", id: "pl-win", hidden: true }),
      h("div", { class: "pl-modal", id: "pl-wp-win", hidden: true }),
    );
    document.body.append(root);
    cv = $("#pl-map");
    ctx = cv.getContext("2d");
    for (const id of ["pl-keys", "pl-wait", "pl-chat", "pl-hearts", "pl-food", "pl-xpbar", "pl-lvl", "pl-pos", "pl-info", "pl-warn", "pl-legend", "pl-msg", "pl-layer", "pl-edit", "pl-inv-win", "pl-menu-win", "pl-win", "pl-wp-win", "pl-chat-log", "pl-chat-form", "pl-chat-in", "pl-banner", "pl-mode", "pl-3d", "pl-3dpad", "pl-target", "pl-lockhint", "pl-3dbtn", "pl-fx", "pl-3dbadge", "pl-3dload", "pl-3dload-t", "pl-3dretry", "pl-mini", "pl-farm", "pl-cam", "pl-3dreload", "pl-tools", "pl-stopfab"]) ui[id] = document.getElementById(id);

    bindPad();
    $("#pl-exit").addEventListener("click", closePlay);
    $("#pl-stopfab").addEventListener("click", () => run("stop"));
    if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) $("#pl-fs").hidden = true; // iPhone Safari has no fullscreen API
    $("#pl-zi").addEventListener("click", () => run("zoomIn"));
    $("#pl-zo").addEventListener("click", () => run("zoomOut"));
    $("#pl-mode").addEventListener("click", () => run("mode"));
    $("#pl-3dbtn").addEventListener("click", () => run("view3d"));
    $("#pl-inv").addEventListener("click", () => run("inv"));
    $("#pl-menu").addEventListener("click", () => run("menu"));
    $("#pl-fs").addEventListener("click", toggleFullscreen);
    $("#pl-help").addEventListener("click", openTips);
    $("#pl-places").addEventListener("click", () => run("places"));
    $("#pl-mini").addEventListener("click", () => { miniOn = !miniOn; store.set("danilabs.play.mini", miniOn); updateHud(); });
    $("#pl-3dreload").addEventListener("click", reload3d);
    $("#pl-cam").addEventListener("click", () => run("camera"));
    $("#pl-farm").addEventListener("click", () => run("farm"));
    ui["pl-3d"].addEventListener("load", fwdKeys);
    $("#pl-3dretry").addEventListener("click", reload3d);
    $("#pl-leg").addEventListener("click", () => run("legend"));
    $("#pl-touch").addEventListener("click", () => {
      touchMode = touchOn() ? "off" : "on"; store.set("danilabs.play.touchmode", touchMode);
      root.dataset.touch = touchOn() ? "1" : "0"; renderLayer(); renderToolbar(); renderKeys();
      say(touchOn() ? "On-screen buttons shown" : "On-screen buttons hidden - use the keyboard", true);
    });
    ui["pl-chat-form"].addEventListener("submit", (e) => {
      e.preventDefault();
      const v = ui["pl-chat-in"].value.trim();
      ui["pl-chat-in"].value = "";
      closeChat();
      if (v) api("/api/command", { command: v }).then((r) => { if (r && r.msg && !String(r.msg).startsWith("Sent:")) say(String(r.msg).split("\n")[0], r.success); });
    });
    bindCanvas();
    new ResizeObserver(resize).observe(root);
    renderToolbar();
    renderLayer();
  }

  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else (root.requestFullscreen || root.webkitRequestFullscreen || (() => {})).call(root);
    } catch (_) {}
  }

  /* ----------------------------------------------------------------- open */
  let timers = [];
  function openPlay() {
    if (!root) build();
    if (isOpen) return;
    isOpen = true;
    root.hidden = false;
    document.body.classList.add("playing");
    root.dataset.touch = touchOn() ? "1" : "0";
    PS = D.S;
    resize();
    renderLayer();
    renderToolbar();
    renderKeys();
    updateHud();
    try { history.replaceState(null, "", location.pathname + "#play"); } catch (_) {}
    api("/api/play/heartbeat", {});
    keepAwake();
    timers.push(setInterval(() => api("/api/play/heartbeat", {}), 8000));
    timers.push(setInterval(moveTick, 200));
    worldLoop(); liveLoop();
    raf = requestAnimationFrame(frame);
    if (!store.get("danilabs.play.tips", false)) setTimeout(() => isOpen && openTips(), 900);
  }

  async function closePlay() {
    if (!isOpen) return;
    isOpen = false;
    timers.forEach(clearInterval); timers = []; clearTimeout(worldT); clearTimeout(liveT);
    cancelAnimationFrame(raf);
    releaseAll(); dest = null; try { wakeLock && wakeLock.release(); } catch (_) {} wakeLock = null;
    root.hidden = true;
    document.body.classList.remove("playing");
    closeInventory(); closeMenu(); closeChat(); stopEdit(); closePlaces(); if (winMode) closeWin();
    if (document.fullscreenElement) try { document.exitFullscreen(); } catch (_) {}
    try { history.replaceState(null, "", location.pathname); } catch (_) {}
    const r = await api("/api/control", { action: "resume" });
    toast(r && r.success ? "Automation resumed" : (r && r.msg) || "Could not resume", r && r.success ? "ok" : "err");
  }

  // keep the phone screen on while playing
  let wakeLock = null;
  async function keepAwake() { try { if (navigator.wakeLock && isOpen && !wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); } } catch (_) {} }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && isOpen) keepAwake(); });

  /* -------------------------------------------------------- world + render */
  let snap = null, off = null, offCell = 10, snapPpb = 16;
  let snapFx = null;
  let live = { me: null, entities: new Map() };
  let view2 = { x: 0, z: 0, yaw: 0, init: false };
  let dest = null, hover = null, target = null, targetAt = 0, raf = 0, worldT = 0, liveT = 0, worldErr = "";

  const needR = () => {
    const w = cv.clientWidth || 800, hh = cv.clientHeight || 400;
    return clamp(Math.ceil(Math.max(w, hh) / 2 / ppb) + 2, 6, 28);
  };
  const minPpb = () => Math.max(5, Math.ceil(Math.max(cv.clientWidth, cv.clientHeight) / 2 / 26));

  async function worldLoop() {
    if (!isOpen) return;
    let delay = 700;
    try {
      const r = await api(`/api/world?r=${needR()}&mode=${mode}`);
      if (r && r.success !== false && r.pal) { snap = r; worldErr = ""; buildSnapshot(); }
      else { worldErr = (r && r.msg) || "No answer from the bot server"; delay = 1500; }
    } catch (_) { delay = 1500; }
    if (isOpen) worldT = setTimeout(worldLoop, delay);
  }
  async function liveLoop() {
    if (!isOpen) return;
    try {
      const r = await api(`/api/world?light=1&r=${needR()}`);
      if (r && r.success !== false && r.me) {
        live.me = r.me;
        const seen = new Set();
        for (const e of r.entities) {
          seen.add(e.id);
          const old = live.entities.get(e.id);
          if (old) Object.assign(old, { tx: e.x, tz: e.z, ty: e.y, yaw: e.yaw, name: e.name, type: e.type, kind: e.kind });
          else live.entities.set(e.id, { ...e, tx: e.x, tz: e.z, ty: e.y });
        }
        for (const id of [...live.entities.keys()]) if (!seen.has(id)) live.entities.delete(id);
      }
    } catch (_) {}
    if (isOpen) liveT = setTimeout(liveLoop, 160);
  }

  function buildSnapshot() {
    const s = snap, n = s.size;
    off = off || document.createElement("canvas");
    off.width = n * offCell; off.height = n * offCell;
    const o = off.getContext("2d");
    o.fillStyle = "#0a0d14"; o.fillRect(0, 0, off.width, off.height);
    const cols = s.palette.map(colorOf);
    snapFx = { lava: [], water: [], icons: [], danger: [] };
    const hAt = (i, fallback) => (i >= 0 && s.pal[i] !== -1 ? s.hs[i] : fallback);
    for (let zi = 0; zi < n; zi++) {
      for (let xi = 0; xi < n; xi++) {
        const i = zi * n + xi, p = s.pal[i];
        const px = xi * offCell, py = zi * offCell;
        if (p === -1) {
          o.fillStyle = (xi + zi) % 2 ? "#10141d" : "#0d1018";
          o.fillRect(px, py, offCell, offCell);
          continue;
        }
        const hh = s.hs[i];
        const hn = zi > 0 ? hAt(i - n, hh) : hh, hw = xi > 0 ? hAt(i - 1, hh) : hh;
        let k = 1 + clamp((hh - hn) * 0.07 + (hh - hw) * 0.035, -0.3, 0.3);
        const name = s.palette[p];
        let c = cols[p];
        if (s.ws[i] > 0) {
          const a = clamp(0.4 + s.ws[i] * 0.1, 0.4, 0.88);
          c = [c[0] * (1 - a) + WATER[0] * a, c[1] * (1 - a) + WATER[1] * a, c[2] * (1 - a) + WATER[2] * a];
          k = 1 + clamp((hh - hn) * 0.02, -0.1, 0.1);
        }
        o.fillStyle = rgb(c, k);
        o.fillRect(px, py, offCell, offCell);
        // cheap deterministic "texture"
        let hs2 = (s.bx + xi) * 73856093 ^ (s.bz + zi) * 19349663 ^ hh * 83492791;
        for (let t = 0; t < 4; t++) {
          hs2 = (hs2 * 1103515245 + 12345) & 0x7fffffff;
          const tx = hs2 % (offCell - 2), ty = (hs2 >> 8) % (offCell - 2);
          o.fillStyle = (hs2 >> 4) & 1 ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.09)";
          o.fillRect(px + tx, py + ty, 2, 2);
        }
        const cc = offCell;
        if (name === "lava") { o.fillStyle = "rgba(255,200,60,.25)"; o.fillRect(px + 2, py + 2, 4, 3); snapFx.lava.push({ x: xi, z: zi }); snapFx.danger.push({ x: xi, z: zi }); }
        else if (s.ws[i] > 0 || name === "water") snapFx.water.push({ x: xi, z: zi, d: s.ws[i] });
        else if (DANGER_RE.test(name)) snapFx.danger.push({ x: xi, z: zi });
        // trees: round canopy, trunk dot if one stands under it
        if (/_leaves$/.test(name)) {
          o.fillStyle = "rgba(8,48,14,.38)"; o.beginPath(); o.arc(px + cc / 2, py + cc / 2, cc * 0.52, 0, 7); o.fill();
          o.strokeStyle = "rgba(4,30,8,.55)"; o.lineWidth = 1; o.stroke();
          if (s.lg && s.lg[i]) { o.fillStyle = "#6b4423"; o.beginPath(); o.arc(px + cc / 2, py + cc / 2, cc * 0.16, 0, 7); o.fill(); }
          snapFx.icons.push({ x: xi, z: zi, icon: "🌳", t: "tree" });
        } else if (/_(log|wood)$/.test(name)) {
          o.strokeStyle = "rgba(60,36,16,.75)"; o.lineWidth = 1.5; o.beginPath(); o.arc(px + cc / 2, py + cc / 2, cc * 0.3, 0, 7); o.stroke();
          snapFx.icons.push({ x: xi, z: zi, icon: "🪵", t: "log" });
        }
        // ores, chests, doors... get an emoji when you zoom in
        if (!/_leaves$|_log$|_wood$/.test(name) && s.ws[i] === 0) {
          const dd = describe({ name, water: 0, y: hh });
          if (dd && (dd.cat === "ore" || dd.cat === "util" || dd.cat === "danger")) snapFx.icons.push({ x: xi, z: zi, icon: dd.icon, t: dd.cat });
        }
        // decorations on top of the ground
        if (s.dc && s.dc[i] >= 0 && s.ws[i] === 0 && name !== "lava") {
          const dn = s.palette[s.dc[i]], k = decoOf(dn);
          if (k) {
            let r2 = ((s.bx + xi) * 374761393 + (s.bz + zi) * 668265263) >>> 0;
            const rr = () => { r2 = (r2 * 1103515245 + 12345) & 0x7fffffff; return r2; };
            if (k.label === "Flowers") {
              const col = /poppy|rose|red/.test(dn) ? "#ef4444" : /dandelion|sunflower|yellow/.test(dn) ? "#facc15" : /blue|cornflower|bluet/.test(dn) ? "#60a5fa" : /allium|lilac|purple|orchid/.test(dn) ? "#c084fc" : /orange/.test(dn) ? "#fb923c" : "#f9a8d4";
              o.fillStyle = col; for (let t = 0; t < 2; t++) o.fillRect(px + 1 + (rr() % (cc - 3)), py + 1 + (rr() % (cc - 3)), 2, 2);
            } else if (k.label === "Torch") {
              o.fillStyle = "rgba(255,190,60,.35)"; o.beginPath(); o.arc(px + cc / 2, py + cc / 2, cc * 0.45, 0, 7); o.fill();
              o.fillStyle = "#ffe066"; o.fillRect(px + cc / 2 - 1.5, py + cc / 2 - 1.5, 3, 3);
              snapFx.icons.push({ x: xi, z: zi, icon: "🔦", t: "torch" });
            } else if (k.label === "Sapling") { o.fillStyle = "#4ade80"; o.fillRect(px + cc / 2 - 1, py + cc / 2 - 2, 3, 4); }
            else if (k.label === "Mushroom") { o.fillStyle = "#dc2626"; o.fillRect(px + cc / 2 - 2, py + cc / 2 - 2, 4, 3); }
            else if (k.label.startsWith("Tall")) { o.fillStyle = "rgba(30,110,30,.75)"; for (let t = 0; t < 3; t++) o.fillRect(px + 1 + (rr() % (cc - 3)), py + 1 + (rr() % (cc - 4)), 1, 3); }
          }
        }
        // steep drops get a dark edge on the side that falls away
        if (!(s.ws[i] > 0)) {
          const lower = (j, ok) => ok && s.pal[j] !== -1 && !(s.ws[j] > 0) && hh - s.hs[j] >= 3;
          o.fillStyle = "rgba(0,0,0,.6)";
          if (lower(i - n, zi > 0)) o.fillRect(px, py, cc, 2);
          if (lower(i + n, zi < n - 1)) o.fillRect(px, py + cc - 2, cc, 2);
          if (lower(i - 1, xi > 0)) o.fillRect(px, py, 2, cc);
          if (lower(i + 1, xi < n - 1)) o.fillRect(px + cc - 2, py, 2, cc);
        }
      }
    }
    snapPpb = ppb;
  }

  function resize() {
    if (!root || root.hidden) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth, hh = cv.clientHeight;
    if (!w || !hh) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ppb = clamp(ppb, minPpb(), 48);
    if (orient() !== curOrient && !editing) { curOrient = orient(); touchCfg = loadTouch(); renderLayer(); }
    layoutLayer();
  }

  function frame() {
    if (!isOpen) return;
    raf = requestAnimationFrame(frame);
    pollGamepad();
    const W = cv.clientWidth, H = cv.clientHeight;
    ctx.fillStyle = "#07090e"; ctx.fillRect(0, 0, W, H);
    const me = live.me || (PS && PS.position) || null;
    const w = ui["pl-wait"];
    const online = !!(PS && PS.connected);
    const hasBlocks = snap && snap.pal.some((v) => v !== -1);
    const msg = !online ? "" : worldErr ? `Can't read the world: ${worldErr}` : !snap ? "Loading the blocks around the bot…" : !hasBlocks ? "The server hasn't sent the terrain yet - wait a few seconds." : "";
    w.hidden = !msg; if (msg && w.textContent !== msg) w.textContent = msg;
    if (!me) return;
    if (!view2.init) { view2.x = me.x; view2.z = me.z; view2.init = true; }
    view2.x += (me.x - view2.x) * 0.35; view2.z += (me.z - view2.z) * 0.35;
    view2.yaw = me.yaw;
    const sx = (x) => W / 2 + (x - view2.x) * ppb, sz = (z) => H / 2 + (z - view2.z) * ppb;

    if (snap && off) {
      const x0 = snap.bx - snap.r, z0 = snap.bz - snap.r;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, sx(x0), sz(z0), snap.size * ppb, snap.size * ppb);
      if (snapFx) drawFx(sx, sz, x0, z0, me);
      if (view.grid && ppb >= 12) {
        ctx.strokeStyle = "rgba(0,0,0,.18)"; ctx.lineWidth = 1; ctx.beginPath();
        for (let i = 0; i <= snap.size; i++) {
          ctx.moveTo(sx(x0 + i), sz(z0)); ctx.lineTo(sx(x0 + i), sz(z0 + snap.size));
          ctx.moveTo(sx(x0), sz(z0 + i)); ctx.lineTo(sx(x0 + snap.size), sz(z0 + i));
        }
        ctx.stroke();
      }
      if (view.chunks) {
        ctx.strokeStyle = "rgba(120,200,255,.35)"; ctx.setLineDash([5, 5]); ctx.lineWidth = 1; ctx.beginPath();
        for (let x = Math.ceil(x0 / 16) * 16; x <= x0 + snap.size; x += 16) { ctx.moveTo(sx(x), 0); ctx.lineTo(sx(x), H); }
        for (let z = Math.ceil(z0 / 16) * 16; z <= z0 + snap.size; z += 16) { ctx.moveTo(0, sz(z)); ctx.lineTo(W, sz(z)); }
        ctx.stroke(); ctx.setLineDash([]);
      }
    }

    // entities
    ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "center";
    for (const e of live.entities.values()) {
      e.x += (e.tx - e.x) * 0.3; e.z += (e.tz - e.z) * 0.3;
      const x = sx(e.x), z = sz(e.z);
      if (x < -20 || z < -20 || x > W + 20 || z > H + 20) continue;
      const kind = String(e.kind || "").toLowerCase();
      let col = "#9aa3b2", r = Math.max(4, ppb * 0.32);
      if (e.type === "player") col = "#38bdf8";
      else if (kind.includes("hostile")) col = "#f87171";
      else if (kind.includes("passive") || e.type === "animal") col = "#4ade80";
      else if (kind.includes("drop") || e.name === "item" || e.type === "object") { col = "#fbbf24"; r = Math.max(3, ppb * 0.2); }
      ctx.beginPath(); ctx.fillStyle = col; ctx.arc(x, z, r, 0, 7); ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(0,0,0,.65)"; ctx.stroke();
      if (view.names && (e.type === "player" || ppb >= 14) && e.name && e.name !== "item") {
        ctx.fillStyle = "rgba(0,0,0,.7)"; ctx.fillText(e.name, x + 1, z - r - 4 + 1);
        ctx.fillStyle = "#fff"; ctx.fillText(e.name, x, z - r - 4);
      }
    }

    // destination of a tap-to-walk: dashed line + pulsing ring, until you arrive
    if (dest) {
      const dd = Math.hypot(me.x - dest.x, me.z - dest.z);
      if (dd < 1.3 || performance.now() - dest.t > 90000) dest = null;
      else {
        const tx = sx(dest.x), tz = sz(dest.z), pulse = (performance.now() % 1000) / 1000;
        ctx.save(); ctx.setLineDash([6, 6]); ctx.strokeStyle = "rgba(253,224,71,.8)"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(sx(me.x), sz(me.z)); ctx.lineTo(tx, tz); ctx.stroke(); ctx.restore();
        ctx.beginPath(); ctx.arc(tx, tz, ppb * (0.35 + pulse * 0.5), 0, 7); ctx.strokeStyle = `rgba(253,224,71,${1 - pulse})`; ctx.lineWidth = 3; ctx.stroke();
        ctx.beginPath(); ctx.arc(tx, tz, Math.max(4, ppb * 0.25), 0, 7); ctx.fillStyle = "#fde047"; ctx.fill();
      }
    }
    const fab = ui["pl-stopfab"]; if (fab.hidden === !!dest) fab.hidden = !dest;

    // target + hover
    if (target && performance.now() - targetAt < 1800) outlineCell(sx, sz, target.x, target.z, "#fde047", 2.5);
    if (hover && !touchOn()) outlineCell(sx, sz, hover.x, hover.z, "rgba(255,255,255,.9)", 1.5);

    // the bot
    const bx = sx(me.x), bz = sz(me.z), s = Math.max(9, ppb * 0.55);
    ctx.save(); ctx.translate(bx, bz); ctx.rotate(-me.yaw);
    ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.75, s * 0.8); ctx.lineTo(0, s * 0.4); ctx.lineTo(-s * 0.75, s * 0.8); ctx.closePath();
    ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#16a34a"; ctx.stroke();
    ctx.restore();

    // compass
    ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.font = "700 12px system-ui, sans-serif";
    ctx.fillText("N", W / 2, 14); ctx.fillText("S", W / 2, H - 4);
    ctx.textAlign = "left"; ctx.fillText("W", 6, H / 2); ctx.textAlign = "right"; ctx.fillText("E", W - 6, H / 2);
  }
  // moving water, glowing lava, danger outlines, icons, and the "lava nearby" warning
  function drawFx(sx, sz, x0, z0, me) {
    const t = performance.now() / 1000, W = cv.clientWidth, H = cv.clientHeight;
    const vis = (px, pz) => px > -ppb && pz > -ppb && px < W && pz < H;
    if (view.anim && ppb >= 8) {
      ctx.fillStyle = "rgba(255,255,255,.28)";
      for (const c of snapFx.water) {
        const px = sx(x0 + c.x), pz = sz(z0 + c.z); if (!vis(px, pz)) continue;
        const ph = (t * 0.6 + ((c.x * 7 + c.z * 13) % 10) / 10) % 1;
        ctx.fillRect(px + ph * ppb * 0.7, pz + ppb * (0.25 + ((c.x + c.z) % 3) * 0.25), ppb * 0.28, Math.max(1, ppb * 0.07));
      }
    }
    for (const c of snapFx.lava) {
      const px = sx(x0 + c.x), pz = sz(z0 + c.z); if (!vis(px, pz)) continue;
      const a = view.anim ? 0.2 + 0.18 * Math.sin(t * 3 + c.x * 0.7 + c.z * 0.5) : 0.25;
      ctx.fillStyle = `rgba(255,170,30,${a})`; ctx.fillRect(px, pz, ppb, ppb);
    }
    if (view.danger && ppb >= 7) {
      ctx.lineWidth = 2; ctx.strokeStyle = `rgba(255,60,40,${0.55 + 0.35 * Math.sin(t * 5)})`;
      for (const c of snapFx.danger) {
        const px = sx(x0 + c.x), pz = sz(z0 + c.z); if (!vis(px, pz)) continue;
        ctx.strokeRect(px + 1, pz + 1, ppb - 2, ppb - 2);
      }
    }
    if (view.icons && ppb >= 16) {
      ctx.font = `${Math.round(ppb * 0.6)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      for (const c of snapFx.icons) {
        if (c.t === "tree" && ppb < 22) continue;
        const px = sx(x0 + c.x), pz = sz(z0 + c.z); if (!vis(px, pz)) continue;
        ctx.fillText(c.icon, px + ppb / 2, pz + ppb / 2 + 1);
      }
      ctx.textBaseline = "alphabetic";
    }
    // warning when the bot is close to lava / fire / cactus
    let best = Infinity;
    for (const c of snapFx.danger) { const d = Math.hypot(x0 + c.x + 0.5 - me.x, z0 + c.z + 0.5 - me.z); if (d < best) best = d; }
    const wn = ui["pl-warn"];
    if (wn) {
      const txt = best < 5 ? `⚠ Danger ${best < 1.6 ? "RIGHT NEXT TO YOU" : Math.round(best) + " blocks away"} (lava / fire / cactus)` : "";
      wn.hidden = !txt; if (txt && wn.textContent !== txt) wn.textContent = txt;
    }
  }
  function outlineCell(sx, sz, x, z, color, w) {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.strokeRect(sx(x) + 1, sz(z) + 1, ppb - 2, ppb - 2);
  }

  /* ---------------------------------------------------------- map pointer */
  const ptrs = new Map(), taps = new Map();
  let pinch = 0, pinched = false;
  function toWorld(e) {
    const rect = cv.getBoundingClientRect();
    return { x: Math.floor(view2.x + (e.clientX - rect.left - rect.width / 2) / ppb), z: Math.floor(view2.z + (e.clientY - rect.top - rect.height / 2) / ppb),
      fx: view2.x + (e.clientX - rect.left - rect.width / 2) / ppb, fz: view2.z + (e.clientY - rect.top - rect.height / 2) / ppb };
  }
  function cellAt(x, z) {
    if (!snap) return null;
    const xi = x - snap.bx + snap.r, zi = z - snap.bz + snap.r;
    if (xi < 0 || zi < 0 || xi >= snap.size || zi >= snap.size) return null;
    const i = zi * snap.size + xi;
    if (snap.pal[i] === -1) return { i, unknown: true };
    const n = snap.size, hh = snap.hs[i];
    let drop = 0;
    for (const j of [i - 1, i + 1, i - n, i + n]) if (j >= 0 && j < snap.pal.length && snap.pal[j] !== -1 && !(snap.ws[j] > 0)) drop = Math.max(drop, hh - snap.hs[j]);
    return { i, name: snap.palette[snap.pal[i]], y: hh, water: snap.ws[i], deco: snap.dc && snap.dc[i] >= 0 ? snap.palette[snap.dc[i]] : null, trunk: !!(snap.lg && snap.lg[i]), cliff: drop >= 3 ? drop : 0 };
  }
  function bindCanvas() {
    cv.addEventListener("contextmenu", (e) => e.preventDefault());
    cv.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(ppb * (e.deltaY < 0 ? 1.12 : 0.89)); }, { passive: false });
    cv.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse") {
        const w = toWorld(e); hover = { x: w.x, z: w.z };
        const c = cellAt(w.x, w.z);
        ui["pl-info"].textContent = c ? infoText(c, w) : "";
      }
      if (hold && hold.id === e.pointerId) hold.e = e;
      if (ptrs.has(e.pointerId)) {
        ptrs.set(e.pointerId, e);
        if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
          if (pinch) setZoom(ppb * (d / pinch));
          pinch = d; pinched = true;
        }
      }
    });
    cv.addEventListener("pointerleave", () => { hover = null; ui["pl-info"].textContent = ""; });
    cv.addEventListener("pointerdown", (e) => {
      cv.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, e);
      if (ptrs.size === 1) pinched = false;
      if (e.pointerType === "mouse") { e.preventDefault(); mapClick(e); startHold(e); }
      else {
        const d = { t: performance.now(), x: e.clientX, y: e.clientY, long: false };
        taps.set(e.pointerId, d);
        const tt = toolFor(e);
        if (tt === "mine" || tt === "place") d.timer = setTimeout(() => { if (taps.get(e.pointerId) === d && !pinched) { d.long = true; mapClick(hold ? hold.e : e); startHold(hold ? hold.e : e); } }, 450);
      }
    });
    const up = (e) => {
      const d = taps.get(e.pointerId);
      if (d) clearTimeout(d.timer);
      stopHold();
      taps.delete(e.pointerId); ptrs.delete(e.pointerId); pinch = 0;
      if (e.pointerType !== "mouse" && d && !d.long && !pinched && performance.now() - d.t < 400 && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 12) mapClick(e);
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", (e) => { const d = taps.get(e.pointerId); if (d) clearTimeout(d.timer); stopHold(); ptrs.delete(e.pointerId); taps.delete(e.pointerId); pinch = 0; });
  }
  function setZoom(v) { ppb = clamp(v, minPpb(), 48); store.set("danilabs.play.zoom", ppb); }

  function toolFor(e) {
    if (e.pointerType === "mouse") { if (e.button === 2) return "place"; if (e.button === 1) return "use"; if (e.altKey) return "mine"; }
    return tool;
  }
  let hold = null, infoT = 0, dangerTap = null;
  function startHold(e) {
    stopHold();
    const t = toolFor(e);
    if (t !== "mine" && t !== "place") return;
    hold = { id: e.pointerId, e, timer: setInterval(() => hold && mapClick(hold.e), 900) };
  }
  function stopHold() { if (hold) { clearInterval(hold.timer); hold = null; } }

  async function mapClick(e) {
    if (editing) return;
    const w = toWorld(e);
    const t = toolFor(e);
    const c = cellAt(w.x, w.z);
    target = { x: w.x, z: w.z }; targetAt = performance.now();
    if (t === "attack") {
      let best = null, bd = 1.1;
      for (const en of live.entities.values()) { const d = Math.hypot(en.x - w.fx, en.z - w.fz); if (d < bd) { bd = d; best = en; } }
      return res(await api("/api/play/attack", best ? { id: best.id } : {}));
    }
    if (!c || c.unknown) return say("That area isn't loaded yet", false);
    if (t === "info") {
      const ic = infoText(c, w); ui["pl-info"].textContent = ic; clearTimeout(infoT); infoT = setTimeout(() => (ui["pl-info"].textContent = ""), 9000);
      const dd = describe(c); return say(`${dd.icon} ${dd.label}${dd.note ? " · " + dd.note : ""}`, !dd.danger);
    }
    if (t === "walk") {
      const dd = describe(c);
      if (dd && dd.danger) {
        const same = dangerTap && dangerTap.x === w.x && dangerTap.z === w.z && performance.now() - dangerTap.t < 4000;
        if (!same) { dangerTap = { x: w.x, z: w.z, t: performance.now() }; return say(`⚠ ${dd.label} - tap the same spot again to walk anyway`, false); }
      }
      const r = await api("/api/control", { action: "goto", x: w.x + 0.5, y: c.y + 1, z: w.z + 0.5 });
      if (r && r.success) dest = { x: w.x + 0.5, z: w.z + 0.5, t: performance.now() };
      return res(r, `Walking to ${w.x}, ${c.y + 1}, ${w.z}`);
    }
    const kind = { mine: "dig", place: "place", use: "use" }[t];
    say(t === "mine" ? "Mining…" : "…", true);
    res(await api("/api/play/interact", { kind, x: w.x, y: c.y, z: w.z }));
  }
  function res(r, okMsg) { if (!r) return; say(r.success ? okMsg || r.msg || "OK" : r.msg || "Failed", !!r.success); }
  let msgTimer = 0;
  function say(text, ok) {
    const m = ui["pl-msg"]; m.textContent = text; m.className = "pl-msg show " + (ok ? "ok" : "err");
    clearTimeout(msgTimer); msgTimer = setTimeout(() => (m.className = "pl-msg"), 2600);
  }

  /* ------------------------------------------------------ 3D view extras */
  let miniOn = store.get("danilabs.play.mini", true) !== false, ldTimer = 0, ldStart = 0, lastHp = null, hurtT = 0, lastMini = "";
  function watch3d() {
    clearInterval(ldTimer); ldStart = Date.now();
    ui["pl-3dload"].hidden = false; ui["pl-3dretry"].hidden = true; ui["pl-3dload-t"].textContent = "Loading 3D world…";
    ldTimer = setInterval(() => {
      let ok = false;
      try { const d = ui["pl-3d"].contentDocument; ok = !!(d && d.querySelector("canvas")); } catch (_) {}
      if (ok) { ui["pl-3dload"].hidden = true; clearInterval(ldTimer); }
      else if (Date.now() - ldStart > 15000) { ui["pl-3dload-t"].textContent = "3D is taking long."; ui["pl-3dretry"].hidden = false; clearInterval(ldTimer); }
    }, 500);
  }
  // Third person lets the viewer page receive the mouse (orbit/zoom), so keystrokes typed in it are passed on to Manual Play.
  function fwdKeys() {
    try {
      const w = ui["pl-3d"].contentWindow; if (!w || w.__dlFwd) return; w.__dlFwd = true;
      const pass = (e) => {
        if (e.key === "F5" || e.key === "F12" || e.key === "F11") return;
        dispatchEvent(new KeyboardEvent(e.type, { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, repeat: e.repeat, bubbles: true, cancelable: true }));
        if (/^(Space|Arrow|Tab)/.test(e.code)) e.preventDefault();
      };
      w.addEventListener("keydown", pass); w.addEventListener("keyup", pass);
    } catch (_) { /* the viewer is not same-origin (should not happen behind the proxy) */ }
  }
  function reload3d() {
    const v = PS && PS.viewer; if (!v || !v.ready) return;
    ui["pl-3d"].removeAttribute("src");
    setTimeout(() => { ui["pl-3d"].setAttribute("src", v.path); watch3d(); }, 150);
  }
  function updateExtras(show3d) {
    const V = PS && PS.vitals;
    // minimap (the 2D map, shrunk into a corner) + 3D-only buttons
    ui["pl-mini"].hidden = ui["pl-3dreload"].hidden = ui["pl-cam"].hidden = !show3d;
    ui["pl-mini"].classList.toggle("on", miniOn);
    const mm = show3d && miniOn ? "1" : "0";
    root.dataset.mini = mm;
    if (mm !== lastMini) { lastMini = mm; requestAnimationFrame(resize); }
    // red flash when hurt, slow pulse when health is low
    const hp = V && V.health;
    if (hp != null) {
      if (lastHp != null && hp < lastHp) { ui["pl-fx"].classList.add("hurt"); clearTimeout(hurtT); hurtT = setTimeout(() => ui["pl-fx"].classList.remove("hurt"), 450); }
      lastHp = hp;
      ui["pl-fx"].classList.toggle("low", hp > 0 && hp <= 6);
    }
  }

  /* ------------------------------------------------- Minecraft-style 3D input */
  const is3d = () => !!root && root.dataset.v3d === "1";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const holds = {};
  let lookAcc = { x: 0, y: 0 }, lookTimer = 0;
  const locked = () => !!ui["pl-3dpad"] && document.pointerLockElement === ui["pl-3dpad"];
  function updateLockHint() {
    const el = ui["pl-lockhint"]; if (!el) return;
    el.hidden = locked() || touchOn() || !matchMedia("(pointer: fine)").matches;
  }
  function stopHold(kind) { if (holds[kind]) holds[kind].on = false; delete holds[kind]; }
  function stopHolds() { stopHold("left"); stopHold("right"); }
  function startHold(kind) {
    stopHold(kind);
    const tok = { on: true }; holds[kind] = tok;
    (async () => {
      let told = false;
      while (tok.on && isOpen && is3d()) {
        const r = await api("/api/play/cursor", { kind });
        if (!tok.on) break;
        if (r && r.success && kind === "right" && /^Used/.test(r.msg || "")) setTimeout(refreshState, 250);
        if (r && !r.success) { if (!told) { told = true; say(r.msg || "Can't do that", false); } await sleep(220); }
        else if (kind === "right" && !(r && /^Placed/.test(r.msg || ""))) break; // doors / chests: one use per click, like Minecraft
        else await sleep(kind === "left" ? 40 : 240);
      }
      if (holds[kind] === tok) delete holds[kind];
    })();
  }
  function sendLook() {
    if (!lookAcc.x && !lookAcc.y) return;
    const dyaw = -lookAcc.x, dpitch = -lookAcc.y; lookAcc = { x: 0, y: 0 };
    api("/api/control", { action: "look", dyaw, dpitch });
  }
  function bindPad() {
    const pad = ui["pl-3dpad"];
    const touches = new Map();
    pad.addEventListener("contextmenu", (e) => e.preventDefault());
    pad.addEventListener("pointerdown", (e) => {
      if (editing) return;
      if (e.pointerType === "mouse") {
        if (!locked()) { try { pad.requestPointerLock(); } catch (_) {} return; }
        e.preventDefault();
        if (e.button === 0) startHold("left"); else if (e.button === 2) startHold("right");
        return;
      }
      // touch (like PojavLauncher): drag = look, quick tap = place / use, press and hold = break / attack
      pad.setPointerCapture(e.pointerId);
      const t = { x: e.clientX, y: e.clientY, moved: 0, held: false, timer: 0 };
      t.timer = setTimeout(() => { if (t.moved < 10) { t.held = true; buzz(); startHold("left"); } }, 380);
      touches.set(e.pointerId, t);
    });
    pad.addEventListener("pointermove", (e) => {
      const t = touches.get(e.pointerId); if (!t) return;
      const dx = e.clientX - t.x, dy = e.clientY - t.y; t.x = e.clientX; t.y = e.clientY;
      t.moved += Math.abs(dx) + Math.abs(dy);
      lookAcc.x += dx * 0.28; lookAcc.y += dy * 0.28;
    });
    const end = (e) => {
      const t = touches.get(e.pointerId);
      if (t) { clearTimeout(t.timer); touches.delete(e.pointerId); if (t.held) stopHold("left"); else if (t.moved < 10 && e.type === "pointerup") api("/api/play/cursor", { kind: "right" }).then((r) => { if (r && !r.success) say(r.msg || "Can't do that", false); }); return; }
      if (e.pointerType === "mouse") { if (e.button === 0) stopHold("left"); else if (e.button === 2) stopHold("right"); }
    };
    pad.addEventListener("pointerup", end); pad.addEventListener("pointercancel", end);
    document.addEventListener("mousemove", (e) => { if (locked()) { lookAcc.x += e.movementX * 0.14; lookAcc.y += e.movementY * 0.14; } });
    document.addEventListener("pointerlockchange", () => { if (!locked()) stopHolds(); updateLockHint(); });
    pad.addEventListener("wheel", (e) => { e.preventDefault(); const n = (((PS && PS.heldSlot) || 0) + (e.deltaY > 0 ? 1 : 8)) % 9; api("/api/control", { action: "hotbar", slot: n }).then(refreshState); }, { passive: false });
    lookTimer = setInterval(() => { if (isOpen && is3d()) sendLook(); else lookAcc = { x: 0, y: 0 }; }, 60);
    addEventListener("blur", stopHolds);
  }

  /* -------------------------------------------------------------- movement */
  const down = new Set();       // key codes held
  const act = { jump: false, sneak: false, sprint: false };
  let stickVec = { x: 0, y: 0 };
  let moving = false, lastSent = 0, lastKey = "", jumpHeld = false, jumpTimer = 0;

  function dirVec() {
    const k = (a, alt) => down.has(keys[a]) || down.has(alt);
    let dx = (k("right", "ArrowRight") ? 1 : 0) - (k("left", "ArrowLeft") ? 1 : 0);
    let dz = (k("down", "ArrowDown") ? 1 : 0) - (k("up", "ArrowUp") ? 1 : 0);
    if (Math.hypot(gp.x, gp.y) > 0.25) { dx = gp.x; dz = gp.y; }
    if (Math.hypot(stickVec.x, stickVec.y) > 0.25) { dx = stickVec.x; dz = stickVec.y; }
    return { dx, dz };
  }
  const stickFull = () => opts.sprintPush && Math.hypot(stickVec.x, stickVec.y) > 0.92;
  const wantSprint = () => act.sprint || stickFull() || gp.sprint;
  function moveTick() {
    if (!isOpen || editing) return;
    const { dx, dz } = dirVec();
    const nz = Math.abs(dx) > 0.01 || Math.abs(dz) > 0.01;
    const key = `${Math.sign(dx)}${Math.sign(dz)}${wantSprint()}`;
    const now = performance.now();
    if (nz) {
      dest = null; // steering by hand cancels a tap-to-walk
      if (key !== lastKey || now - lastSent > 350) { lastKey = key; lastSent = now; moving = true; api("/api/play/move", { dx, dz, sprint: wantSprint(), rel: is3d() }); }
    } else if (moving) { moving = false; lastKey = ""; api("/api/play/move", { dx: 0, dz: 0 }); }
  }
  function setJump(on) {
    if (on === jumpHeld) return;
    jumpHeld = on; clearInterval(jumpTimer);
    api("/api/control", { control: "jump", state: on });
    if (on) jumpTimer = setInterval(() => api("/api/control", { control: "jump", state: true }), 400);
    updateButtons();
  }
  function setSneak(on) {
    act.sneak = on; api("/api/control", { control: "sneak", state: on, latch: true }); updateButtons();
  }
  function releaseAll() {
    down.clear(); stickVec = { x: 0, y: 0 };
    if (moving) { moving = false; api("/api/play/move", { dx: 0, dz: 0 }); }
    setJump(false);
    if (act.sneak) setSneak(false);
    if (act.sprint) { act.sprint = false; }
  }

  /* --------------------------------------------------------------- actions */
  function run(a, ev) {
    if ((a === "inv" || a === "chat" || a === "menu") && locked()) document.exitPointerLock();
    if (is3d() && TOOLS[a]) {
      if (a === "tMine") startHold("left"), setTimeout(() => stopHold("left"), 60);
      else if (a === "tPlace" || a === "tUse") startHold("right");
      else say("This tool is for the 2D map - not used in 3D", false);
      return;
    }
    switch (a) {
      case "sprint": act.sprint = !act.sprint; say(act.sprint ? "Sprint on" : "Sprint off", true); updateButtons(); break;
      case "sneak": setSneak(!act.sneak); break;
      case "inv": if (winMode) closeWin(); else invOpen ? closeInventory() : openInventory(); break;
      case "places": ui["pl-wp-win"].hidden ? openPlaces() : closePlaces(); break;
      case "chat": openChat(); break;
      case "drop": dropHeld(ev && ev.shiftKey); break;
      case "eat": api("/api/control", { action: "eat" }).then((r) => res(r)); break;
      case "attack": api("/api/play/attack", {}).then((r) => res(r)); break;
      case "zoomIn": setZoom(ppb * 1.25); break;
      case "zoomOut": setZoom(ppb * 0.8); break;
      case "farm": {
        const on = !!(PS && PS.farm && PS.farm.enabled);
        api("/api/farm", on ? { action: "off" } : { action: "set", start: true }).then((r) => {
          say(r.success ? (on ? "Stone farm stopped" : "Stone farm on - hands off, it mines what you are looking at. Press ⛏ again to stop") : (r.msg || "Could not start the farm"), true);
          refreshState();
        });
        break;
      }
      case "camera": {
        const v = PS && PS.viewer;
        if (!v || !v.ready) { say("3D is not running", true); break; }
        say(v.firstPerson ? "Third person: drag to orbit, wheel to zoom. U = back to first person" : "Switching to first person…", true);
        ui["pl-3dload"].hidden = false; ui["pl-3dretry"].hidden = true; ui["pl-3dload-t"].textContent = "Switching camera…";
        api("/api/play/camera", { mode: "toggle" }).then(() => { setTimeout(() => { reload3d(); refreshState(); }, 1300); });
        break;
      }
      case "view3d": {
        const v = PS && PS.viewer;
        say(v && v.ready ? "Manual Play is 3D - move with WASD / the stick" : !v ? "Waiting for the bot…" : !v.installed ? "3D needs prismarine-viewer: run npm install, then restart" : !v.enabled ? "3D is switched off (viewer.enabled)" : `3D is not running${v.error ? ": " + v.error : ""} - showing the 2D map`, true);
        break;
      }
      case "mode": mode = mode === "surface" ? "inside" : "surface"; store.set("danilabs.play.mode", mode); updateHud(); say(mode === "inside" ? "Inside view – shows up to head height (caves, houses)" : "Surface view – first block from above", true); break;
      case "stop": releaseAll(); dest = null; api("/api/control", { action: "stop" }); say("Stopped", true); break;
      case "menu": openMenu(); break;
      case "legend": toggleLegend(); break;
      default: if (TOOLS[a]) { tool = TOOLS[a]; renderToolbar(); updateButtons(); say(`Tool: ${tool}`, true); }
    }
  }
  function toggleLegend() {
    const L = ui["pl-legend"];
    if (!L.hidden) { L.hidden = true; return; }
    const row = (sym, txt) => h("div", { class: "lg-row" }, h("span", { class: "lg-sym" }, sym), h("span", {}, txt));
    const dot = (c) => h("i", { class: "lg-dot", style: `background:${c}` });
    L.replaceChildren(
      h("div", { class: "lg-h" }, h("b", {}, "Map legend"), h("button", { class: "pl-ib", onclick: () => (L.hidden = true) }, "✕")),
      row("🌳", "Tree - round dark canopy, brown dot = trunk"), row("🪵", "Tree trunk / log"),
      row("💧", "Shallow water (light blue)"), row("🌊", "Deep water - darker; bot swims"),
      row("🔥", "LAVA - orange glow + red outline. Never walk here"), row("⚠", "Fire / cactus / TNT / magma - red outline"),
      row("💎", "Ores (diamond, iron, gold, coal…)"), row("🧰", "Chest, crafting table, furnace, bed, door…"),
      row("🌸", "Flowers (coloured dots)"), row("🌿", "Tall grass"), row("🔦", "Torch (yellow glow)"),
      row(h("i", { class: "lg-edge" }), "Dark edge = steep drop (3+ blocks)"),
      row(dot("#38bdf8"), "Player"), row(dot("#f87171"), "Hostile mob"), row(dot("#4ade80"), "Animal"), row(dot("#fbbf24"), "Dropped item"),
      row("🔍", "Tap the Look tool, then any block, to see what it is"),
      row("🟨", "Yellow ring = where the bot is walking to"),
    );
    L.hidden = false;
  }
  function dropHeld(all) {
    const slot = 36 + (PS ? PS.heldSlot || 0 : 0);
    api("/api/play/inventory", { op: "drop", slot, all: !!all }).then((r) => { res(r); refreshState(); });
  }
  async function refreshState() {
    const s = await api("/api/state");
    if (s && s.status) { PS = s; updateHud(); renderInventory(); }
  }

  /* ------------------------------------------------------------- gamepad */
  // Standard mapping: left stick walk · A jump · B sneak · X hit · Y bag · LB/RB hotbar · L3 sprint · D-pad up/down zoom · Start menu
  const gp = { x: 0, y: 0, sprint: false, on: false };
  let gpPrev = [], gpJump = false, gpName = "";
  function pollGamepad() {
    if (!opts.gamepad || !navigator.getGamepads) return;
    const pad = [...navigator.getGamepads()].find((g) => g && g.connected);
    if (!pad) { if (gp.on) { gp.on = false; gp.x = gp.y = 0; gp.sprint = false; if (gpJump) { gpJump = false; setJump(false); } } return; }
    if (!gp.on) { gp.on = true; gpName = pad.id.split("(")[0].trim().slice(0, 28); say(`Gamepad connected: ${gpName}`, true); }
    const dz = (v) => (Math.abs(v) < 0.22 ? 0 : v);
    gp.x = dz(pad.axes[0] || 0); gp.y = dz(pad.axes[1] || 0);
    const m = Math.hypot(gp.x, gp.y); if (m > 1) { gp.x /= m; gp.y /= m; }
    const b = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
    const edge = (i) => b(i) && !gpPrev[i];
    if (b(0) !== gpJump) { gpJump = b(0); setJump(gpJump); }
    if (b(1) !== act.sneak && (b(1) || gpPrev[1])) setSneak(b(1));
    if (edge(2)) run("attack");
    if (edge(3)) run("inv");
    if (edge(4) || edge(5)) { const n = ((PS ? PS.heldSlot || 0 : 0) + (edge(5) ? 1 : 8)) % 9; api("/api/control", { action: "hotbar", slot: n }).then(refreshState); }
    if (edge(10)) { act.sprint = !act.sprint; say(act.sprint ? "Sprint on" : "Sprint off", true); updateButtons(); }
    gp.sprint = m > 0.95 && opts.sprintPush;
    if (edge(12)) run("zoomIn"); if (edge(13)) run("zoomOut");
    if (edge(9)) run("menu"); if (edge(8)) run("chat");
    if (edge(14) || edge(15)) run("stop");
    gpPrev = pad.buttons.map((x) => x.pressed);
  }

  /* ----------------------------------------------------------- keyboard */
  const typing = () => { const t = document.activeElement; return t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); };
  let rebinding = null;
  const ALT_DIR = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  let lastDir = { code: "", t: 0 }, autoSprint = false;
  addEventListener("keydown", (e) => {
    if (!isOpen) return;
    if (rebinding) {
      e.preventDefault(); e.stopPropagation();
      if (e.code !== "Escape") { keys[rebinding] = e.code; store.set("danilabs.play.keys.v1", keys); }
      rebinding = null; renderMenu(); return;
    }
    if (e.key === "Escape") {
      if (locked()) { document.exitPointerLock(); return; }
      if (!ui["pl-chat-form"].hidden) return closeChat();
      if (!ui["pl-wp-win"].hidden) return closePlaces();
      if (winMode) return closeWin();
      if (!ui["pl-menu-win"].hidden) return closeMenu();
      if (invOpen) return closeInventory();
      if (editing) return stopEdit();
      return closePlay();
    }
    if (typing()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (invOpen && hoverSlot != null && /^Digit[1-9]$/.test(e.code)) { e.preventDefault(); return invOp({ op: "hotswap", slot: hoverSlot, n: +e.code.slice(5) - 1 }); }
    if (/^Digit[1-9]$/.test(e.code)) { e.preventDefault(); api("/api/control", { action: "hotbar", slot: +e.code.slice(5) - 1 }).then(refreshState); return; }
    if (e.code === "Enter") { e.preventDefault(); return openChat(); }
    const hit = ALT_DIR[e.code] || Object.keys(keys).find((a) => keys[a] === e.code);
    if (!hit) return;
    e.preventDefault();
    if (["up", "down", "left", "right"].includes(hit)) {
      if (!down.has(e.code)) {
        const now = performance.now();
        if (opts.dtSprint && lastDir.code === e.code && now - lastDir.t < 300 && !act.sprint) { act.sprint = true; autoSprint = true; updateButtons(); say("Sprint", true); }
        lastDir = { code: e.code, t: now };
      }
      down.add(e.code); return;
    }
    if (e.repeat) return;
    if (hit === "jump") setJump(true);
    else if (hit === "sneak") setSneak(true);
    else run(hit, e);
  });
  addEventListener("keyup", (e) => {
    if (!isOpen) return;
    down.delete(e.code);
    if (autoSprint && !["up", "down", "left", "right"].some((a) => down.has(keys[a])) && !Object.keys(ALT_DIR).some((c) => down.has(c))) { autoSprint = false; act.sprint = false; updateButtons(); }
    if (e.code === keys.jump) setJump(false);
    if (e.code === keys.sneak && act.sneak) setSneak(false);
  });
  addEventListener("blur", () => isOpen && releaseAll());

  /* ------------------------------------------------------------------ HUD */
  const FACE = ["N", "NW", "W", "SW", "S", "SE", "E", "NE"];
  let lastHud = "";
  function updateHud() {
    if (!root) return;
    const vw = PS && PS.viewer, show3d = !!(vw && vw.ready && PS.connected); // Manual Play is 3D-only; the 2D map is just the fallback when 3D is not running
    root.dataset.v3d = show3d ? "1" : "0";
    ui["pl-3d"].hidden = !show3d;
    const third = show3d && vw.firstPerson === false; // third person = the viewer's orbit camera gets the mouse
    root.dataset.cam = third ? "3rd" : "1st";
    ui["pl-cam"].classList.toggle("third", third);
    ui["pl-farm"].classList.toggle("on", !!(PS && PS.farm && PS.farm.enabled));
    ui["pl-3dpad"].hidden = !show3d || third;
    if (third && locked()) document.exitPointerLock();
    updateLockHint();
    const wantWin = !!(PS && PS.connected && PS.window);
    if (wantWin && winMode !== "srv" && isOpen) openWin("srv"); else if (!wantWin && winMode === "srv") closeWin(true);
    ui["pl-target"].textContent = show3d && PS && PS.target ? PS.target.replace(/_/g, " ") : "";
    if (show3d) { if (ui["pl-3d"].getAttribute("src") !== vw.path) { ui["pl-3d"].setAttribute("src", vw.path); watch3d(); } }
    else if (ui["pl-3d"].getAttribute("src")) { ui["pl-3d"].removeAttribute("src"); clearInterval(ldTimer); ui["pl-3dload"].hidden = true; }
    updateExtras(show3d);
    { // 3D status badge: says whether 3D is on, and if not, why and what to do
      const b = ui["pl-3dbadge"]; let t = "", cls = "";
      if (PS && PS.connected) {
        if (show3d) { t = "3D"; cls = "ok"; }
        else if (!vw) t = "";
        else if (!vw.installed) { t = "3D off: prismarine-viewer is not installed. Run npm install and restart (not possible on Vercel)."; cls = "bad"; }
        else if (!vw.enabled) { t = "3D off: turn on Dashboard > Auto > 3D viewer."; cls = "bad"; }
        else if (vw.error) { t = "3D error: " + vw.error; cls = "bad"; }
        else { t = "3D is starting…"; cls = "wait"; }
      }
      b.hidden = !t; b.textContent = t; b.className = "pl-3db " + cls;
    }
    ui["pl-mode"].hidden = show3d;
    for (const id of ["pl-3dbtn", "pl-zi", "pl-zo", "pl-leg"]) { const e = document.getElementById(id); if (e) e.hidden = true; }
    for (const id of ["pl-zi", "pl-zo", "pl-leg"]) { const e = document.getElementById(id); if (e) e.hidden = show3d; }
    if (ui["pl-tools"]) ui["pl-tools"].hidden = show3d;
    ui["pl-mode"].replaceChildren("👁", h("span", { class: "lb" }, mode === "inside" ? " Inside" : " Surface"));
    const s = PS;
    const online = !!(s && s.connected);
    const b = ui["pl-banner"];
    b.hidden = online;
    if (!online) {
      b.replaceChildren(h("b", {}, s && s.status === "connecting" ? "Joining the server…" : s && s.status === "reconnecting" ? `Reconnecting in ${s.nextReconnectIn}s` : "Bot is offline"),
        h("small", {}, "There is nothing to show or control until the bot is inside the Minecraft server."),
        h("small", {}, s && s.status === "stopped" ? "Press Start, then wait for the map to appear." : "Make sure your Minecraft server is running (Aternos can take up to 2 minutes to let a player in)."),
        s && !s.running ? h("button", { class: "pl-ib big", onclick: () => api("/api/start", {}).then(refreshState) }, "Start bot") : "");
    }
    renderHotbar();
    if (!s || !s.vitals) return;
    const v = s.vitals;
    const key = JSON.stringify([v.health, v.food, v.level, v.xp, s.position && s.position.x | 0, s.position && s.position.z | 0, mode, tool, s.manual, v.timeOfDay]);
    if (key === lastHud) return;
    lastHud = key;
    ui["pl-hearts"].replaceChildren(...Array.from({ length: 10 }, (_, i) => { const d = v.health - i * 2; return h("i", { class: "ht " + (d >= 2 ? "f" : d >= 1 ? "hf" : "e") }, "♥"); }));
    ui["pl-food"].replaceChildren(...Array.from({ length: 10 }, (_, i) => { const d = v.food - i * 2; return h("i", { class: "fd " + (d >= 2 ? "f" : d >= 1 ? "hf" : "e") }, "🍗"); }));
    ui["pl-xpbar"].style.width = clamp((v.xp || 0) * 100, 0, 100) + "%";
    ui["pl-lvl"].textContent = v.level || 0;
    const p = s.position;
    if (p) {
      const deg = (((p.yaw * 180) / Math.PI) % 360 + 360) % 360;
      const hr = v.timeOfDay != null ? (v.timeOfDay / 1000 + 6) % 24 : null;
      ui["pl-pos"].textContent = `X ${Math.floor(p.x)}  Y ${Math.floor(p.y)}  Z ${Math.floor(p.z)}  ·  ${FACE[Math.round(deg / 45) % 8]}` + (hr != null ? `  ·  ${pad2(Math.floor(hr))}:${pad2(Math.floor((hr % 1) * 60))}` : "") + (v.ping != null ? `  ·  ${v.ping} ms` : "");
    }
    renderHotbar();
  }
  window.addEventListener("bot-state", (e) => { PS = e.detail; if (!isOpen) return; updateHud(); renderInventory(); });
  window.addEventListener("bot-chat", (e) => {
    if (!isOpen) return;
    const log = ui["pl-chat-log"];
    const line = h("div", { class: "cl" }, e.detail.text);
    log.append(line);
    while (log.childElementCount > 7) log.firstChild.remove();
    setTimeout(() => line.classList.add("old"), 12000);
  });

  function renderToolbar() {
    if (!ui["pl-tools"]) return;
    const box = ui["pl-tools"];
    box.hidden = touchOn(); // touch layout has its own tool buttons
    box.replaceChildren(...Object.keys(TOOLS).map((a) => h("button", { class: "pl-ib tl" + (TOOLS[a] === tool ? " on" : ""), title: `${ACTIONS[a][0]} (${keyLabel(keys[a])})`, onclick: () => run(a) }, ACTIONS[a][1], h("small", {}, ACTIONS[a][0]))));
  }
  // small cheat-sheet for keyboard players (hidden on touch layouts, can be closed)
  function renderKeys() {
    const box = ui["pl-keys"]; if (!box) return;
    const closed = store.get("danilabs.play.keyshint", false);
    box.hidden = touchOn() || closed;
    if (box.hidden) return;
    const k = (a) => h("kbd", {}, keyLabel(keys[a]));
    box.replaceChildren(
      h("button", { class: "x", title: "Hide", onclick: () => { store.set("danilabs.play.keyshint", true); renderKeys(); } }, "✕"),
      h("div", {}, h("span", {}, k("up"), k("left"), k("down"), k("right")), " move"),
      h("div", {}, k("jump"), " jump  ", k("sneak"), " sneak  ", k("sprint"), " sprint"),
      h("div", {}, k("inv"), " inventory  ", k("chat"), " chat  ", h("kbd", {}, "1-9"), " hotbar"),
      root.dataset.v3d === "1"
        ? h("div", {}, k("attack"), " attack nearest  ", k("eat"), " eat  ", k("drop"), " drop  ", h("b", {}, "Mouse"), " look · left break/hit · right place/use · wheel hotbar")
        : h("div", {}, h("b", {}, "Click"), " the map to walk · ", h("b", {}, "right-click"), " place"));
  }
  const keyLabel = (c) => (c || "").replace(/^Key|^Digit/, "").replace("Equal", "+").replace("Minus", "−").replace("ShiftLeft", "Shift").replace("Space", "Space");

  /* --------------------------------------------------------------- hotbar */
  const ICON_BASE = "https://assets.mcasset.cloud/1.21.4/assets/minecraft/textures/";
  function itemTile(it, cls = "slot") {
    const el = h("div", { class: cls });
    if (!it) return el;
    const c = colorOf(it.name);
    el.style.background = `linear-gradient(145deg, ${rgb(c, 1.1)}, ${rgb(c, 0.7)})`;
    el.title = `${it.label} ×${it.count}`;
    el.append(h("span", { class: "ab" }, it.name.split("_").slice(-2).map((w) => w[0]).join("").toUpperCase()));
    const img = h("img", { alt: "", draggable: "false", loading: "lazy" });
    let stage = 0;
    img.onerror = () => { if (stage === 0) { stage = 1; img.src = `${ICON_BASE}block/${it.name}.png`; } else img.remove(); };
    img.onload = () => { img.classList.add("ok"); const ab = el.querySelector(".ab"); if (ab) ab.style.display = "none"; el.style.background = "rgba(20,24,34,.8)"; };
    img.src = `${ICON_BASE}item/${it.name}.png`;
    el.append(img);
    if (it.count > 1) el.append(h("em", {}, it.count));
    if (it.d != null && it.d < 1) el.append(h("div", { class: "dur" }, h("i", { style: `width:${Math.round(it.d * 100)}%;background:hsl(${Math.round(it.d * 120)},80%,50%)` })));
    return el;
  }
  let lastHot = "";
  function renderHotbar() {
    const box = $(".pl-hotbar", ui["pl-layer"]);
    if (!box || !PS) return;
    const slots = PS.slots && PS.slots.length ? PS.slots : [];
    const key = JSON.stringify([slots.slice(36, 45), PS.heldSlot]);
    if (key === lastHot) return;
    lastHot = key;
    box.replaceChildren(...Array.from({ length: 9 }, (_, i) => {
      const t = itemTile(slots[36 + i] || (PS.hotbar && PS.hotbar[i]) || null, "slot" + (PS.heldSlot === i ? " sel" : ""));
      t.dataset.n = i + 1;
      t.addEventListener("pointerdown", (e) => { if (editing) return; e.stopPropagation(); api("/api/control", { action: "hotbar", slot: i }).then(refreshState); });
      return t;
    }));
    box.onwheel = (e) => { e.preventDefault(); const n = ((PS.heldSlot || 0) + (e.deltaY > 0 ? 1 : 8)) % 9; api("/api/control", { action: "hotbar", slot: n }).then(refreshState); };
  }

  /* ------------------------------------------------------------ inventory */
  let invOpen = false, selSlot = null, invQuery = "", hoverSlot = null, lastInvKey = "";
  const ARMOR = [[5, "⛑"], [6, "🛡"], [7, "👖"], [8, "🥾"]];
  function openInventory() {
    invOpen = true; selSlot = null; lastInvKey = "";
    const win = ui["pl-inv-win"]; win.hidden = false;
    win.replaceChildren(h("div", { class: "inv-win mc" },
      h("div", { class: "inv-h" },
        h("img", { src: "logo.svg", width: 22, height: 22, alt: "" }), h("b", {}, "Inventory"),
        h("input", { class: "inv-search", type: "search", placeholder: "Search items…", value: invQuery, oninput: (e) => { invQuery = e.target.value.trim().toLowerCase(); applyQuery(); } }),
        h("button", { class: "pl-ib", title: "Sort the 27 main slots", onclick: () => invOp({ op: "sort" }) }, "⇅ Sort"),
        h("button", { class: "pl-ib", title: "Wear the best armor you carry", onclick: () => invOp({ op: "bestarmor" }) }, "🛡 Best armor"),
        h("button", { class: "pl-ib", title: "Craft items from what you carry", onclick: () => { closeInventory(); openWin("craft"); } }, "🔨 Craft"),
        h("button", { class: "pl-ib", onclick: closeInventory }, "✕")),
      h("div", { id: "inv-body" }),
      h("div", { class: "inv-info", id: "inv-info" })));
    renderInventory(true);
  }
  function closeInventory() { invOpen = false; selSlot = null; hoverSlot = null; if (ui["pl-inv-win"]) ui["pl-inv-win"].hidden = true; }
  function applyQuery() {
    $$("#inv-body .slot[data-slot]").forEach((el) => {
      const it = ((PS && PS.slots) || [])[+el.dataset.slot];
      el.classList.toggle("dim", !!(invQuery && !(it && (it.label.toLowerCase().includes(invQuery) || it.name.includes(invQuery)))));
    });
  }
  function renderInventory(force) {
    if (!invOpen) return;
    const slots = (PS && PS.slots) || [];
    const key = JSON.stringify([slots, selSlot]);
    if (!force && key === lastInvKey) return;
    lastInvKey = key;
    const mk = (i, ghost) => {
      const t = itemTile(slots[i], "slot" + (selSlot === i ? " pick" : ""));
      if (ghost && !slots[i]) { t.classList.add("ghost"); t.textContent = ghost; }
      t.dataset.slot = i;
      t.addEventListener("click", (e) => slotClick(i, e));
      t.addEventListener("mouseenter", () => (hoverSlot = i));
      t.addEventListener("mouseleave", () => hoverSlot === i && (hoverSlot = null));
      t.addEventListener("dblclick", () => slots[i] && invOp({ op: "equip", slot: i }));
      t.addEventListener("contextmenu", (e) => { e.preventDefault(); if (slots[i]) invOp({ op: "drop", slot: i, all: e.shiftKey }); });
      return t;
    };
    $("#inv-body").replaceChildren(
      h("div", { class: "inv-top" },
        h("div", { class: "inv-armor" }, ARMOR.map(([i, g]) => mk(i, g))),
        h("div", { class: "inv-hint" }, h("b", {}, "Tip"), " tap an item, then tap where it goes.", h("br"), "Shift+click = quick move · hover + 1-9 = swap with hotbar · right-click = drop"),
        h("div", { class: "inv-off", title: "Offhand" }, mk(45, "🛡"))),
      h("div", { class: "inv-grid" }, Array.from({ length: 27 }, (_, i) => mk(9 + i))),
      h("div", { class: "inv-grid hot" }, Array.from({ length: 9 }, (_, i) => mk(36 + i))));
    const it = selSlot != null ? slots[selSlot] : null;
    $("#inv-info").replaceChildren(...(it ? [
      h("b", {}, `${it.label} ×${it.count}`),
      h("button", { class: "pl-ib", onclick: () => invOp({ op: "equip", slot: selSlot }) }, "Equip"),
      h("button", { class: "pl-ib", onclick: () => invOp({ op: "eat", slot: selSlot }) }, "Eat"),
      h("button", { class: "pl-ib", onclick: () => invOp({ op: "drop", slot: selSlot }) }, "Drop 1"),
      h("button", { class: "pl-ib", onclick: () => invOp({ op: "drop", slot: selSlot, all: true }) }, "Drop all"),
      h("button", { class: "pl-ib", onclick: () => { selSlot = null; renderInventory(true); } }, "Cancel"),
    ] : [h("span", { class: "muted" }, "Nothing selected")]));
    applyQuery();
  }
  function slotClick(i, e) {
    const slots = (PS && PS.slots) || [];
    if (e && e.shiftKey && slots[i] && selSlot == null) {
      const range = i >= 36 && i <= 44 ? [9, 35] : [36, 44];
      for (let j = range[0]; j <= range[1]; j++) if (!slots[j]) return invOp({ op: "move", from: i, to: j });
      return say("No free slot", false);
    }
    if (selSlot == null) { if (slots[i]) { selSlot = i; renderInventory(true); } return; }
    if (selSlot === i) { selSlot = null; return renderInventory(true); }
    const from = selSlot; selSlot = null;
    invOp({ op: "move", from, to: i });
  }
  async function invOp(body) {
    const r = await api("/api/play/inventory", body);
    selSlot = null;
    res(r);
    await refreshState();
    renderInventory(true);
  }


  /* ------------------------------------------- chest / furnace / crafting table */
  let winMode = null, winSnap = null, recipes = [], recTable = false, winQuick = false, winQuery = "", craftAll = false, winBusy = false, winT = 0, winHover = null;
  const winKind = () => { const t = (winSnap && winSnap.type) || ""; return /crafting/i.test(t) ? "craft" : /furnace|smoker/i.test(t) ? "furnace" : "box"; };
  const winTitle = () => {
    if (winMode === "craft") return "Crafting";
    const t = (winSnap && winSnap.type) || "";
    return /crafting/i.test(t) ? "Crafting table" : /blast/i.test(t) ? "Blast furnace" : /smoker/i.test(t) ? "Smoker" : /furnace/i.test(t) ? "Furnace" : /shulker/i.test(t) ? "Shulker box" : /9x6|large/i.test(t) ? "Large chest" : /9x3|chest/i.test(t) ? "Chest" : /hopper/i.test(t) ? "Hopper" : /dispenser|dropper|3x3/i.test(t) ? "Dispenser" : "Container";
  };
  async function winCall(body) {
    if (winBusy) return null;
    winBusy = true;
    try {
      const r = await api("/api/play/window", body);
      if (r) {
        if (r.win !== undefined) winSnap = r.win;
        if (r.recipes) { recipes = r.recipes; recTable = !!r.table; }
        if (r.success === false) say(r.msg || "Failed", false); else if (/^Crafted/.test(r.msg || "")) say(r.msg, true);
      }
      return r;
    } finally { winBusy = false; renderWin(); }
  }
  function openWin(mode) {
    if (!isOpen) return;
    if (locked()) document.exitPointerLock();
    closeInventory();
    winMode = mode; winSnap = null; winQuery = ""; ui["pl-win"].hidden = false; renderWin();
    clearInterval(winT);
    const load = async () => {
      if (mode === "srv") await winCall({ op: "snap" });
      if (winKind() === "craft" || mode === "craft") await winCall({ op: "recipes" });
    };
    load();
    winT = setInterval(() => { if (!winBusy && winMode === "srv") winCall({ op: "snap" }); else if (!winBusy && winMode === "craft") refreshState(); }, 1000);
  }
  function closeWin(fromServer) {
    const was = winMode; winMode = null; winSnap = null; clearInterval(winT);
    if (ui["pl-win"]) { ui["pl-win"].hidden = true; ui["pl-win"].replaceChildren(); }
    if (was === "srv" && !fromServer) api("/api/play/window", { op: "close" }).then(refreshState);
  }
  function winSlotClick(i, e, right) {
    winCall({ op: "click", slot: i, mode: e && (e.shiftKey || winQuick) ? 1 : 0, button: right ? 1 : 0 });
  }
  function renderWin() {
    if (!winMode) return;
    const host = ui["pl-win"];
    const sn = winMode === "srv" ? winSnap : null;
    const kids = [];
    kids.push(h("div", { class: "inv-h" },
      h("b", {}, winTitle()),
      sn && sn.cursor ? h("span", { class: "win-hold" }, "Holding ", itemTile(sn.cursor, "slot mini"), ` ×${sn.cursor.count}`, h("button", { class: "pl-ib", onclick: () => winCall({ op: "click", slot: -999, mode: 0, button: 0 }) }, "Drop")) : "",
      sn ? h("button", { class: "pl-ib" + (winQuick ? " on" : ""), title: "On: a tap moves the whole stack to the other side (like Shift+click)", onclick: () => { winQuick = !winQuick; renderWin(); } }, "⇆ Quick move") : "",
      h("button", { class: "pl-ib", onclick: () => closeWin() }, "✕")));
    const mk = (i) => {
      const t = itemTile(sn.slots[i], "slot");
      t.dataset.slot = i;
      t.addEventListener("click", (e) => winSlotClick(i, e, false));
      t.addEventListener("contextmenu", (e) => { e.preventDefault(); winSlotClick(i, e, true); });
      t.addEventListener("mouseenter", () => (winHover = i)); t.addEventListener("mouseleave", () => winHover === i && (winHover = null));
      return t;
    };
    if (sn) {
      const k = winKind(), start = sn.start;
      if (k === "craft") {
        kids.push(h("div", { class: "win-craft" },
          h("div", { class: "inv-grid win3" }, Array.from({ length: 9 }, (_, i) => mk(1 + i))),
          h("div", { class: "win-arrow" }, "➜"), mk(0)));
      } else if (k === "furnace") {
        kids.push(h("div", { class: "win-furnace" },
          h("div", {}, h("small", {}, "Ingredient"), mk(0), h("small", {}, "Fuel"), mk(1)), h("div", { class: "win-arrow" }, "🔥➜"), h("div", {}, h("small", {}, "Result"), mk(2))));
      } else {
        kids.push(h("div", { class: "inv-grid" }, Array.from({ length: start }, (_, i) => mk(i))));
      }
      kids.push(h("div", { class: "inv-grid win-pl" }, Array.from({ length: 27 }, (_, i) => mk(start + i))));
      kids.push(h("div", { class: "inv-grid hot" }, Array.from({ length: 9 }, (_, i) => mk(start + 27 + i))));
      kids.push(h("div", { class: "inv-info" }, h("span", { class: "muted" }, "Tap an item to pick it up, tap a slot to put it down · right-click = half / one · hover + 1-9 = swap with hotbar")));
    } else if (winMode === "srv") {
      kids.push(h("div", { class: "inv-info" }, h("span", { class: "muted" }, "Opening…")));
    }
    if (winMode === "craft" || (sn && winKind() === "craft")) {
      const q = winQuery;
      const list = recipes.filter((r) => !q || r.label.toLowerCase().includes(q));
      kids.push(h("div", { class: "win-recipes" },
        h("div", { class: "inv-h" }, h("b", {}, "Quick craft"),
          h("input", { class: "inv-search", type: "search", placeholder: "Search…", value: winQuery, oninput: (e) => { winQuery = e.target.value.trim().toLowerCase(); renderWin(); const i = $(".win-recipes .inv-search", ui["pl-win"]); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } }),
          h("label", { class: "win-all" }, h("input", { type: "checkbox", checked: craftAll, onchange: (e) => { craftAll = e.target.checked; } }), " Max")),
        h("div", { class: "win-rgrid" }, list.length ? list.map((r) => {
          const t = itemTile({ name: r.name, label: r.label, count: r.count }, "slot");
          if (r.count > 1) t.append(h("b", { class: "ct" }, String(r.count)));
          t.addEventListener("click", async () => { await winCall({ op: "craft", name: r.name, all: craftAll }); winCall({ op: "recipes" }); });
          return t;
        }) : [h("span", { class: "muted" }, recTable || winMode === "srv" ? "Nothing you can craft with what you carry." : "Nothing you can craft by hand. Stand next to a crafting table for more recipes.")]),
        h("div", { class: "muted", style: "margin-top:6px" }, recTable ? "Crafting table in reach: all recipes available." : "By hand: 2×2 recipes only.")));
    }
    const keep = $(".win-recipes .inv-search", host) && document.activeElement === $(".win-recipes .inv-search", host);
    host.replaceChildren(h("div", { class: "inv-win mc" }, ...kids));
    if (keep) { const i = $(".win-recipes .inv-search", host); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }
  addEventListener("keydown", (e) => {
    if (isOpen && winMode === "srv" && winHover != null && /^Digit[1-9]$/.test(e.code)) { e.preventDefault(); winCall({ op: "click", slot: winHover, mode: 2, button: +e.code.slice(5) - 1 }); }
  });

  /* ------------------------------------------------------------ saved places */
  let places = [];
  function closePlaces() { if (ui["pl-wp-win"]) ui["pl-wp-win"].hidden = true; }
  async function placesCall(body) {
    const r = await api("/api/play/waypoint", body);
    if (r && r.waypoints) places = r.waypoints;
    if (r && body.op !== "list") say(r.msg || (r.success ? "OK" : "Failed"), !!r.success);
    renderPlaces();
    return r;
  }
  function openPlaces() { if (locked()) document.exitPointerLock(); ui["pl-wp-win"].hidden = false; renderPlaces(); placesCall({ op: "list" }); }
  function renderPlaces() {
    const host = ui["pl-wp-win"]; if (host.hidden) return;
    const nm = h("input", { class: "inv-search", type: "text", maxlength: "24", placeholder: "Name, e.g. Home", style: "flex:1" });
    const save = () => { const v = nm.value.trim(); if (v) placesCall({ op: "add", name: v }); };
    nm.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") save(); });
    host.replaceChildren(h("div", { class: "inv-win mc" },
      h("div", { class: "inv-h" }, h("b", {}, "📍 Saved places"), h("button", { class: "pl-ib", onclick: closePlaces }, "✕")),
      h("div", { class: "wp-list" }, places.length ? places.map((w) => h("div", { class: "wp-row" },
        h("div", { class: "wp-n" }, h("b", {}, w.name), h("small", {}, `${w.x}, ${w.y}, ${w.z}` + (w.d != null ? ` · ${w.d} blocks away` : " · other dimension"))),
        h("button", { class: "pl-ib good", onclick: () => { closePlaces(); placesCall({ op: "go", name: w.name }); } }, "Go"),
        h("button", { class: "pl-ib", title: "Delete", onclick: () => placesCall({ op: "del", name: w.name }) }, "🗑"))) : [h("span", { class: "muted" }, "No places yet. Stand where you want and save it below.")]),
      h("div", { class: "inv-info" }, nm, h("button", { class: "pl-ib big", style: "margin:0", onclick: save }, "Save here")),
      h("div", { class: "muted" }, "The bot walks there by itself. Where it dies is saved as “Last death”.")));
  }

  /* ----------------------------------------------------------------- chat */
  function openChat() { ui["pl-chat-form"].hidden = false; ui["pl-chat"].classList.add("typing"); ui["pl-chat-in"].focus(); }
  function closeChat() { ui["pl-chat-form"].hidden = true; ui["pl-chat"].classList.remove("typing"); ui["pl-chat-in"].blur(); }

  /* --------------------------------------------------------- touch buttons */
  let editing = false, editSel = null;
  function renderLayer() {
    const layer = ui["pl-layer"]; if (!layer) return;
    layer.replaceChildren();
    layer.classList.toggle("editing", editing);
    for (const b of touchCfg) {
      const isTouchOnly = b.kind !== "hotbar";
      if (isTouchOnly && !touchOn() && !editing) continue;
      const el = h("div", { class: `tb ${b.kind}`, "data-id": b.id });
      if (b.kind === "stick") {
        el.append(h("div", { class: "knob" }));
        bindStick(el);
      } else if (b.kind === "hotbar") {
        el.append(h("div", { class: "pl-hotbar" }));
      } else {
        const [label, icon] = ACTIONS[b.act];
        el.append(h("span", { class: "ic" }, icon), h("small", {}, label));
        bindBtn(el, b);
      }
      bindEditDrag(el, b);
      layer.append(el);
    }
    layoutLayer(); updateButtons(); lastHot = ""; renderHotbar();
  }
  function layoutLayer() {
    const layer = ui["pl-layer"]; if (!layer || !root || root.hidden) return;
    for (const b of touchCfg) {
      const el = $(`[data-id="${b.id}"]`, layer); if (!el) continue;
      el.style.left = b.x + "%"; el.style.top = b.y + "%"; el.style.opacity = b.op / 100;
      if (b.kind === "hotbar") { el.style.setProperty("--slot", b.size + "px"); el.style.width = ""; el.style.height = ""; }
      else { el.style.width = b.size + "px"; el.style.height = b.size + "px"; el.style.setProperty("--s", String(b.size / 52)); }
      el.classList.toggle("selected", editing && editSel === b.id);
    }
  }
  function updateButtons() {
    $$(".tb.btn", ui["pl-layer"] || document).forEach((el) => {
      const b = touchCfg.find((x) => x.id === el.dataset.id); if (!b) return;
      const on = (b.act === "jump" && jumpHeld) || (b.act === "sneak" && act.sneak) || (b.act === "sprint" && act.sprint) || (TOOLS[b.act] && TOOLS[b.act] === tool);
      el.classList.toggle("on", !!on);
    });
  }
  function bindBtn(el, b) {
    el.addEventListener("pointerdown", (e) => {
      if (editing) return;
      e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); buzz();
      if (b.act === "jump") setJump(true);
      else if (b.act === "cBreak" || b.act === "cPlace") { if (is3d()) startHold(b.act === "cBreak" ? "left" : "right"); else say("Break / Place work in the 3D view", false); }
      else run(b.act, e);
    });
    const end = () => { if (b.act === "jump") setJump(false); else if (b.act === "cBreak") stopHold("left"); else if (b.act === "cPlace") stopHold("right"); };
    el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); el.addEventListener("lostpointercapture", end);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  function bindStick(el) {
    const knob = $(".knob", el);
    let id = null;
    const upd = (e) => {
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, rad = r.width / 2;
      let vx = (e.clientX - cx) / rad, vy = (e.clientY - cy) / rad;
      const m = Math.hypot(vx, vy); if (m > 1) { vx /= m; vy /= m; }
      stickVec = { x: vx, y: vy };
      knob.style.transform = `translate(${vx * rad * 0.6}px, ${vy * rad * 0.6}px)`;
    };
    el.addEventListener("pointerdown", (e) => { if (editing) return; e.preventDefault(); e.stopPropagation(); id = e.pointerId; el.setPointerCapture(id); upd(e); });
    el.addEventListener("pointermove", (e) => { if (e.pointerId === id) upd(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; stickVec = { x: 0, y: 0 }; knob.style.transform = ""; };
    el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  }
  function bindEditDrag(el, b) {
    let start = null, moved = false;
    el.addEventListener("pointerdown", (e) => {
      if (!editing) return;
      e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY, bx: b.x, by: b.y }; moved = false; editSel = b.id; layoutLayer(); renderEditor();
    });
    el.addEventListener("pointermove", (e) => {
      if (!editing || !start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 4) moved = true;
      b.x = clamp(start.bx + (dx / innerWidth) * 100, 2, 98); b.y = clamp(start.by + (dy / innerHeight) * 100, 3, 97);
      layoutLayer();
    });
    const end = () => { if (start) { start = null; saveTouch(); } };
    el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  }
  function startEdit() {
    closeMenu(); editing = true; editSel = null; releaseAll();
    root.dataset.touch = "1"; renderLayer(); renderEditor();
  }
  function stopEdit() {
    if (!editing) return;
    editing = false; editSel = null; saveTouch();
    ui["pl-edit"].hidden = true; root.dataset.touch = touchOn() ? "1" : "0"; renderLayer(); renderToolbar();
  }
  function renderEditor() {
    const box = ui["pl-edit"]; if (!box) return;
    box.hidden = !editing; if (!editing) return;
    const b = touchCfg.find((x) => x.id === editSel);
    const absent = Object.keys(ACTIONS).filter((a) => !touchCfg.some((x) => x.act === a));
    box.replaceChildren(
      h("div", { class: "ed-row" }, h("b", {}, "Edit controls"), h("span", { class: "muted" }, "Drag a button to move it · tap it to resize"),
        h("button", { class: "pl-ib", onclick: () => { touchCfg = defaultTouch(); saveTouch(); editSel = null; renderLayer(); renderEditor(); } }, "Reset"),
        h("button", { class: "pl-ib good", onclick: stopEdit }, "Done")),
      b ? h("div", { class: "ed-row" },
        h("b", {}, b.kind === "btn" ? ACTIONS[b.act][0] : b.kind === "stick" ? "Joystick" : "Hotbar"),
        h("label", {}, b.kind === "hotbar" ? "Slot size" : "Size", h("input", { type: "range", min: b.kind === "hotbar" ? 24 : 36, max: b.kind === "hotbar" ? 72 : 180, value: b.size, oninput: (e) => { b.size = +e.target.value; layoutLayer(); } })),
        h("label", {}, "Opacity", h("input", { type: "range", min: 20, max: 100, value: b.op, oninput: (e) => { b.op = +e.target.value; layoutLayer(); } })),
        b.kind === "btn" ? h("button", { class: "pl-ib bad", onclick: () => { touchCfg = touchCfg.filter((x) => x !== b); editSel = null; renderLayer(); renderEditor(); } }, "Delete") : "")
      : h("div", { class: "ed-row" }, h("span", { class: "muted" }, "Add a button:"),
        absent.length ? absent.map((a) => h("button", { class: "pl-ib", onclick: () => { const id = "b-" + a + "-" + Date.now() % 1e5; touchCfg.push({ id, kind: "btn", act: a, x: 50, y: 50, size: 52, op: 85 }); editSel = id; renderLayer(); renderEditor(); } }, ACTIONS[a][1] + " " + ACTIONS[a][0])) : h("span", { class: "muted" }, "All buttons are on screen")),
    );
  }

  /* ------------------------------------------------------------- settings */
  let menuTab = "keys";
  function openMenu() { ui["pl-menu-win"].hidden = false; renderMenu(); }
  function closeMenu() { rebinding = null; if (ui["pl-menu-win"]) ui["pl-menu-win"].hidden = true; }
  function renderMenu() {
    const win = ui["pl-menu-win"];
    const tabs = [["keys", "Keyboard"], ["touch", "Touch"], ["auto", "Auto"], ["view", "View"]];
    const S = D.settings || {};
    const get = (p) => p.split(".").reduce((o, k) => (o == null ? undefined : o[k]), S);
    const sw = (label, path, desc) => h("label", { class: "mrow" }, h("span", {}, h("b", {}, label), desc ? h("small", {}, desc) : ""),
      h("input", { type: "checkbox", checked: !!get(path), onchange: (e) => D.saveSettings({ [path]: e.target.checked }) }));
    const opt = (label, k) => h("label", { class: "mrow" }, h("span", {}, h("b", {}, label)),
      h("input", { type: "checkbox", checked: !!opts[k], onchange: (e) => { opts[k] = e.target.checked; saveOpts(); } }));
    const vw = (label, k) => h("label", { class: "mrow" }, h("span", {}, h("b", {}, label)),
      h("input", { type: "checkbox", checked: !!view[k], onchange: (e) => { view[k] = e.target.checked; store.set("danilabs.play.view", view); } }));
    let body;
    if (tab() === "keys") body = [
      h("p", { class: "muted" }, "Click a key box, then press the new key. Left click uses the selected tool · right click = place · middle click = use · Alt+click = mine · 1-9 = hotbar · Enter = chat · Esc = back to auto."),
      h("div", { class: "keys" }, KEYDEFS.map(([a, label]) => h("div", { class: "krow" }, h("span", {}, label),
        h("button", { class: "kbtn" + (rebinding === a ? " wait" : ""), onclick: () => { rebinding = a; renderMenu(); } }, rebinding === a ? "Press a key…" : keyLabel(keys[a]))))),
      opt("Double-tap a direction to sprint", "dtSprint"),
      h("p", { class: "muted" }, "Arrow keys always move too. Gamepad (Xbox / PlayStation style): left stick walk · A jump · B sneak · X hit · Y bag · LB / RB hotbar · L3 sprint · D-pad up/down zoom · Start settings."),
      opt("Use gamepad", "gamepad"),
      h("button", { class: "pl-ib", onclick: () => { keys = { ...DEFAULT_KEYS }; store.set("danilabs.play.keys.v1", keys); renderMenu(); renderToolbar(); } }, "Reset keys"),
    ];
    else if (tab() === "touch") body = [
      h("p", { class: "muted" }, "On-screen buttons like PojavLauncher. Move them, resize them, change opacity, add or remove any button."),
      h("div", { class: "mrow" }, h("span", {}, h("b", {}, "Show touch buttons")),
        h("select", { onchange: (e) => { touchMode = e.target.value; store.set("danilabs.play.touchmode", touchMode); root.dataset.touch = touchOn() ? "1" : "0"; renderLayer(); renderToolbar(); } },
          ...[["auto", "Auto (phones & tablets)"], ["on", "Always"], ["off", "Never"]].map(([v, t]) => h("option", { value: v, selected: touchMode === v }, t)))),
      opt("Sprint when the stick is pushed fully", "sprintPush"),
      opt("Vibrate on button press", "haptics"),
      h("p", { class: "muted" }, `Layout shown: ${orient() === "p" ? "upright phone" : "wide screen"}. Each orientation keeps its own layout.`),
      h("button", { class: "pl-ib good big", onclick: startEdit }, "✎ Edit button layout"),
    ];
    else if (tab() === "auto") body = [
      h("p", { class: "muted" }, "Automation that keeps working while you play."),
      sw("Auto-eat", "combat.auto-eat", "Eats when hunger is low"), sw("Auto-armor", "auto.armor", "Wears the best armor in the inventory"),
      sw("Fight mobs", "modules.combat", "Attacks hostile mobs within 4 blocks"),
      sw("Auto-jump", "auto.jump", "Hops up one-block steps while you walk"), sw("Auto-collect drops", "auto.collect", "Walks to dropped items when idle"), sw("Auto-flee", "auto.flee", "Runs from mobs at 3 hearts or less"), sw("Anti-AFK", "utils.anti-afk.enabled"), sw("Auto-reconnect", "utils.auto-reconnect"),
    ];
    else body = [
      vw("Block icons (zoom in)", "icons"), vw("Danger outlines (lava, fire…)", "danger"), vw("Animated water & lava", "anim"), vw("Chunk borders", "chunks"), vw("Block grid", "grid"), vw("Names above players / mobs", "names"),
      h("div", { class: "mrow" }, h("span", {}, h("b", {}, "Zoom")), h("span", {}, h("button", { class: "pl-ib", onclick: () => run("zoomOut") }, "－"), h("button", { class: "pl-ib", onclick: () => run("zoomIn") }, "＋"))),
    ];
    function tab() { return menuTab; }
    win.replaceChildren(h("div", { class: "inv-win menu-win" },
      h("div", { class: "inv-h" }, h("b", {}, "Settings"), h("button", { class: "pl-ib", onclick: closeMenu }, "✕")),
      h("div", { class: "mtabs" }, tabs.map(([k, t]) => h("button", { class: "pl-ib" + (menuTab === k ? " on" : ""), onclick: () => { menuTab = k; renderMenu(); } }, t))),
      h("div", { class: "mbody" }, body)));
  }

  /* ------------------------------------------------------------------ tips */
  function openTips() {
    const win = ui["pl-menu-win"]; win.hidden = false; store.set("danilabs.play.tips", true);
    const row = (ic, t, d) => h("div", { class: "tip" }, h("span", {}, ic), h("div", {}, h("b", {}, t), h("small", {}, d)));
    win.replaceChildren(h("div", { class: "inv-win menu-win tips" },
      h("div", { class: "inv-h" }, h("img", { src: "logo.svg", width: 22, height: 22, alt: "" }), h("b", {}, "How to play"), h("button", { class: "pl-ib", onclick: closeMenu }, "✕")),
      h("div", { class: "mbody" },
        row("🗺", "The map", "You see the world from above. The white arrow is the bot, blue = players, red = hostile mobs, green = animals."),
        row("👆", "Tap / click to walk", "With the Walk tool, click any block and the bot walks there. Pick Mine / Place / Use for other actions - hold to repeat."),
        row("⌨", "PC", "WASD move · Space jump · Shift sneak · E inventory · T chat · 1-9 hotbar · wheel zoom · right click place."),
        row("📱", "Phone", "Left stick moves, buttons on the right. ⚙ → Touch → Edit layout lets you move and resize every button."),
        row("🎒", "Inventory", "Tap an item then a slot to move it. Sort, Best armor and search are at the top."),
        row("✕", "Leave", "Press ✕ Auto (or Esc) - automation takes over again so the server stays online."),
        h("button", { class: "pl-ib good big", onclick: closeMenu }, "Got it"))));
  }

  /* ------------------------------------------------------------------ boot */
  document.addEventListener("click", (e) => { if (e.target.closest("#play-open")) openPlay(); });
  window.addEventListener("bot-state", () => isOpen && renderKeys());
  addEventListener("fullscreenchange", () => setTimeout(resize, 150));
  addEventListener("resize", () => isOpen && setTimeout(resize, 100));
  matchMedia("(pointer: coarse)").addEventListener("change", () => { if (isOpen) { root.dataset.touch = touchOn() ? "1" : "0"; renderLayer(); renderToolbar(); } });
  if (/[?&]play=1/.test(location.search) || location.hash === "#play") setTimeout(openPlay, 400);
})();

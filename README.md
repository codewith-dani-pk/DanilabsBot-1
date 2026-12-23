# Bot_of_Danilabs

A Minecraft AFK bot with a live, responsive, password-locked control dashboard - **made by Danilabs**.

## Quick start
```bash
npm install
npm start          # dashboard on http://localhost:5000
```
Open the dashboard. The first time, it asks you to **create a password**. Then start the bot with the big button, or let it auto-start.
Server address, bot name and everything else can be changed from the dashboard (Settings) or in `settings.json`.

## Where can it run?
| Feature | VPS / PC / Docker (persistent) | Vercel / serverless |
|---|---|---|
| Dashboard, login, settings, system page | yes | yes (see below) |
| Bot stays connected to Minecraft, reconnect, anti-AFK, Manual Play, live console | **yes** | **no** - the process is frozen between requests |
Serverless hosts cannot hold a permanent Minecraft connection, so the dashboard says **"Not available here"** instead of showing a fake status.

## Environment variables
| Variable | Meaning |
|---|---|
| `PORT` | Dashboard port (default 5000) |
| `HOST` | Bind address (default `0.0.0.0`; use `127.0.0.1` behind a reverse proxy) |
| `DASHBOARD_PASSWORD` | Fixed dashboard password (needed on Vercel / read-only hosts). Otherwise create one in the browser. |
| `SESSION_SECRET` | Long random string; keeps logins valid across serverless instances (set it on Vercel) |
| `DATA_DIR` | Where `auth.json` (password hash) is stored (default `./data`; mount a volume in Docker) |
| `SETTINGS_FILE` | Path of `settings.json` |
| `SERVER_IP`, `SERVER_PORT`, `BOT_USERNAME`, `BOT_AUTH_PASSWORD` | Override the matching settings (keeps secrets out of Git) |
| `KEEPALIVE_URL` | Self-ping for hosts that sleep (Render, Replit) |

## Configuration guide (`settings.json`, all editable on the dashboard)
- `server.ip / port / version` - the Minecraft server. Empty version = auto-detect.
- `bot-account` - name, `offline` (cracked / Aternos) or `microsoft`, password for Microsoft.
- `utils.auto-auth` - `/register` and `/login` password for servers with an auth plugin. **No default is shipped** - set your own.
- `utils.auto-reconnect`, `auto-reconnect-delay`, `max-reconnect-delay` (exponential back-off), `connection-timeout` (seconds to wait for spawn, default 150).
- Automation switches: Anti-AFK, circle walk, look around, random jump, auto-eat, fight mobs, avoid mobs, auto-armor, auto-jump, auto-collect, auto-flee, position monitor, chat messages, bed handling. **Every module can be turned on/off live.**
- `dashboard.manual-timeout` - seconds without a heartbeat before Manual Play hands control back.

## Dashboard pages
Overview - Control (move/jump/look/hotbar/inventory + **Manual Play**) - **Automation** (all switches, follow a player, chat messages) - Console (live log + chat, search, filters, auto-scroll toggle, clear, save) - **Server** (address, version, ping, game mode, world, time, players) - **System health** (runtime, memory, CPU load, uptime, **connection history**) - Settings (connection, account, **dashboard lock**, Discord alerts).

## Security
- Dashboard is **locked**: nothing (pages, API, live stream) is served before login except the login page and `/ping`.
- Password: scrypt hash in `data/auth.json` (mode 600), never stored in plain text; `DASHBOARD_PASSWORD` is the alternative. No default password exists.
- First-time setup from another device needs the **setup code printed in the server log**.
- Signed `HttpOnly`, `SameSite=Strict` session cookie (`Secure` behind HTTPS); JSON-only POSTs (CSRF); login rate limit (5 wrong tries, then a growing wait); **Log out all devices**; auto-lock when idle.
- Passwords, `/login` `/register` arguments and Discord webhook tokens are **redacted from logs, chat and the live stream**. Settings API never returns secrets. Server errors return a generic message; details stay in the server log.
- Serve it behind HTTPS (reverse proxy, Cloudflare Tunnel...) when exposed to the internet.

## Deploy: VPS (production)
```bash
git clone <your repo> && cd Bot_of_Danilabs && npm install --omit=dev
export DASHBOARD_PASSWORD=...   # optional; or create it in the browser (check the log for the setup code)
npm install -g pm2 && pm2 start index.js --name danilabs && pm2 save && pm2 startup
```
Docker: any `node:20` image, `npm install`, `CMD ["node","index.js"]`, mount a volume at `/app/data` and `/app/settings.json`.
`Ctrl+C` / `SIGTERM` shuts down cleanly (bot leaves, dashboard streams closed).

## Deploy: Vercel (testing the dashboard only)
1. Import the repo in Vercel (framework: *Other*). `vercel.json` routes every request to `api/index.js` and serves `public/` through the login (so files are not public).
2. Set environment variables: `DASHBOARD_PASSWORD` and `SESSION_SECRET` (**required** - serverless filesystems are read-only, so no password can be created in the browser).
3. Open the site: you get the login, the dashboard and the health page. Bot buttons answer "serverless host", status shows **Not available here**.
Limits on Vercel: settings changes cannot be saved (read-only disk), login rate-limit counters are per instance, live streams are short-lived. **Run the bot itself on a VPS.**

## Tests
```bash
npm test      # syntax check of every file + 17 automated tests (node:test)
```
Tests use a mocked `mineflayer` (in `test/mock`), so they check this project's logic - login, rate limit, redaction, settings validation, reconnect/cleanup, serverless mode, graceful shutdown - **not** the real Minecraft protocol.

## Troubleshooting
- *Forgot the password*: delete `data/auth.json` and restart (a new setup code is printed). With `DASHBOARD_PASSWORD`, change the variable.
- *Cannot create a password remotely*: use the setup code from the server log, or open the dashboard on the same machine (`http://localhost:5000`).
- *Bot keeps reconnecting*: see **Health -> Connection history**; "too fast / throttle" kicks use a 1-2 minute wait automatically. Aternos servers need to be started first.
- *"Not available here"*: you are on a serverless host - see the table above.
- *Wrong version*: set `server.version` (e.g. `1.20.1`) instead of auto.

## Known limitations
- Tested with a mocked bot and in a headless browser, **not against a real Minecraft server**, and **not deployed on Vercel**.
- Manual Play is a top-down block map (no 3D view). Microsoft login flow depends on mineflayer.
- One bot per process (multi-bot manager is not built yet).
- Login rate-limit and sessions use memory / a local file: fine for one instance, not for a cluster.

## What's new in 3.3 - locked dashboard & smarter map
- **Dashboard is locked.** The first time you open it you create a password (min 6 characters). Without logging in nobody can see the page or call the API. Remote first-time setup also needs the **setup code printed in the server log**, so a stranger cannot grab an unprotected dashboard. Password is stored as a salted scrypt hash in `data/auth.json`, sessions are signed HttpOnly cookies, wrong passwords are rate-limited (5 tries, then a growing wait).
- In *Account & advanced*: change password, **Lock now**, **Auto-lock when idle**, **Log out all devices**. `DASHBOARD_PASSWORD` still works as a fixed password.
- **Map shows what things are**: trees (round canopy + trunk dot), shallow / deep water (animated), **lava with orange glow and red outline**, fire / cactus / TNT warnings, ores, chests, doors, beds, flowers, tall grass, torches, steep drops (dark edge).
- **⚠ Danger banner** when lava, fire or cactus is within 5 blocks of the bot; tapping lava to walk asks you to tap twice.
- **🔍 Look tool** (key `I`): tap any block, see what it is, its height and whether it is dangerous. Hover does the same on PC. **🗺 Legend** (key `L`) explains every colour and icon.
- The map is read from the real server world (the chunks the bot has loaded), and tap-to-walk uses the bot's pathfinder.
- Service worker no longer caches anything, so a locked page can never be shown from cache.

## What's new in 3.2 - better controls & more auto
- **Phone layouts fixed**: separate button layouts for *upright* and *sideways* phones (each remembers your edits). Fixed: stick/Jump off-screen in portrait, Bag button covering ✕ Auto, Eat button on the hotbar, and the hotbar being squashed/cut off on phones (a CSS class clash with the dashboard).
- **One-row toolbar** on phones; safe-area (notch) aware; screen stays awake while playing; no pull-to-refresh / bounce.
- **Easier walking**: tap the map → yellow destination marker + big **■ Stop walking** button. Push the stick fully to **sprint**; PC: **double-tap** a direction to sprint, arrow keys also move. Optional vibration on touch buttons.
- **Gamepad support** (Xbox / PlayStation / most Bluetooth pads): left stick walk, A jump, B sneak, X hit, Y bag, LB/RB hotbar, L3 sprint, D-pad up/down zoom, Start settings.
- **New auto features** (switch on the dashboard, in-game ⚙ → Auto, or the Launcher chips): **Auto-jump** (hops up 1-block steps while you walk), **Auto-collect drops**, **Auto-flee** (runs from mobs at 3 hearts or less, and eats).
- When manual play ends - or you close the tab - every key is released and the bot's idle state is restored.
- Service worker is now *network-first*, so updates show up immediately.

## What's new in 3.1 – Manual Play (launcher style)
Press the big green **MANUAL PLAY** button on the dashboard. A full-screen game window opens (automation pauses while you play; **✕ Auto** hands control back).
- **Block view**: top-down map of the real world around the bot – blocks, water depth, height shading, chunk borders, players / mobs / drops. *Surface* or *Inside* (caves & houses) view. No rendering heavy 3D, works on any phone.
- **PC controls** (all re-bindable in ⚙ Settings): `W A S D` move, `Space` jump, `Shift` sneak, `F` sprint, `E` inventory, `T`/`Enter` chat, `Q` drop, `G` eat, `R` hit, `1-9` hotbar, wheel = zoom. Left click uses the selected tool (Walk / Mine / Place / Use / Aim), right click = place, middle click = use, `Alt`+click = mine.
- **Mobile controls like PojavLauncher**: joystick + Jump / Hit / Sprint / Sneak / Bag / Chat / tools. In ⚙ → Touch → *Edit button layout* you can drag every button, resize it, change opacity, delete or add buttons, and reset. Pinch to zoom, tap the map to walk / mine.
- **Inventory like Minecraft**: armor + offhand + 27 slots + hotbar with durability bars. Tap an item, tap the destination to move it; Shift+click = quick move, hover + `1-9` = swap with hotbar, right-click = drop. Top bar: search, **Sort**, **Best armor**. Equip / Eat / Drop 1 / Drop all.
- **Redesigned dashboard**: one consistent "Deepslate" look (dark + light), a fixed side menu on PC and bottom tabs on phones, and four planned pages - Overview, Control, Console, Settings - where every card lines up. The free-drag layout was removed on purpose so nothing ends up scattered.
- **Easier**: first-time *How to play* guide (`?` button), hold to keep mining / placing, and a cleaner dashboard – the Launcher card has Start / Restart / Stop and one-tap Anti-AFK, Auto-eat, Auto-armor, Fight mobs, Auto-reconnect. Advanced cards start collapsed.
- **Auto**: auto-eat (now works on its own), **auto-armor** (new), fight mobs, anti-AFK – toggle them inside the game window too.
- **All connection settings editable on the dashboard**: server IP / port / version, bot name, offline or Microsoft account + password, auto-login password, reconnect delays, join position, dashboard password and port (*Account & advanced* card).
- **Install as an app (PWA)**: use the *Install app* button (Chrome / Edge on PC & Android) or *Share → Add to Home Screen* (iPhone). Phones need the dashboard on **https** (Render, Replit, a tunnel…); `localhost` works on PC.
- Fixed: compass directions (N/E/S/W were rotated), `.look north` etc.

## What's new in 3.0
- **Drive the bot** from the dashboard: hold-to-walk D-pad, jump, sneak, sprint, look, walk-to-coordinates, follow a player. Optional WASD keyboard controls.
- **Console & chat** in one place: live chat + bot log, filters, search, command history, auto-complete, saved quick buttons, log download.
- **Movable dashboard**: drag cards, resize, collapse, layout presets, lock/reset – saved in your browser.
- **Fully responsive**: phone gets a bottom tab bar (Home / Control / Console / Setup).
- **Live settings**: toggle anti-AFK, circle walk, combat, auto-eat, chat, Discord alerts… no restart needed. Saved to `settings.json`.
- Vitals, coordinates, players, inventory/hotbar, ping, memory, error list. Dark/light theme.
- Optional dashboard password, secrets via environment variables.

## Environment variables (all optional)
| Variable | Purpose |
|---|---|
| `DASHBOARD_PASSWORD` | Protects the dashboard (browser login prompt, any username) |
| `BOT_AUTH_PASSWORD` | Password for `/register` `/login` on the Minecraft server |
| `SERVER_IP`, `SERVER_PORT`, `BOT_USERNAME` | Override `settings.json` |
| `PORT` | Dashboard port (default 5000) |
| `KEEPALIVE_URL` / `RENDER_EXTERNAL_URL` | Self-ping every 10 min on hosts that sleep |

## Fixes over the original bot
- **Stop now stays stopped** (before, the disconnect handler reconnected anyway).
- `Ctrl+C` / `SIGTERM` shut down cleanly instead of being ignored.
- Logging accepts multiple arguments (error details used to be dropped).
- Uptime counts from the current connection; `auto-reconnect` setting is honoured.
- `!tp` is limited to configured owners and off by default; “hi” replies match whole words only.
- Auth detection ignores other players' chat; no more Express dependency.

See the in-app **Setup guide** (`/guide.html`) for hosting and the full command list.

## Credits
Made by **Danilabs**. Grew out of the MIT-licensed *minecraft-afk-bot* by Lamgerr – original copyright kept in `LICENSE` as the MIT license requires.

## What's new in 5.0
Locked dashboard hardening (no default passwords, log redaction, safe errors), serverless/Vercel mode with honest status, new **Automation / Server / System health** pages with connection history, configurable connection timeout, position monitor, graceful shutdown that closes live streams, a fix for a duplicate-`end` event cancelling a pending reconnect, and an automated test suite. Obsidian + teal theme.

## 3D view (5.1)

Manual Play is 3D-only (the 2D map only appears as a fallback when 3D is not running). It shows the real 3D world using
[prismarine-viewer](https://github.com/PrismarineJS/prismarine-viewer), first-person from the bot's eyes.
Move with WASD / the on-screen stick; the camera follows the bot.

- Install: `npm install` (prismarine-viewer is an optional dependency - the bot still works without it).
- The dashboard proxies the viewer at `/viewer/`, so it sits behind your dashboard login and needs no extra public port.
- The viewer listens on `127.0.0.1:viewer.port` only (default 3007), so it can never be reached around the dashboard login. 3D options (on/off, first-person, view distance) are in the dashboard under Automation > Dashboard.
- The block under the crosshair is named under it, like Minecraft's target info.
- Settings in `settings.json`: `viewer.enabled`, `viewer.port`, `viewer.firstPerson`, `viewer.viewDistance`.
- Needs a Minecraft version supported by prismarine-viewer (1.8 - 1.21.x).

## Minecraft-style controls in 3D (5.2)

- **PC:** click the view once to capture the mouse (Esc releases it). Mouse = look, **left button** = hit mob / break block (hold to keep going), **right button** = use door/chest/table or place the held block, **wheel** = hotbar, **WASD** moves relative to where you look.
- **Phone / tablet (PojavLauncher style, 5.3):** stick bottom-left, drag the free screen to look, **Break** (hold) and **Place** (hold) buttons on the right, plus Jump, Sneak, Sprint (or push the stick all the way), Eat, Chat, Bag and the hotbar. Quick tap on the screen = place / use, press and hold on the screen = break / attack. Move, resize, fade, add or delete any button in Settings > Touch. If you edited the layout before 5.3 it is reset once to this new default.

## 5.5: sleep, containers, saved places

- **Sleep at night** (Automation > Dashboard): the bot walks to the nearest bed within 48 blocks and sleeps until morning. Skipped while you play by hand; taking over wakes it.
- **Chest / furnace / crafting table**: right-click one in Manual Play and its window opens. Tap to pick up and put down, right-click for half / one, hover + 1-9 to swap with the hotbar, "Quick move" for phones. The crafting table and Inventory > 🔨 Craft have a Quick craft list (tick Max for a full stack).
- **Saved places** (📍 or key K): save where you stand, tap Go and the bot walks there. Where it dies is saved as "Last death".
- Vercel can only host the dashboard; the bot needs an always-on host (see Deploy).

## Password from the dashboard (5.7)

No environment variable needed any more.

- **First visit:** the dashboard asks you to create a password. After that it shows a **recovery key once** - save it.
- **Change it:** Settings > Account & advanced > Dashboard lock (current password + new password). Every change gives a new recovery key; "New recovery key" makes one without changing the password.
- **Forgot it:** login page > *Forgot password?* > recovery key + new password. On your own server you can also use the reset code printed in the console at start-up.
- **Where it is saved:**
  - Always-on host (VPS, Railway, Render, your PC): `data/auth.json` (use a persistent disk/volume so it survives redeploys).
  - **Vercel** has no disk. Open your project > **Storage** > create an **Upstash Redis** database > **Connect Project** > Redeploy. Vercel adds the variables by itself; you type nothing. Then open the dashboard and create your password.
- `DASHBOARD_PASSWORD` still works if you set it (it also stays valid as an emergency way in), but you do not need it.
- Note: whoever opens a brand-new dashboard first creates the password, so do that right after deploying.

## 3D view upgrades (5.8)
- **Minimap**: round 2D map in the corner of the 3D view. Toggle with the 🗺 HUD button.
- **Loading overlay**: "Loading 3D world..." until the viewer canvas is up. After 15s a **Reload 3D** button appears (also the ⟳ HUD button).
- **Damage flash**: screen flashes red when hurt, and pulses when health is 6 or below.
- These are shown in 3D mode only; the 2D map stays the fallback.

- 5.8.1: 3D status badge in Manual Play: shows "3D" when running, or why it is off (not installed / switched off / error) and what to do.

## Auto-disconnect (5.9)
Dashboard > Auto > Auto-disconnect. When on, the bot leaves the server on purpose after **N minutes online** (default 30), stays out for **Rejoin after** seconds (default 60 = 1 minute), joins again, and repeats. It never leaves while you play by hand (Manual Play); it waits and tries again. `/api/state` has `nextCycleIn` (seconds until the next planned leave).
Settings: `utils.auto-disconnect.enabled`, `.every` (minutes), `.rejoin` (seconds).

## 3D camera and Stone farm (6.0)
**Camera (3D view):** the 📷 button or **U** switches the 3D view between first person and the viewer's own third-person orbit camera (prismarine-viewer: drag = orbit, wheel = zoom). The viewer restarts for the switch and the choice is saved (`viewer.firstPerson`). In third person the mouse belongs to the viewer, so click-to-mine/place is off there; keys typed inside the viewer still reach Manual Play.

**Stone farm:** Dashboard > Automation > Stone farm, or the ⛏ button / **J** in Manual Play. Stand where the farm is, look at the stone, press *Save spot and start*. The bot then stays on that spot, keeps looking the saved way and only mines the block in front of it (default `stone`, `cobblestone`; edit "Blocks it mines"). Everything else (walking, fighting, sleeping, anti-AFK walking) is paused while it is on. It uses the best pickaxe in its inventory and walks back to the spot if pushed away. Manual Play pauses it while you play. It survives a reconnect and works with Auto-disconnect. Settings: `farm.enabled`, `farm.spot`, `farm.blocks`. API: `POST /api/farm {action: set|on|off|clear, start}`.

## 3D really tested (6.0.1)
Run once against the **real** stack (real mineflayer + real prismarine-viewer + a local Node Minecraft server + a real browser): the 3D world renders with textures, and the camera switch works. That test found and fixed two things:
- `prismarine-viewer` needs the `canvas` package but does not list it, so 3D never loaded and the dashboard said "not installed". `canvas` is now in `optionalDependencies` (installed by `npm install`) and the message names the module that is really missing.
- The dashboard rejected the viewer's own `text/plain` POSTs with 415, so the world data never arrived (only sky was shown). `/viewer/` is now handled before the JSON-only check (the login is still required).
On a host without prebuilt `canvas` binaries (rare), run `npm install canvas` and read its error.

## 6.0.2: "null is not supported"
That pop-up comes from prismarine-viewer when the server's Minecraft version is unknown to it (it supports 1.8.8 to 1.21.4, and 1.21.x newer than that is mapped to 1.21.4; names like 26.1 or versions below 1.8 give `null`). The bot now checks the version first, skips the broken 3D page, shows the reason in the 3D badge and uses the 2D map. Fix for 3D: set Server > Version to a supported version (only works if the server accepts older clients).

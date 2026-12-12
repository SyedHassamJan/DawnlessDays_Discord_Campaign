# Age of Men — live campaign

**Live:** https://tdd-live.crokator0012.workers.dev

**Changing the game?** Read [HANDOFF.md](HANDOFF.md) first: the release checklist, where things live, recipes and known pitfalls.

The TDD "Age of Men" campaign as a live multiplayer web app. It replaces the legacy `reconquista-main` page, which kept the whole game in one `index.html` and wrote `campaign.json` to GitHub with a token in the page.

- **Every realm gives orders at the same time.** Hosts march when the last realm ends its turn, when the GM forces it, or at a deadline. The GM then settles battles and approves the season.
- **The server checks every action** with the same rules code the browser uses for previews. Players cannot edit numbers in DevTools.
- **Changes appear for everyone within a second** over a WebSocket. Other realms' march orders stay hidden until they resolve.
- **No secrets in the page.** Login is Discord, or a password per realm for players who would rather not use Discord. Passwords are stored only as PBKDF2 hashes in D1.
- **Free tier.** One Cloudflare Worker (static site + API), one Durable Object, one D1 database. No R2, so no card is needed.

## Layout

| Path | What |
| :-- | :-- |
| `rules/` | Shared TypeScript rules: types, movement, economy, actions, season resolution, state diff/patch. Tests in `rules/test`. |
| `worker/` | Cloudflare Worker: Discord OAuth, realm/GM passwords, admin API, and the `Campaign` Durable Object (state, log, undo, WebSockets, deadline alarm). D1 schema in `worker/migrations/`. |
| `web/` | Next.js static export: map canvas, province panel, recruitment, GM panel. Served by the Worker. |
| `scripts/` | `import.mjs` (legacy → clean state), `clean_map.py` (map + adjacency repair), `seed.mjs`, `hash-password.mjs`, `e2e.mjs` (gameplay over real sockets), `security-e2e.mjs` (attacks against a running server). |
| `data/` | `initial-state.json` (turn 11 + Orocarni), `log.json` (legacy chronicle), `turnlog-archive.json` (legacy per-turn snapshots, kept out of the live state), `adjacency-report.json`. |

## Turn cycle

```
orders ──(all realms End turn │ GM "Resolve orders now" │ deadline passes)──▶ review ──(GM "Approve season")──▶ orders, next season
```

- **Orders:** players march hosts (one move per host per season, at most `allowance` = 3 movement points, ending on enemy ground stops the march), muster and reinforce (regiments **train for their tier in seasons**: Tier 1 = 1, Tier 2 = 2, Tier 3 = 3, Tier 4 = 4; a batch is ready when its slowest regiment is; the cost is paid at once, other realms cannot see the training, cancelling refunds it, and the GM and crusade hosts muster instantly), disband (refunds the cost; a GM disband refunds nothing), split, merge, transfer, queue construction, and **💰 Send** castas to another realm (leaves the sender's treasury at once; only the two realms see it in the chronicle). The GM sets any regiment's chevrons with − / + in the muster roll, and the paint brush works on enemy land: first click occupies (stripes), second click annexes, a click by the owner lifts the occupation. **End turn** asks for confirmation, then locks that realm. Only the GM can reopen it.
- **Resolve:** every order executes at once. Provinces where hostile hosts meet, hosts that swapped places with an enemy, and invasions of undefended enemy land are listed as *contested* for the GM.
- **The western seas:** **Ocean 1–5** are open water off the west and north coasts (Ocean 5 is the north-west sea and the strip along the north coast; Ocean 1 to 4 run south from there). Hosts cross them like any province (movement cost 1). A host boards only from a coastal province it starts the season in (entering the sea is the first step of its march, never the second), so a province between the host and the water blocks it. Nobody can own, claim, tax or build in them, and hostile hosts that meet at sea are settled by the GM like any clash. Drawn by `scripts/add_seas.py` into `map.png`; a running campaign gets them automatically.
- **Review:** players are locked. The GM records battles (losses come off the cheapest regiments first, and the losers retreat), occupies, besieges, completes or declines construction, then approves the season.
- **Approve season:** occupations annex, siege clocks tick, income, upkeep (20 %), Influence, truces, and the clock advances. A gzip snapshot of the finished season goes to D1.

## Influence (players)

The **✦** button in a player's top bar opens their Influence: what they hold, what they gain next season, and the actions they may take while orders are open. Default costs follow the legacy rules; the GM can change them.

| Cost | Action |
| :-: | :-- |
| 1 ✦ | **Declare war** (at once). Breaking a truce or betraying an ally costs 3 ✦ more (infamy). |
| 2 ✦ | **Raid**: a host in or next to an enemy province takes its revenue this season. |
| 2 ✦ | **Sabotage a siege** of your own city: +1 season, once per season. |
| 3 ✦ + 1,500 | **Bribe the gates** of a city you besiege: occupied now, yours at season's end. |
| 3 ✦ + 1,500 | **Entrench**: the host raises a fort (abandoning it is free). |
| 10 ✦ | **Call to war** (while at war): a war host at the capital; no upkeep, free regiments of the realm's own roster, disbands when its wars end. |

## Turn-map timeline

**⏱ Timeline** (everyone) steps or plays through every finished season: turns 1–10 of the old campaign (borders, sieges and hosts, from `data/turnlog-archive.json` via `scripts/build-timeline.mjs` → `web/public/timeline/legacy.json`), then each season approved on this site (the D1 season snapshots, `/api/timeline`, with march orders removed). The last stop is the live map.

## GM Workshop

The **⚒ Workshop** button (GM only, top bar) opens a full-screen section:

- **Realms:** create a realm with its name, map colour, treasury, uploaded emblem and roster: its own, another realm's, or **Every roster** (every unit in the game counts as its own, including units added later; good for event armies). Mark it **Human** (players log in; it appears under “Choose your realm” once it has a password) or **AI** (rebels, raiders, event armies: hidden from the login list and never waited for). Edit or delete realms.
- **Rosters & units:** every roster and its units. Add units (name, tier, type, men, cost, upkeep, mounted/missile, picture, other rosters that may recruit it, **General** = may be raised at any Barracks level whatever its tier, **Players may recruit it** off = only the GM can put it in a host), edit built-in ones (with Reset to the original), and remove unused ones.
- **Buildings:** add buildings with up to 5 levels, each with a cost, revenue per season and upkeep per season, and edit the built-in ones. Make them available in a province from its GM tools.
- **Economy:** the global upkeep slider (default: realms pay 20 %; “Normal” = 100 %) with a per-realm preview, plus settlement upgrade costs and revenue and Barracks costs and upkeep.
- **Influence:** turn player Influence actions on or off; set the Influence every realm gains each season, the extra per Temple, the bank limit, the infamy penalty, the cost of each action, and a per-realm bonus or penalty. Influence is added automatically when you approve a season.
- **Players & passwords:** who is online right now, who has ended their turn, password status and last login per realm. Generate passwords one at a time or for every realm without one (shown once, to copy), set your own, remove, and change the GM password.

These changes are stored in the campaign state (`content`), so they sync live, save with snapshots and exports, and can be undone. Pictures are shrunk in the browser, checked by their bytes on the server (PNG, JPEG or WebP only, 512 KB at most) and kept in D1, served at `/media/<id>`.

The GM can override anything at any time: move any host anywhere, edit realms and provinces, set a deadline, force-ready or reopen a realm, undo the last 30 GM actions, restore a season snapshot, and import or export the full state.

## Security

The browser is never trusted. Anyone can open DevTools, edit the page, or send their own messages from the console, so every protection lives on the server:

- **All game rules run on the server.** A player can only send *requests*. Each one is shape-checked by `rules/src/validate.ts`: right types and ranges, size caps, unknown fields dropped, `__proto__` and similar tricks refused. Then the rules check whose realm it is, the phase, the money, movement range and Barracks. Treasuries, Influence and positions in the browser are a read-only copy; editing them changes nothing.
- **Hidden information is never sent.** Other realms' march orders are removed before the state leaves the server, so DevTools cannot show them.
- **SQL injection:** every D1 and Durable Object query uses bound `?` parameters; user input is never part of an SQL string. `security-e2e.mjs` tries the usual injection strings at the login.
- **Sessions** are HMAC-signed, HttpOnly, Secure, SameSite=Lax cookies, so page scripts cannot read them and a forged or edited cookie is ignored. Changing or removing a realm password ends every session made with the old one. Discord users' realm and role are re-read from D1 on every connect.
- **Passwords** are stored as PBKDF2-SHA256 (100k iterations) and compared in constant time. Logins lock out after 10 failures per IP in 15 minutes.
- **Cross-site attacks:** POSTs from other origins are refused (CSRF), and only pages on this site may open the game socket (cross-site WebSocket hijacking). A strict Content-Security-Policy plus `X-Frame-Options: DENY` (see `web/public/_headers` and `SECURITY_HEADERS` in `worker/src/index.ts`) block foreign scripts, data sent to other servers, and framing.
- **Abuse limits:** messages over 16 KB are refused. Each connection may send a burst of 30 messages, then 8 per second, and a client that keeps flooding is disconnected. HTTP bodies are capped. A bad message gets an error and never takes the campaign down.
- **GM actions** are checked against the GM role on the server, and each is recorded in the D1 `audit` table with who did it.

What cannot be prevented: a logged-in player can always see what their own realm is allowed to see, and can script the actions their realm may legally take (for example, click faster). Disabling right-click or DevTools would not stop that and is not done.

## Map data fixes made on import

`scripts/clean_map.py` repairs the legacy province map; see `data/adjacency-report.json` for the full list.

- The legacy `map.png` had about 2,100 stray specks of province colour, mostly single pixels. The legacy `adj` lists were built from raw pixel contact, so the specks created **778 false borders** out of 1,175. For example, Minas Tirith "bordered" a Woodland Realm province, and Caras Sulmegor had 87 neighbours. The specks are now given to the surrounding province, and adjacency is rebuilt from the clean map: **408 borders**, at most 8 per province.
- Provinces facing each other across a drawn river or stroke up to 3 px wide count as neighbours.
- Cair Andros had no neighbours, so no host could enter or leave it. It is now linked to Northern Ithilien and Minas Tirith.
- The Orocarni were added (5 provinces, map width 3970).
- `Dol Guldur` is folded into `Dol Gul Dur`. The legacy leftovers `battles`/`fought` (from a Spanish campaign), `rivers` and `crossings` are dropped.
- **Two true sea islands have no land neighbours:** Tol Falas (`Province_90`) and Durin's Light (`Province_270`). The GM moves hosts there by hand.

## Setup

Needs Node 22+, plus Python 3 with `numpy`, `pillow` and `scipy`, and only for `npm run import`.

```sh
npm install
npm run import            # only to regenerate data/ and web/public from ../reconquista-main
npm test                  # rules tests
```

### Local

```sh
cd worker
cp .dev.vars.example .dev.vars          # put a random 64-hex SESSION_SECRET in it
npm run db:migrate                      # creates the local D1 tables
node ../scripts/hash-password.mjs __gm__ "pick-a-gm-password"   # prints SQL
npx wrangler d1 execute tdd --local --command "<the printed SQL>"
cd .. && npm run dev                    # builds web/, starts wrangler dev on :8787
GM_PASSWORD=pick-a-gm-password node scripts/seed.mjs http://127.0.0.1:8787
```

Open http://127.0.0.1:8787, log in as Game Master, and set realm passwords in the GM panel. Two test scripts run against a running local server; both change the campaign, so re-seed afterwards:

```sh
GM_PASSWORD=... GONDOR_PASSWORD=... MORDOR_PASSWORD=... node scripts/e2e.mjs http://127.0.0.1:8787
GM_PASSWORD=... MORDOR_PASSWORD=... node scripts/security-e2e.mjs http://127.0.0.1:8787
GM_PASSWORD=... GONDOR_PASSWORD=... node scripts/workshop-e2e.mjs http://127.0.0.1:8787
```

### Production (Cloudflare, free plan)

1. `cd worker && npx wrangler login`
2. **D1 database:** `npx wrangler d1 create tdd`, then paste the printed `database_id` into `wrangler.jsonc`.
3. **Tables:** `npm run db:migrate:remote`. This applies every file in `worker/migrations/` that has not been applied yet. For future schema changes, add `0002_….sql` and run it again; do not edit `0001`.
4. **Session secret:** `npx wrangler secret put SESSION_SECRET` (64 random hex characters).
5. **Discord login (optional):** create an application at https://discord.com/developers/applications and add the redirect `https://<your-worker-host>/auth/discord/callback`. Put the client id in `DISCORD_CLIENT_ID` in `wrangler.jsonc`, then run `npx wrangler secret put DISCORD_CLIENT_SECRET`. Put your own Discord user id in `GM_DISCORD_IDS`.
6. `npm run deploy` from the repo root.
7. Set the GM password: double-click **`change-gm-password.bat`** (or `node scripts/change-gm-password.mjs`), or use `hash-password.mjs` and `npx wrangler d1 execute tdd --remote --command "..."`, then run `GM_PASSWORD=... node scripts/seed.mjs https://<your-worker-host>`.
8. Apply new migrations after updates with `npm run db:migrate:remote` (from `worker/`) before `npm run deploy`.
9. Realm passwords: ⚒ Workshop → Players & passwords, or `node scripts/generate-realm-passwords.mjs <site> <passwords.txt> <hashes.sql>` then `npx wrangler d1 execute tdd --remote --file <hashes.sql>`. Keep the passwords file out of git.
10. Players log in with Discord once. The GM then assigns each one a realm in **GM → Players**, or gives them a realm password.

### Optional: R2 for snapshots

Without R2, season snapshots (gzip, about 20 KB each) are stored in D1, which is plenty for years of play. R2 is free up to 10 GB but needs a payment card on the Cloudflare account. To use it:

1. Cloudflare dashboard → **R2** → enable it (asks for the card), or run `npx wrangler r2 bucket create tdd-snapshots`.
2. In `worker/wrangler.jsonc`, uncomment the `r2_buckets` line (binding `SNAPSHOTS`, bucket `tdd-snapshots`).
3. `npm run deploy`. New snapshots go to R2, with only a pointer in D1. Old D1 snapshots still restore. If you remove the binding later, R2 snapshots can no longer be restored until it is added back.

## Map, Codex and planner

- **Realms ledger** (bottom left of the map, everyone): every realm that holds land or hosts, with provinces held, treasury and its net next season (income − upkeep; hover a row for both). Your own realm is listed first; click a row to go to that realm's capital. About 8 realms show at once; scroll the mouse wheel over it for the rest. Click the title to fold it away (remembered per browser).
- **Side panel** (Province · Chronicle · GM): hidden until needed, so the map gets the whole screen. It slides in over the map when you click a province or a host, or press **📖 Chronicle** in the top bar, and slides away with ✕, Escape, or a click on the sea. On phones it slides up from the bottom.
- **Hosts on the map:** one badge per host (several in one province sit side by side, rows of 4). Click a badge to select the host: only its **unit cards** appear, along the bottom of the map (the province panel does not open; click the badge again, ✕, or anywhere on the map to close them), one card per regiment with portrait, men and chevrons. Hover (or tap) a card for the unit's tier, type, men, cost, upkeep paid and roster. **March… / Hold** are on the strip too. Clicking a host's name in the province panel opens or closes its cards. While a march order or the GM brush is active, a badge click counts as a click on its province.
- **Find a province** (top bar): type part of a name or a realm; Enter or click centres the map on it and opens it.
- **Settlement icons** on every province (village, town, small fort, large fort, gold for a grand city): always in the settlement view, otherwise once zoomed in a little.
- **Phones:** drag to pan, two fingers to pinch-zoom, tap to pick.
- **📜 Codex** (everyone): every roster's units with tier, type, men, cost, upkeep paid and pictures; filter by roster, tier, type and name.
- **Unit portraits:** 467 of the 575 built-in units use the old map's hand-checked portraits (`web/public/units/`, copied by `node scripts/import-unit-icons.mjs` from `reconquista-main/assets/codex_icons.js`; the file is read as text, never run). A picture the GM uploads in the Workshop replaces it.
- **Fonts:** the title uses *Ringbearer* and headings use *Aniron*, both © Pete Klassen, free for private, non-commercial use only and not to be modified. They are served unchanged from `web/public/fonts/` with their original readme. If the site ever becomes commercial, replace them. Map names use *IM Fell English* (SIL Open Font License, free for any use).
- **Title screen:** the Middle-earth map under a dark vignette and the season. Visitors get **Log in to your realm** (choose the realm, type its password) or **Watch as a visitor**; someone already logged in gets **Enter as <realm>** or **Enter as the Game Master**. Shown once per browser tab.
- **Sounds:** buttons, tabs, menus and checkboxes click (`web/public/sfx/click.mp3`), the + / − steppers tick (`tick.mp3`), at 50 % volume. 🔊 in the top bar mutes them (remembered per browser).
- **Army planner** (Codex tab): pick up to 20 regiments and see men, cost, upkeep and the Barracks level needed (generals don't count). **Copy code** gives `RQ1|Realm|unit,unit,…` (the old map's format) and **Load code** reads one back. A player can muster it at one of their provinces with a high-enough Barracks; the GM can raise it anywhere.
- **Capitals:** each realm's capital shows its emblem in a gold ring with a star (★ also in the province panel). When an enemy occupies or takes it, the medallion disappears. When the province changes hands, the realm loses its capital and gains **+2✦**, and the chronicle says so. The GM names a new seat with **★ Make <realm>'s capital** in the province's GM tools; GM → Realms shows each realm's capital and which have none.
- **GM paint brush** (🖌 in the top bar): choose a realm (or “no one”), then click provinces to hand them over. Pick “Paint: off” when done; each click can be undone.

## Not done yet

- The Attila `.army_setup` export.
- Emblems for Balcoth, Beorings, Eotheod and GreenWood: upload them in ⚒ Workshop → Realms.
- Uploaded pictures that are no longer used are not cleaned up automatically (they are small).

# Age of Men — live campaign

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
| `worker/` | Cloudflare Worker: Discord OAuth, realm/GM passwords, admin API, and the `Campaign` Durable Object (state, log, undo, WebSockets, deadline alarm). D1 schema in `worker/schema.sql`. |
| `web/` | Next.js static export: map canvas, province panel, recruitment, GM panel. Served by the Worker. |
| `scripts/` | `import.mjs` (legacy → clean state), `clean_map.py` (map + adjacency repair), `seed.mjs`, `hash-password.mjs`, `e2e.mjs`. |
| `data/` | `initial-state.json` (turn 11 + Orocarni), `log.json` (legacy chronicle), `turnlog-archive.json` (legacy per-turn snapshots, kept out of the live state), `adjacency-report.json`. |

## Turn cycle

```
orders ──(all realms End turn │ GM "Resolve orders now" │ deadline passes)──▶ review ──(GM "Approve season")──▶ orders, next season
```

- **Orders:** players march hosts (one move per host per season, at most `allowance` = 3 movement points, ending on enemy ground stops the march), muster and reinforce, disband, split, merge, transfer, and queue construction. **End turn** asks for confirmation, then locks that realm. Only the GM can reopen it.
- **Resolve:** every order executes at once. Provinces where hostile hosts meet, hosts that swapped places with an enemy, and invasions of undefended enemy land are listed as *contested* for the GM.
- **Review:** players are locked. The GM records battles (losses come off the cheapest regiments first, and the losers retreat), occupies, besieges, completes or declines construction, then approves the season.
- **Approve season:** occupations annex, siege clocks tick, income, upkeep (20 %), Zeal, truces, and the clock advances. A gzip snapshot of the finished season goes to D1.

The GM can override anything at any time: move any host anywhere, edit realms and provinces, set a deadline, force-ready or reopen a realm, undo the last 30 GM actions, restore a season snapshot, and import or export the full state.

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
npx wrangler d1 execute tdd --local --file=schema.sql
node ../scripts/hash-password.mjs __gm__ "pick-a-gm-password"   # prints SQL
npx wrangler d1 execute tdd --local --command "<the printed SQL>"
cd .. && npm run dev                    # builds web/, starts wrangler dev on :8787
GM_PASSWORD=pick-a-gm-password node scripts/seed.mjs http://127.0.0.1:8787
```

Open http://127.0.0.1:8787, log in as Game Master, and set realm passwords in the GM panel. `scripts/e2e.mjs` drives a GM, Gondor and Mordor over real WebSockets. It changes the campaign, so re-seed afterwards.

### Production (Cloudflare)

1. `cd worker && npx wrangler d1 create tdd`, then paste the `database_id` into `wrangler.jsonc`.
2. `npx wrangler d1 execute tdd --remote --file=schema.sql`
3. `npx wrangler secret put SESSION_SECRET` (64 random hex characters).
4. Discord login (optional): create an application at https://discord.com/developers/applications and add the redirect `https://<your-worker-host>/auth/discord/callback`. Put the client id in `DISCORD_CLIENT_ID` in `wrangler.jsonc`, then run `npx wrangler secret put DISCORD_CLIENT_SECRET`. Put your own Discord user id in `GM_DISCORD_IDS`.
5. `npm run deploy` from the repo root.
6. Set the GM password with `hash-password.mjs` and `wrangler d1 execute tdd --remote --command ...`, then run `GM_PASSWORD=... node scripts/seed.mjs https://<your-worker-host>`.
7. Players log in with Discord once. The GM then assigns each one a realm in **GM → Players**, or gives them a realm password.

## Not done yet

- Zeal actions for players (declare war, raid, entrench, crusade): the GM applies them for now.
- Codex browser, the army planner (`RQ1` codes) and the Attila `.army_setup` export.
- The turn-map timeline, which could be built from the D1 season snapshots plus `data/turnlog-archive.json`.
- Emblems for Balcoth, Beorings, Eotheod and GreenWood (none in the legacy assets).
- Settlement-tier map icons, province search, and touch pinch-zoom.

# Handoff: Age of Men live campaign

For whoever changes this game next, whether a person or an AI agent. [README.md](README.md) says **what** the game does; this file says **how to change it safely**. Read both before your first change.

| | |
| :-- | :-- |
| Live site | https://tdd-live.crokator0012.workers.dev |
| Code | https://github.com/SyedHassamJan/DawnlessDays_Discord_Campaign (branch `main`) |
| Hosting | Cloudflare Workers, free plan: one Worker, one Durable Object (`Campaign`), one D1 database (`tdd`) |
| Last handoff | 2026-12-12 (Ocean 1–4 sea zones, recruitment turns by tier; before that: realms ledger, host badges, unit cards, side panel, sounds) |

---

## 1. Ship a change: the checklist

Run everything from `tdd-live/`. You need Node 22+.

```sh
npm install                  # once, or after pulling
npm run typecheck            # rules + worker + web
npm test                     # rules tests (40): run after any change in rules/
npm run dev                  # builds web/ and serves everything on http://127.0.0.1:8787
npm run ui-check             # second terminal: browser checks against the local server
npm run deploy               # builds web/ and uploads the Worker + site
npm run ui-check -- https://tdd-live.crokator0012.workers.dev   # confirm the live site
git add <files> && git commit && git push origin main
```

- **`npm run ui-check`** opens the site as a *visitor* (no login) and checks 18 things that have broken before: page size on 3 screens, side panel, ledger, unit strip, hover box, sounds, console errors. It changes nothing in the campaign, so it is safe on the live site. It saves screenshots to `scripts/.ui-check/`, which git ignores.
- **Database change?** Add `worker/migrations/000N_….sql`, then run `npm run db:migrate:remote` from `worker/` **before** `npm run deploy`. Never edit an applied migration.
- **Players see a change only after they refresh** (Ctrl+F5). Pages already open keep running the old version.
- **Update README.md** when behaviour changes, in the same commit.
- **Gameplay tests that log in:** `scripts/e2e.mjs`, `security-e2e.mjs` and `workshop-e2e.mjs` need realm and GM passwords and **change the campaign**. Run them only against a local server, then re-seed (README → Setup → Local).

## 2. How it fits together

```
Browser (web/, Next.js static export)          Cloudflare Worker (worker/src/index.ts)
  Game.tsx ── useCampaign.ts ── WebSocket /ws ──▶ auth (cookie) ──▶ Campaign Durable Object (worker/src/campaign.ts)
     │                                                                   │ applyAction() from rules/ → new state
     └─ uses the same rules/ code for previews ◀── patch (diff) ──────────┘ per viewer: other realms' orders removed
```

- **`rules/` is the single source of truth.** The server runs `applyAction` to decide; the browser imports the same code only for previews and numbers (income, reach, costs). A rule change goes in `rules/` and nowhere else.
- **State flows one way.** The browser sends an *action*; the Durable Object validates it, applies it, and broadcasts a *patch* (`rules/src/sync.ts`). The browser never edits state itself.
- **What viewers may see** is decided in `viewState` / `viewPatch` (`rules/src/sync.ts`). Anything secret must be removed there; hiding it in the UI is not enough.
- **GM-editable content** (units, buildings, economy and Influence numbers, emblems) lives in `state.content` and is folded over the built-in data by `loadContent` (`rules/src/data.ts`). The GM changes numbers in **⚒ Workshop**, not in code.

### Where things live

| To change… | Edit |
| :-- | :-- |
| A game rule (costs, movement, income, season end) | `rules/src/economy.ts`, `movement.ts`, `turn.ts`, `actions.ts`, then add a test in `rules/test/` |
| What a player or the GM can do (a new action) | See recipe 3a |
| Map drawing: colours, badges, capitals, labels, clicks | `web/components/MapView.tsx` (one canvas; `paint()` for colours, the big draw `useEffect` for everything on top) |
| Top bar, side panel, which overlay is open | `web/components/Game.tsx` |
| Province panel, host cards, works, GM province tools | `web/components/ProvincePanel.tsx` |
| Realms ledger (bottom left) | `web/components/RealmLedger.tsx` |
| Unit strip and hover box (bottom of the map) | `web/components/ArmyBar.tsx` |
| Codex and army planner, recruiting | `Codex.tsx`, `RecruitDialog.tsx` |
| GM Workshop (realms, units, buildings, economy, Influence, passwords) | `Workshop.tsx`, `GmPanel.tsx` |
| Click sounds | `web/lib/sound.ts` |
| All styles | `web/app/globals.css` (one file; sections are commented) |
| Login, sessions, passwords, API routes, security headers | `worker/src/index.ts`, `worker/src/auth.ts` |
| Recruitment delay (T1 = 1 … T4 = 4 seasons) | `recruitTurns` in `economy.ts`; `queueMuster` and `cancelMuster` in `actions.ts`; arrival in `releaseMusters` in `turn.ts`; hidden from other realms in `hideMuster` (`sync.ts`) |
| Turn engine, undo, deadline alarm, snapshots | `worker/src/campaign.ts` |
| Security headers of the static site | `web/public/_headers` (keep in step with `SECURITY_HEADERS` in `worker/src/index.ts`) |

## 3. Recipes

**a. A new player or GM action**
1. Add its shape to `PlayerAction` or `GmAction` in `rules/src/actions.ts`. GM actions are named `gm.…`; that prefix is what restricts them to the GM.
2. Add the same fields to `SHAPES` in `rules/src/validate.ts`. Anything not listed there is dropped before the rules see it.
3. Handle it in the `switch` of `playerAction` or `gmAction` (`actions.ts`). `applyAction` validates and routes there. Check ownership and phase like the cases around it, refuse with `fail("…")` (the player sees that message), and log with `L(...)`.
4. Call it from the UI with `act({ type: "…", … }, "success message")`. Errors come back as red toasts.
5. Add a test in `rules/test/rules.test.ts`. Add one to `security.test.ts` if a player could abuse it.

**b. Something new drawn over the map** (panel, strip, legend): pass it as a child of `<MapView>` in `Game.tsx`, so it is positioned inside the map area (`position: absolute` in CSS). Call `e.stopPropagation()` in its `onPointerDown`, so clicks on it don't also pan the map. Look at `RealmLedger` or `ArmyBar`.

**c. A clickable thing that should make a sound:** real `<button>`s sound automatically. For a `div`, add its selector to the list in `installSounds()` (`web/lib/sound.ts`). For clicks on the map canvas, call `play("click")` (as `onPick` / `onPickArmy` in `Game.tsx` do).

**d. Ship a new picture, font or sound:** put it in `web/public/…`; it is served from `/…`. The CSP allows only same-site files: no external URLs.

## 4. Gotchas (each one cost a bug)

- **The closed side panel sits just off the right edge.** `.body` uses `overflow: clip`, not `hidden`: a script (or `scrollIntoView`) can still scroll a `hidden` box, and that pushed the whole map sideways. **Never call `scrollIntoView` inside the side panel.** Scroll the `.pane` element itself, as `ArmyCard` in `ProvincePanel.tsx` does.
- **Map overlays must leave room for the side panel.** When it is open, `.body` has the class `side-open`; centre things with `calc(50% - var(--side-w) / 2)` (see `.armybar` in the CSS).
- **Clicking a host badge shows only the unit strip.** It does not select the province or open the panel (the owner's choice). While a march order or the GM paint brush is active, a badge click counts as a click on its province instead.
- **Browsers start audio only inside a click.** `sound.ts` resumes the audio context synchronously in the click (Safari needs this), and retries a sound file that failed to download. Keep both, or sounds go silent with no error.
- **Headless screenshots hide scrollbars.** To check layout, compare `scrollWidth` with `clientWidth`, as `ui-check` does, not by eye.
- **Windows / PowerShell:**
  - Commit messages: `git commit -F - @'…'@` does **not** work in PowerShell. Write the message to a file and use `git commit -F file.txt`.
  - Start the dev server from `tdd-live/` (`npm run dev`) or from `tdd-live/worker/`. Run anywhere else, wrangler finds no config and exits.
- **Recruits are not instant.** A player's `recruit` / `reinforce` pays at once and adds a `Muster` to `Province.muster` (optional field, so old saves load). Turn T + tier = the season it arrives, in `resolveSeason`. The GM (`gm.createArmy`) and crusade hosts stay instant. Tier 5 trains for 4. If the province changed hands, the cost is refunded; if the target host moved or is full, a new host forms.
- **Ocean 1–4 are real provinces** (`sea: true`, ids `Ocean_1`…`Ocean_4`, colours `#0000fa`–`#0000fd` in `map.png`). `ensureSeas` (`rules/src/seas.ts`) adds them to any campaign state on load, import, restore and undo, so a live game needs no re-seed. To redraw the zones, edit the lines in `scripts/add_seas.py` and run `python scripts/add_seas.py` (rewrites `map.png` and `rules/data/seas.json`). Code that loops over provinces must skip `p.sea` where it means land (settlement icons, capital fallback); claims and ownership are refused in `actions.ts`.
- **Units have no attack or defence numbers.** The Codex data has tier, class, men, cost, upkeep, mounted and missile only. The hover box shows those.

## 5. Rules that must not be broken

- **No secrets in the page or the repo.** The old version leaked a GitHub token from its page source. Secrets go in `npx wrangler secret put …` (production) or `worker/.dev.vars` (local, git-ignored). The Discord client id in `wrangler.jsonc` is public; that is fine.
- **The server checks everything.** Never trust a number the browser sends; the browser only sends requests.
- **Free plan:** no R2 unless the owner adds a card (README → Optional: R2).
- **Commits go to `main`**, one commit per finished change, with the attribution line the repo already uses. Check `git status` first, and never commit `.dev.vars` or password files.
- **Change the GM password** by double-clicking `change-gm-password.bat`.

## 6. Open items

- **"The UI feels janky"** (player reports, 2026-12-07). The owner parked it for later. When it comes back, ask for specifics: device, screen size, which action.
- **Host badges overlap when zoomed far out** (neighbouring provinces with several hosts). Possible fix: smaller badges, or a stacked "×3" badge below a zoom level.
- **Unit attack and defence stats:** they would need new optional fields on `Unit` (types, validate `unit` shape, the Workshop unit editor), then lines in the `ArmyBar` hover box.
- **Not checked on a real iPhone/iPad:** the sound unlock and the bottom-sheet panel on phones.
- **108 of the 575 built-in units have no portrait;** their cards show a type label (CAV, INF…). The GM can upload pictures in the Workshop.
- From the README: the Attila `.army_setup` export; four realms without emblems; unused uploaded pictures are not cleaned up.

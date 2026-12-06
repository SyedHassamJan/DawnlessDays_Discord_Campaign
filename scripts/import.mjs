#!/usr/bin/env node
// One-off import: legacy reconquista-main data -> clean tdd-live initial state + static data.
//
//   node scripts/import.mjs [path/to/reconquista-main]
//
// Writes:
//   data/initial-state.json          clean game state (turn 11 + Orocarni), no undo snapshots
//   data/turnlog-archive.json        the legacy per-turn snapshots, kept out of the live state
//   rules/data/codex.json            unit roster (575 units)
//   rules/data/buildings.json        BLD / trade buildings / settlement tables
//   web/public/map/*.png|jpg         map images as plain files
//   web/public/emblems/*.png         faction emblems (resized later by scripts/resize_emblems.py)
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const legacy = path.resolve(process.argv[2] || path.join(root, "..", "reconquista-main"));
const L = (...p) => path.join(legacy, ...p);
const R = (...p) => path.join(root, ...p);
const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const writeJSON = (p, v, pretty = false) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(v, null, pretty ? 1 : 0) + "\n");
};

const S = readJSON(L("_handoff", "campaign_turn11_live.json"));
const html = fs.readFileSync(L("index.html"), "utf8");

/* ---------- 1. Orocarni (same steps as _handoff/orocarni/apply_orocarni.py add_provinces) ---------- */
{
  const fresh = readJSON(L("_handoff", "orocarni", "orocarni_provinces.json"));
  const patch = readJSON(L("_handoff", "orocarni", "old_patch.json"));
  const byId = new Map(S.provinces.map((p) => [p.id, p]));
  if (fresh.some((n) => byId.has(n.id))) throw new Error("Orocarni already present");
  for (const n of fresh)
    for (const nb of n.adj) {
      const p = byId.get(nb);
      if (p && !p.adj.includes(n.id)) p.adj.push(n.id);
    }
  for (const [pid, e] of Object.entries(patch))
    if ("cx" in e && byId.has(pid)) Object.assign(byId.get(pid), { cx: e.cx, cy: e.cy });
  S.provinces.push(...fresh);
  S.w = 3970;
}

/* ---------- 1b. Adjacency fixes. scripts/clean_map.py later rebuilds all of `adj` from the cleaned map. ---------- */
{
  const byId = new Map(S.provinces.map((p) => [p.id, p]));
  const link = (a, b, on) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      const p = byId.get(x);
      p.adj = p.adj.filter((id) => id !== y);
      if (on) p.adj.push(y);
    }
  };
  // The Orocarni took the land where these pairs used to touch; apply_orocarni.py kept the old links.
  for (const [a, b] of [["Province_33", "Province_450"], ["Province_357", "Province_381"], ["Province_362", "Province_385"], ["Province_414", "Province_426"]]) link(a, b, false);
  // Cair Andros is a river island with no land border, so no host could ever enter or leave it. Join it to both banks.
  for (const bank of ["Province_413", "Province_433"]) link("Province_390_split_1", bank, true);
  // Province_270 (Durin's Light) is a true sea island: left unlinked; the GM moves hosts there by hand.
}

/* ---------- 2. Static data pulled out of index.html ---------- */
const literal = (startRe) => {
  // Evaluate a `const NAME={...};` object literal from the legacy page.
  const m = html.match(startRe);
  if (!m) throw new Error("not found: " + startRe);
  let i = m.index + m[0].length - 1, depth = 0, j = i;
  for (; j < html.length; j++) {
    const c = html[j];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) break;
  }
  return vm.runInNewContext("(" + html.slice(i, j + 1) + ")");
};

const tradeSrc = fs.readFileSync(L("assets", "trade_buildings.js"), "utf8");
const TRADE = vm.runInNewContext(tradeSrc + ";TRADE_BUILDINGS");
const BLD = literal(/const BLD=\{/);
const UPG = literal(/const UPG=\{/);
const AOR = literal(/const AOR_ROSTERS=\{/);
const REALM_OF = literal(/const REALM_OF=\{/);
const ALIASES = literal(/const TRADE_BUILDING_ALIASES=\{/);
for (const [k, t] of Object.entries(TRADE)) BLD[k] = { n: t.n, cost: t.l[0][0], tip: t.note || `+${t.l[0][1]} revenue per season at level 1` };

writeJSON(R("rules", "data", "buildings.json"), {
  standard: BLD,
  trade: TRADE,
  aliases: ALIASES,
  settlementUpgrade: UPG,
  settlementRevenue: { 0: 250, 1: 500, 2: 850, 3: 1300, 4: 1900 },
  garrison: { 0: 50, 1: 200, 2: 600, 3: 1200, 4: 2000 },
  barracksUpgradeCost: { 2: 2000, 3: 3500, 4: 5500 },
  barracksUpkeep: { 1: 50, 2: 100, 3: 175, 4: 275 },
}, true);

const cx = JSON.parse(html.match(/<script id="codexdata" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const units = cx.units.map((u) => {
  const faction = u.faction === "Rhun" ? "Rhurrim" : u.faction;
  const tagged = String(u.unit_key).match(/(?:^|_)t([1-4])(?:_|$)/i) || String(u.name).match(/\bT([1-4])\b/i);
  const tier = tagged ? +tagged[1] : Math.max(1, Math.min(4, Number(u.tier) || 1));
  const out = {
    key: u.unit_key, name: u.name, faction, tier,
    cost: +u.cost || 0, upkeep: +u.upkeep || 0, men: +u.men || 0,
    class: u.class || u.category || "", missile: !!u.missile, mounted: !!u.mounted,
  };
  if (AOR[u.unit_key]) out.rosters = AOR[u.unit_key].map((r) => (r === "Rhun" ? "Rhurrim" : r));
  return out;
});
// Campaign faction id -> codex roster name, where they differ.
const rosterOf = {};
for (const [k, v] of Object.entries(REALM_OF)) if (k !== v && S.factions.some((f) => f.id === k)) rosterOf[k] = v === "Rhun" ? "Rhurrim" : v;
writeJSON(R("rules", "data", "codex.json"), { cap: cx.cap || 20, rosterOf, units });

/* ---------- 3. Clean the state ---------- */
const canon = (id) => ({ Rhun: "Rhurrim", "Dol Guldur": "Dol Gul Dur" })[id] || id;
const pairs = (arr) => [...new Set((arr || []).map((p) => p.split("|").map(canon).sort().join("|")))].filter((p) => !p.split("|").some((x, i, a) => x === a[1 - i]));

const factions = S.factions
  .filter((f) => f.id !== "Harad" && f.id !== "Rhun")
  .map((f) => ({ id: f.id, name: f.name || f.id, color: f.color, treasury: Math.round(+f.treasury || 0), capital: f.capital || null, zeal: +f.zeal || 0, npc: !!f.npc }));
const fids = new Set(factions.map((f) => f.id));

const migrateBld = (k) => (k === "muster" ? "barracks" : ALIASES[k] || k);
const provinces = S.provinces.map((p) => {
  const bld = [...new Set((p.bld || []).map(migrateBld))];
  const bldLevel = {};
  for (const [k, v] of Object.entries(p.bldLevel || {})) bldLevel[migrateBld(k)] = +v || 1;
  for (const k of bld) {
    if (TRADE[k]) bldLevel[k] = Math.max(1, Math.min(5, bldLevel[k] || 1));
    if (k === "barracks") bldLevel[k] = Math.max(1, Math.min(4, bldLevel[k] || 1));
  }
  const tier = +p.tier || 0;
  return {
    id: p.id, name: p.displayName || p.modern || p.id, hex: p.hex.toLowerCase(),
    playable: !!p.playable, owner: p.owner ? canon(p.owner) : null,
    tier, terrain: p.terrain || "plains",
    value: p.playable ? { 0: 250, 1: 500, 2: 850, 3: 1300, 4: 1900 }[tier] ?? +p.value : +p.value || 0,
    move: +p.move || 1, garrison: +p.garrison || 0, coastal: !!p.coastal,
    adj: [...new Set(p.adj || [])], cx: Math.round(+p.cx || 0), cy: Math.round(+p.cy || 0),
    bld, bldLevel,
    available: (p.availableBld || []).map(migrateBld).map((k) => ({ key: k, for: canon((p.availableBldOwner || {})[k] || p.owner || "") || null })),
    queue: (p.buildQueue || []).map((j) => ({ key: migrateBld(j.key), kind: j.kind || "build", toLevel: j.toLevel, payer: canon(j.payer), cost: j.cost, turn: j.startedTurn })),
    upg: p.upg ? { toTier: p.upg.to ?? p.upg.toTier ?? tier + 1, payer: canon(p.upg.payer || p.owner), cost: p.upg.cost || 0 } : null,
    siege: p.siege ? { by: canon(p.siege.by), turns: +p.siege.turns } : null,
    occ: p.occ ? { by: canon(p.occ.by) } : null,
    raid: p.raid ? { by: canon(p.raid.by) } : null,
    ...(p.expelled ? { expelled: true } : {}),
  };
});

const codexKeys = new Set(units.map((u) => u.key));
const armies = S.armies.map((a, i) => {
  const u = Array.isArray(a.units) ? a.units : null;
  return {
    id: "a" + (i + 1), name: a.name, faction: canon(a.faction), at: a.at,
    units: u, xp: u ? u.map((_, k) => +(a.xp || [])[k] || 0) : null,
    men: +a.men || 0, fort: !!a.fort, holy: !!a.holy, order: null,
  };
});
const unknownUnits = new Set(armies.flatMap((a) => a.units || []).filter((k) => !codexKeys.has(k)));

const state = {
  version: 1,
  title: "Age of Men",
  turn: S.turn, year: S.year, season: S.season,
  map: { w: S.w, h: S.h, sea: S.sea, hmax: S.hmax },
  allowance: S.allowance || 3,
  phase: "orders",          // orders -> review -> (GM approves) -> orders
  ready: [],                // factions that ended their turn this season
  deadline: null,           // ISO time; orders resolve automatically when it passes
  contested: [],            // filled when orders resolve: provinces where hostile hosts meet
  factions, provinces, armies,
  wars: pairs(S.wars), allies: pairs(S.allies), truces: S.truces || {},
  nextArmyId: armies.length + 1,
};
writeJSON(R("data", "initial-state.json"), state);
writeJSON(R("data", "log.json"), (S.log || []).map((e) => ({ t: e.t, d: e.d, txt: e.txt, kind: e.kind || "" })));
writeJSON(R("data", "turnlog-archive.json"), S.turnlog || []);

/* ---------- 4. Images ---------- */
const mapDir = R("web", "public", "map");
fs.mkdirSync(mapDir, { recursive: true });
for (const f of ["map_b64.png", "terrain_b64.jpg", "shade_b64.jpg"])
  fs.copyFileSync(L("map_assets_extracted", f), path.join(mapDir, f.replace("_b64", "")));

const embCtx = { EMBLEMS: {} };
vm.createContext(embCtx);
for (const f of ["emblems.js", "emblems_extra.js", "emblem_aliases.js"]) {
  let src = fs.readFileSync(L("assets", f), "utf8").replace(/^"use strict";/, "");
  src = src.replace(/(^|\n)const (EMBLEMS)\s*=/, "$1$2=").replace(/(^|\n)(const|let) /g, "$1var ");
  vm.runInContext(src, embCtx);
}
const E = embCtx.EMBLEMS;
const embDir = R("web", "public", "emblems");
fs.mkdirSync(embDir, { recursive: true });
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const missing = [];
for (const f of factions) {
  const src = E[f.id] || E[f.name] || E[f.id.toLowerCase()];
  const m = typeof src === "string" && src.match(/^data:image\/(png|jpeg);base64,(.*)$/);
  if (!m) { missing.push(f.id); continue; }
  fs.writeFileSync(path.join(embDir, slug(f.id) + ".png"), Buffer.from(m[2], "base64"));
}

console.log(`state: turn ${state.turn} ${state.season} ${state.year}, ${factions.length} factions, ${provinces.length} provinces, ${armies.length} armies`);
console.log(`state size ${(JSON.stringify(state).length / 1024).toFixed(0)} KB; log ${S.log.length} entries`);
console.log(`codex ${units.length} units; wars ${state.wars.length}; allies ${state.allies.length}`);
if (unknownUnits.size) console.log("unit keys not in codex:", [...unknownUnits].join(", "));
if (missing.length) console.log("no emblem for:", missing.join(", "));

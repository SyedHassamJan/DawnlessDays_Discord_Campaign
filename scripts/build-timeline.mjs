#!/usr/bin/env node
// Turn the legacy per-turn archive (data/turnlog-archive.json) into compact timeline frames for the web map:
// one frame per finished legacy season (the last snapshot taken in that turn), turns 1–10.
// Seasons played on the live site come from the D1 season snapshots instead (/api/timeline).
//   node scripts/build-timeline.mjs   →   web/public/timeline/legacy.json
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archive = JSON.parse(fs.readFileSync(path.join(root, "data/turnlog-archive.json"), "utf8"));
const live = JSON.parse(fs.readFileSync(path.join(root, "data/initial-state.json"), "utf8"));
const canon = (id) => ({ Rhun: "Rhurrim", "Dol Guldur": "Dol Gul Dur" })[id] || id || null;

const last = new Map();
for (const e of archive) if (e.t < live.turn) last.set(e.t, e); // the live campaign starts at turn 11
const SEASONS = ["Spring", "Summer", "Autumn", "Winter"];
const frames = [...last.values()].sort((a, b) => a.t - b.t).map((e) => {
  // turn 1 = Spring 1418; four turns a year.
  const season = SEASONS[(e.t - 1) % 4], year = 1418 + Math.floor((e.t - 1) / 4);
  const prov = {};
  for (const [id, [owner, occ, siege, tier]] of Object.entries(e.snap.prov)) prov[id] = [canon(owner), canon(occ), canon(siege), tier];
  return {
    turn: e.t, season, year,
    prov,
    armies: e.snap.armies.map(([name, faction, at, men, fort]) => [name, canon(faction), at, men, fort ? 1 : 0]),
  };
});
// Realms that took part in the legacy seasons but no longer exist (colours from the legacy map).
const GONE = { Khand: "#A85A25" };
const known = new Set(live.factions.map((f) => f.id));
const seen = new Set(frames.flatMap((f) => [...Object.values(f.prov).flatMap((v) => v.slice(0, 3)), ...f.armies.map((a) => a[1])]).filter(Boolean));
const factions = [...seen].filter((id) => !known.has(id)).map((id) => ({ id, name: id, color: GONE[id] || "#777777" }));
const out = path.join(root, "web/public/timeline/legacy.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ factions, frames }));
console.log(`${frames.length} legacy seasons → ${path.relative(root, out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);

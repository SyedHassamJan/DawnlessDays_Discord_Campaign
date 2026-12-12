import seasJson from "../data/seas.json";
import type { GameState, Province } from "./types";

interface SeaDef { n: number; hex: string; cx: number; cy: number; adj: string[]; seas: number[] }
const SEAS = seasJson as SeaDef[];

/** The four western sea zones. Painted into web/public/map/map.png by scripts/add_seas.py. */
export const seaId = (n: number) => `Ocean_${n}`;

/**
 * Add Ocean 1–4 to a campaign that does not have them yet, and link them to the coast. Safe to run every time:
 * it changes nothing once the zones exist. Returns true when it changed the state.
 */
export function ensureSeas(s: GameState): boolean {
  let changed = false;
  const byId = new Map(s.provinces.map((p) => [p.id, p]));
  for (const d of SEAS) {
    const id = seaId(d.n);
    const land = d.adj.filter((x) => byId.has(x));
    const adj = [...land, ...d.seas.map(seaId)];
    let p = byId.get(id);
    if (!p) {
      p = {
        id, name: `Ocean ${d.n}`, hex: d.hex, playable: true, owner: null, tier: 0, terrain: "sea", value: 0, move: 1, garrison: 0,
        coastal: true, adj, cx: d.cx, cy: d.cy, bld: [], bldLevel: {}, available: [], queue: [], upg: null, siege: null, occ: null, raid: null, sea: true,
      } satisfies Province;
      s.provinces.push(p);
      byId.set(id, p);
      changed = true;
    }
    for (const l of land) {
      const q = byId.get(l)!;
      if (!q.adj.includes(id)) { q.adj.push(id); changed = true; }
    }
  }
  return changed;
}

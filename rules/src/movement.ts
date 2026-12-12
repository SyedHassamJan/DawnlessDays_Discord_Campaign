import { atWar, effMove } from "./economy";
import type { GameState, Province } from "./types";

export interface Reach {
  /** Movement points spent to reach each province. */
  dist: Record<string, number>;
  prev: Record<string, string>;
}

/**
 * Every province a host of `fac` standing on `from` can reach with `budget` movement points.
 * Entry cost is the province's `move` (1 with a Road). Entering ground of a realm you are at war
 * with ends the march; open water can be entered from land only as the first step of a march; a host that starts on such ground can only step one province.
 */
export function reachableFrom(s: GameState, from: string, budget: number, fac: string): Reach {
  const P = new Map<string, Province>(s.provinces.map((p) => [p.id, p]));
  const hostile = (id: string) => {
    const q = P.get(id);
    return !!(q && q.owner && q.owner !== fac && atWar(s, fac, q.owner));
  };
  const startHostile = hostile(from);
  const dist: Record<string, number> = { [from]: 0 };
  const prev: Record<string, string> = {};
  const pq: [number, string][] = [[0, from]];
  while (pq.length) {
    pq.sort((x, y) => x[0] - y[0]);
    const [d, id] = pq.shift()!;
    if (d > (dist[id] ?? Infinity)) continue;
    if (id !== from && (hostile(id) || startHostile)) continue;
    const p = P.get(id);
    if (!p) continue;
    for (const n of p.adj) {
      const q = P.get(n);
      if (!q || !q.playable) continue;
      // Putting to sea takes a whole step: a host boards only from the province it starts the season in.
      if (q.sea && !p.sea && id !== from) continue;
      const nd = d + effMove(q);
      if (nd <= budget && nd < (dist[n] ?? Infinity)) {
        dist[n] = nd;
        prev[n] = id;
        pq.push([nd, n]);
      }
    }
  }
  return { dist, prev };
}

/** Path (excluding the start) to `to`, or null when out of reach. */
export function pathTo(r: Reach, from: string, to: string): string[] | null {
  if (to === from || r.dist[to] === undefined) return null;
  const path: string[] = [];
  for (let at = to; at !== from; at = r.prev[at]) path.unshift(at);
  return path;
}

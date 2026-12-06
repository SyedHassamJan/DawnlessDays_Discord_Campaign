"use client";
import type { Army, Faction, GameState, Season } from "@tdd/rules";

/** One season on the turn-map timeline. */
export interface Frame {
  key: string;
  turn: number;
  label: string;
  /** legacy = the old single-page campaign (owners and hosts only); season = a finished season of this site. */
  source: "legacy" | "season";
  /** For season frames: the snapshot id at /api/timeline/<id>. */
  id?: number;
}

interface LegacyFile {
  factions: Pick<Faction, "id" | "name" | "color">[];
  frames: { turn: number; season: Season; year: number; prov: Record<string, [string | null, string | null, string | null, number]>; armies: [string, string, string, number, number][] }[];
}

let legacy: Promise<LegacyFile> | null = null;
const legacyFile = () => (legacy ??= fetch("/timeline/legacy.json").then((r) => r.json() as Promise<LegacyFile>));
const seasonCache = new Map<number, Promise<GameState>>();

/** Every finished season, oldest first: the legacy turns, then the seasons approved on this site. */
export async function listFrames(): Promise<Frame[]> {
  const [old, now] = await Promise.all([
    legacyFile().catch(() => ({ frames: [] }) as unknown as LegacyFile),
    fetch("/api/timeline").then((r) => r.json() as Promise<{ seasons: { id: number; turn: number; label: string }[] }>).catch(() => ({ seasons: [] })),
  ]);
  const frames: Frame[] = old.frames.map((f) => ({ key: `l${f.turn}`, turn: f.turn, label: `${f.season} ${f.year}`, source: "legacy" }));
  for (const x of now.seasons) {
    if (frames.some((f) => f.turn === x.turn)) continue;
    frames.push({ key: `s${x.id}`, turn: x.turn, id: x.id, label: x.label.replace(/^Turn \d+ · /, ""), source: "season" });
  }
  return frames.sort((a, b) => a.turn - b.turn);
}

/** The map state for a frame. Legacy frames only record owners, sieges, tiers and hosts: everything else comes from `live`. */
export async function loadFrame(f: Frame, live: GameState): Promise<GameState> {
  if (f.source === "season") {
    if (!seasonCache.has(f.id!)) seasonCache.set(f.id!, fetch(`/api/timeline/${f.id}`).then((r) => { if (!r.ok) throw new Error("Could not load that season"); return r.json(); }));
    const s = await seasonCache.get(f.id!)!;
    return { ...s, contested: [] };
  }
  const file = await legacyFile();
  const x = file.frames.find((y) => y.turn === f.turn)!;
  const factions = [...live.factions, ...file.factions.filter((g) => !live.factions.some((h) => h.id === g.id)).map((g) => ({ ...g, treasury: 0, capital: null, zeal: 0, npc: true }))];
  const provinces = live.provinces.map((p) => {
    const o = x.prov[p.id];
    if (!o) return p.playable ? { ...p, owner: null, occ: null, siege: null } : p; // e.g. the Orocarni, added later
    return { ...p, owner: o[0], occ: o[1] ? { by: o[1] } : null, siege: o[2] ? { by: o[2], turns: 0 } : null, tier: o[3] };
  });
  const armies: Army[] = x.armies.map(([name, faction, at, men, fort], i) => ({
    id: `h${i}`, name, faction, at, men, fort: !!fort, units: null, xp: null, holy: false, order: null,
  }));
  return { ...live, turn: x.turn, season: x.season, year: x.year, phase: "review", ready: [], contested: [], factions, provinces, armies };
}

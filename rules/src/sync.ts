import type { Actor, Army, Faction, GameState, LogEntry, Province } from "./types";

/** A change to the game state: changed records replace the old ones by id, plus changed top-level fields. */
export interface Patch {
  set?: Partial<Omit<GameState, "factions" | "provinces" | "armies">>;
  factions?: Faction[];
  provinces?: Province[];
  armies?: Army[];
  removedArmies?: string[];
}

const ENTITY = new Set(["factions", "provinces", "armies"]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function diffList<T extends { id: string }>(a: T[], b: T[]) {
  const before = new Map(a.map((x) => [x.id, x]));
  const changed = b.filter((x) => !same(before.get(x.id), x));
  const now = new Set(b.map((x) => x.id));
  const removed = a.filter((x) => !now.has(x.id)).map((x) => x.id);
  return { changed, removed };
}

export function diffState(a: GameState, b: GameState): Patch | null {
  const p: Patch = {};
  const set: Record<string, unknown> = {};
  for (const k of Object.keys(b) as (keyof GameState)[]) if (!ENTITY.has(k) && !same(a[k], b[k])) set[k] = b[k];
  if (Object.keys(set).length) p.set = set as Patch["set"];
  const f = diffList(a.factions, b.factions);
  if (f.changed.length) p.factions = f.changed;
  const pr = diffList(a.provinces, b.provinces);
  if (pr.changed.length) p.provinces = pr.changed;
  const ar = diffList(a.armies, b.armies);
  if (ar.changed.length) p.armies = ar.changed;
  if (ar.removed.length) p.removedArmies = ar.removed;
  // Factions and provinces are never removed through actions; a full state resync covers GM imports.
  return Object.keys(p).length ? p : null;
}

export function applyPatch(s: GameState, p: Patch): GameState {
  const upsert = <T extends { id: string }>(list: T[], items?: T[]) => {
    if (!items) return list;
    const by = new Map(items.map((x) => [x.id, x]));
    const out = list.map((x) => by.get(x.id) || x);
    for (const x of items) if (!list.some((y) => y.id === x.id)) out.push(x);
    return out;
  };
  let armies = upsert(s.armies, p.armies);
  if (p.removedArmies) armies = armies.filter((a) => !p.removedArmies!.includes(a.id));
  return { ...s, ...(p.set || {}), factions: upsert(s.factions, p.factions), provinces: upsert(s.provinces, p.provinces), armies };
}

/* ---------- what each viewer may see ---------- */
const canSeeOrders = (viewer: Actor, a: Army) => viewer.role === "gm" || (viewer.role === "player" && viewer.faction === a.faction);
const hideOrder = (viewer: Actor) => (a: Army): Army => (a.order && !canSeeOrders(viewer, a) ? { ...a, order: null } : a);

/** Regiments in training are a realm's secret: other realms see no muster at all. */
const hideMuster = (viewer: Actor) => (p: Province): Province => {
  if (!p.muster?.length || viewer.role === "gm") return p;
  const mine = viewer.role === "player" ? p.muster.filter((m) => m.faction === viewer.faction) : [];
  if (mine.length === p.muster.length) return p;
  const { muster: _hidden, ...rest } = p;
  return mine.length ? { ...rest, muster: mine } : rest;
};

export function viewState(s: GameState, viewer: Actor): GameState {
  return { ...s, armies: s.armies.map(hideOrder(viewer)), provinces: s.provinces.map(hideMuster(viewer)) };
}

export function viewPatch(p: Patch, viewer: Actor): Patch {
  const out = p.armies ? { ...p, armies: p.armies.map(hideOrder(viewer)) } : { ...p };
  if (p.provinces) out.provinces = p.provinces.map(hideMuster(viewer));
  return out;
}

export const canSeeLog = (viewer: Actor, e: Pick<LogEntry, "only">) =>
  !e.only || viewer.role === "gm" || (viewer.role === "player" && viewer.faction === e.only);

import { ALL_ROSTERS, BARRACKS_UPKEEP, CODEX, RATES, TRADE, UNITS } from "./data";
import type { Army, Faction, GameState, Province, Unit } from "./types";

export const pairKey = (a: string, b: string) => [a, b].sort().join("|");
export const atWar = (s: GameState, a?: string | null, b?: string | null) => !!a && !!b && a !== b && s.wars.includes(pairKey(a, b));
export const isAllied = (s: GameState, a?: string | null, b?: string | null) => !!a && !!b && a !== b && s.allies.includes(pairKey(a, b));

export const prov = (s: GameState, id: string): Province | undefined => s.provinces.find((p) => p.id === id);
export const fac = (s: GameState, id: string | null | undefined): Faction | undefined => (id ? s.factions.find((f) => f.id === id) : undefined);
export const army = (s: GameState, id: string): Army | undefined => s.armies.find((a) => a.id === id);

/** Realms that must end their turn before orders resolve: not NPC, and still holding land or hosts. */
export function playerFactions(s: GameState): string[] {
  return s.factions
    .filter((f) => !f.npc && (s.provinces.some((p) => p.owner === f.id) || s.armies.some((a) => a.faction === f.id)))
    .map((f) => f.id);
}

export const effMove = (p: Province) => (p.bld.includes("road") ? 1 : p.move);
export const barracksLevel = (p?: Province) => (p && p.bld.includes("barracks") ? Math.max(1, p.bldLevel.barracks || 1) : 0);
export const tradeLevel = (p: Province, key: string) => (TRADE[key] && p.bld.includes(key) ? Math.max(1, Math.min(TRADE[key].l.length, p.bldLevel[key] || 1)) : 0);
export const tradeRevenue = (p: Province, key: string) => {
  const l = tradeLevel(p, key);
  return l ? TRADE[key].l[l - 1][1] : 0;
};
/** Nominal upkeep of the province's levelled buildings (GM-defined; the global discount applies). */
export const buildingUpkeep = (p: Province) =>
  Object.keys(TRADE).reduce((t, k) => { const l = tradeLevel(p, k); return t + (l ? TRADE[k].l[l - 1][2] || 0 : 0); }, 0);
export const tradeIncome = (p: Province) => Object.keys(TRADE).reduce((t, k) => t + tradeRevenue(p, k), 0);
/** Blacksmith: regiments mustered here start with chevrons = its level, but only where a Barracks lets the tile recruit. */
export const forgeRank = (p?: Province) => (p && barracksLevel(p) && p.bld.includes("blacksmith") ? Math.min(9, tradeLevel(p, "blacksmith")) : 0);
/** Siege length in seasons. */
export const holdout = (p: Province) =>
  Math.max(1, (p.tier >= 4 ? 5 : p.tier === 3 ? 4 : 3) + (p.bld.includes("port") ? 1 : 0) + (p.bld.includes("granary") ? 1 : 0) - (p.bld.includes("synagogue") ? 1 : 0));

const owned = (s: GameState, fid: string) => s.provinces.filter((p) => p.playable && p.owner === fid && !p.occ);
export const zealCap = (s: GameState, fid: string) => Math.max(0, RATES.zeal.max - owned(s, fid).filter((p) => p.bld.includes("synagogue")).length);
/** Influence a realm gains at the end of the season (before the cap). */
export const zealGain = (s: GameState, fid: string) =>
  RATES.zeal.perSeason + RATES.zeal.perChurch * owned(s, fid).filter((p) => p.bld.includes("church")).length + (RATES.zeal.perRealm[fid] || 0);

/* ---------- units ---------- */
export const unitOf = (k: string): Unit | undefined => UNITS[k];
/** May this realm recruit the unit from its own roster? Units from other rosters are allowed but flagged. */
export function canServe(u: Unit, fid: string) {
  const realm = CODEX.rosterOf[fid] || fid;
  if (realm === ALL_ROSTERS) return true;
  return u.faction === realm || (u.rosters || []).includes(realm);
}
export const unitsCost = (keys: string[]) => keys.reduce((t, k) => t + (UNITS[k]?.cost || 0), 0);
export function syncMen(a: Army) {
  if (a.units) a.men = a.units.reduce((t, k) => t + (UNITS[k]?.men || 0), 0);
}
export function armyUpkeepFull(a: Army) {
  if (a.holy) return 0;
  if (a.units && a.units.length) {
    const u = a.units.reduce((t, k) => t + (UNITS[k]?.upkeep || 0), 0);
    if (u > 0) return u;
  }
  return Math.round(a.men * 2.1);
}
/** Share of nominal upkeep realms actually pay (GM setting, 0.2 by default). */
export const upkeepPaid = () => 1 - RATES.upkeepDiscount;
export const armyUpkeep = (a: Army) => Math.round(armyUpkeepFull(a) * upkeepPaid());
export const barracksUpkeep = (p: Province) => (p.bld.includes("barracks") ? BARRACKS_UPKEEP[barracksLevel(p)] || 0 : 0);

/* ---------- income ---------- */
export interface IncomeRow { id: string; v: number; note: string }
/** Income per season: own un-occupied provinces + trade buildings; raids redirect revenue; +5 % per Synagogue. */
export function incomeOf(s: GameState, fid: string): { rows: IncomeRow[]; total: number } {
  const rows: IncomeRow[] = [];
  let total = 0;
  for (const p of s.provinces) {
    if (!p.playable || p.occ) continue;
    const v = p.value + tradeIncome(p);
    if (p.owner === fid) {
      if (p.raid && fac(s, p.raid.by)) { rows.push({ id: p.id, v: 0, note: `raided by ${p.raid.by}` }); continue; }
      rows.push({ id: p.id, v, note: "" });
      total += v;
    } else if (p.raid?.by === fid) {
      rows.push({ id: p.id, v, note: "raid" });
      total += v;
    }
  }
  const syn = owned(s, fid).filter((p) => p.bld.includes("synagogue")).length;
  if (syn && total) {
    const bonus = Math.round(total * 0.05 * syn);
    rows.push({ id: "synagogues", v: bonus, note: `+${5 * syn}%` });
    total += bonus;
  }
  return { rows, total };
}
export function upkeepOf(s: GameState, fid: string) {
  const armies = s.armies.filter((a) => a.faction === fid).reduce((t, a) => t + armyUpkeep(a), 0);
  const barracks = owned(s, fid).reduce((t, p) => t + Math.round(barracksUpkeep(p) * upkeepPaid()), 0);
  const buildings = owned(s, fid).reduce((t, p) => t + Math.round(buildingUpkeep(p) * upkeepPaid()), 0);
  return { armies, barracks, buildings, total: armies + barracks + buildings };
}
/** Informational host cap (not enforced, as in the legacy game). */
export function hostCap(s: GameState, fid: string) {
  const ps = s.provinces.filter((p) => p.playable && p.owner === fid);
  return Math.min(1 + Math.floor(ps.length / 4), 1 + ps.filter((p) => barracksLevel(p)).length);
}

/** Seasons a batch of regiments needs to train: Tier 1 = 1 … Tier 4 = 4 (a batch is ready when its slowest regiment is). */
export const recruitTurns = (keys: string[]) =>
  Math.max(1, ...keys.map((k) => Math.min(4, Math.max(1, UNITS[k]?.tier || 1))));

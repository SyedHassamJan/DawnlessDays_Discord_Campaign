import codexJson from "../data/codex.json";
import buildingsJson from "../data/buildings.json";
import type { BuildingDef, BuildingLevel, Content, Unit, ZealRules } from "./types";

export interface TradeBuilding { n: string; note?: string; l: BuildingLevel[] }
export interface StdBuilding { n: string; cost: number; tip: string }

/* ---------------- built-in data (from the legacy campaign) ---------------- */
const BASE_CODEX = codexJson as { cap: number; rosterOf: Record<string, string>; units: Unit[] };
const B = buildingsJson as unknown as {
  standard: Record<string, StdBuilding>;
  trade: Record<string, TradeBuilding>;
  settlementUpgrade: Record<string, { cost: number; n: string; revenue: number }>;
  settlementRevenue: Record<string, number>;
  garrison: Record<string, number>;
  barracksUpgradeCost: Record<string, number>;
  barracksUpkeep: Record<string, number>;
};
/** Default share of nominal upkeep (armies and Barracks) that realms do NOT pay. */
export const DEFAULT_UPKEEP_DISCOUNT = 0.8;
export const ZEAL_DEFAULTS: ZealRules = {
  enabled: true, perSeason: 1, perChurch: 1, max: 10, infamy: 3,
  costs: { declareWar: 1, raid: 2, sabotage: 2, bribe: 3, entrench: 3, crusade: 10 },
  gold: { entrench: 1500, bribe: 1500 },
  perRealm: {},
};
export const TIER_NAMES = ["Village", "Unfortified town", "Fortified city · small", "Fortified city · large", "Grand city"];
export const UNIT_CLASSES: Record<string, string> = {
  inf_mel: "Melee infantry", inf_spr: "Spear infantry", inf_pik: "Pike infantry", inf_mis: "Missile infantry",
  cav_shk: "Shock cavalry", cav_mis: "Missile cavalry", art: "Artillery / monster", com: "Commander",
};
/** Most regiments in one host. */
export const ARMY_CAP = BASE_CODEX.cap || 20;
export const GARRISON = B.garrison;

/*
 * ---------------- live tables ----------------
 * The GM can add and edit units, rosters, buildings and economy numbers during the campaign. Those
 * changes live in `GameState.content` (so they sync, save and undo with everything else), and
 * `loadContent` folds them over the built-in data into the tables below. The objects keep their
 * identity, so every module that imported them sees the current values.
 * Call `loadContent(state.content)` before using the tables for a state; the rules do this themselves
 * in applyAction / resolveOrders / resolveSeason, and the web client on every render.
 */
export const CODEX: { cap: number; rosterOf: Record<string, string>; units: Unit[] } = { cap: ARMY_CAP, rosterOf: {}, units: [] };
export const UNITS: Record<string, Unit> = {};
export const BLD: Record<string, StdBuilding> = {};
export const TRADE: Record<string, TradeBuilding> = {};
export const SETTLEMENT_UPGRADE: Record<string, { cost: number; n: string; revenue: number }> = {};
export const SETTLEMENT_REVENUE: Record<string, number> = {};
export const BARRACKS_UPGRADE_COST: Record<string, number> = {};
export const BARRACKS_UPKEEP: Record<string, number> = {};
/** Uploaded emblems by realm id (otherwise /emblems/<slug>.png). */
export const EMBLEMS: Record<string, string> = {};
export const RATES: { upkeepDiscount: number; zeal: ZealRules } = { upkeepDiscount: DEFAULT_UPKEEP_DISCOUNT, zeal: structuredClone(ZEAL_DEFAULTS) };

const reset = <T>(target: Record<string, T>, src: Record<string, T>) => {
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, structuredClone(src));
};

/** The built-in definition of a building, in the editable form. */
export function baseBuilding(key: string): BuildingDef | undefined {
  const std = B.standard[key], tr = B.trade[key];
  if (!std && !tr) return undefined;
  return { n: (std || tr).n, tip: std?.tip || "", levels: tr ? tr.l.map((x) => [...x] as BuildingLevel) : [[std.cost, 0]] };
}
export const isBaseBuilding = (key: string) => !!(B.standard[key] || B.trade[key]);
export const isBaseUnit = (key: string) => BASE_CODEX.units.some((u) => u.key === key);

let loaded: string | null = null;
export function loadContent(c: Content | undefined) {
  const key = JSON.stringify(c ?? null);
  if (key === loaded) return;
  loaded = key;
  const removed = new Set(c?.removedUnits || []);
  const units = new Map(BASE_CODEX.units.map((u) => [u.key, u]));
  for (const [k, u] of Object.entries(c?.units || {})) units.set(k, { ...u, key: k });
  CODEX.units = [...units.values()].filter((u) => !removed.has(u.key));
  reset(UNITS, Object.fromEntries(CODEX.units.map((u) => [u.key, u])));
  reset(CODEX.rosterOf, { ...BASE_CODEX.rosterOf, ...(c?.rosterOf || {}) });

  reset(BLD, B.standard);
  reset(TRADE, B.trade);
  for (const [k, b] of Object.entries(c?.buildings || {})) {
    BLD[k] = { n: b.n, cost: b.levels[0][0], tip: b.tip || "" };
    // A building with revenue, upkeep or more than one level is a "trade" building: levelled, with income per level.
    if (b.levels.length > 1 || b.levels.some((l) => l[1] > 0 || (l[2] || 0) > 0)) TRADE[k] = { n: b.n, l: b.levels.map((l) => [...l] as BuildingLevel) };
    else delete TRADE[k];
  }

  const e = c?.economy || {};
  reset(SETTLEMENT_UPGRADE, B.settlementUpgrade);
  reset(SETTLEMENT_REVENUE, B.settlementRevenue);
  reset(BARRACKS_UPGRADE_COST, B.barracksUpgradeCost);
  reset(BARRACKS_UPKEEP, B.barracksUpkeep);
  for (const [t, v] of Object.entries(e.settlementCost || {})) if (SETTLEMENT_UPGRADE[t]) SETTLEMENT_UPGRADE[t].cost = v;
  for (const [t, v] of Object.entries(e.settlementRevenue || {})) {
    SETTLEMENT_REVENUE[t] = v;
    if (SETTLEMENT_UPGRADE[t]) SETTLEMENT_UPGRADE[t].revenue = v;
  }
  Object.assign(BARRACKS_UPGRADE_COST, e.barracksCost || {});
  Object.assign(BARRACKS_UPKEEP, e.barracksUpkeep || {});
  RATES.upkeepDiscount = e.upkeepDiscount ?? DEFAULT_UPKEEP_DISCOUNT;
  const z = c?.zeal || {};
  RATES.zeal = {
    ...ZEAL_DEFAULTS, ...z,
    costs: { ...ZEAL_DEFAULTS.costs, ...(z.costs || {}) }, gold: { ...ZEAL_DEFAULTS.gold, ...(z.gold || {}) }, perRealm: { ...(z.perRealm || {}) },
  } as ZealRules;

  reset(EMBLEMS, c?.emblems || {});
}
loadContent(undefined);

/** A realm whose roster is this recruits every unit in the game as its own, including units the GM adds later. */
export const ALL_ROSTERS = "*";

/** Roster names: every unit's roster, plus each realm's own (which may still be empty). */
export function rosterNames(factionIds: string[] = []): string[] {
  const names = new Set(CODEX.units.map((u) => u.faction));
  for (const f of factionIds) if (CODEX.rosterOf[f] !== ALL_ROSTERS) names.add(CODEX.rosterOf[f] || f);
  return [...names].sort((a, b) => a.localeCompare(b));
}

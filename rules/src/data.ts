import codexJson from "../data/codex.json";
import buildingsJson from "../data/buildings.json";
import type { Unit } from "./types";

export interface TradeBuilding { n: string; note?: string; l: [number, number][] }
export interface StdBuilding { n: string; cost: number; tip: string }

export const CODEX = codexJson as { cap: number; rosterOf: Record<string, string>; units: Unit[] };
export const UNITS: Record<string, Unit> = Object.fromEntries(CODEX.units.map((u) => [u.key, u]));
/** Most regiments in one host. */
export const ARMY_CAP = CODEX.cap || 20;

const B = buildingsJson as unknown as {
  standard: Record<string, StdBuilding>;
  trade: Record<string, TradeBuilding>;
  settlementUpgrade: Record<string, { cost: number; n: string; revenue: number }>;
  settlementRevenue: Record<string, number>;
  garrison: Record<string, number>;
  barracksUpgradeCost: Record<string, number>;
  barracksUpkeep: Record<string, number>;
};
export const BLD = B.standard;
export const TRADE = B.trade;
export const SETTLEMENT_UPGRADE = B.settlementUpgrade;
export const SETTLEMENT_REVENUE = B.settlementRevenue;
export const GARRISON = B.garrison;
export const BARRACKS_UPGRADE_COST = B.barracksUpgradeCost;
export const BARRACKS_UPKEEP = B.barracksUpkeep;

/** Every realm pays only 20 % of nominal upkeep (armies and barracks). Changed by hand, never automatically. */
export const UPKEEP_DISCOUNT = 0.8;
export const ZEAL_MAX = 10;
export const TIER_NAMES = ["Village", "Unfortified town", "Fortified city · small", "Fortified city · large", "Grand city"];

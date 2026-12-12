export type Season = "Spring" | "Summer" | "Autumn" | "Winter";
export const SEASONS: Season[] = ["Spring", "Summer", "Autumn", "Winter"];

export interface Faction {
  id: string;
  name: string;
  color: string;
  treasury: number;
  capital: string | null;
  zeal: number;
  /** NPC realms are GM-controlled and never need to end a turn. */
  npc: boolean;
}

export type JobKind = "build" | "barracksUpgrade" | "tradeUpgrade";
export interface Job {
  key: string;
  kind: JobKind;
  toLevel?: number;
  payer: string;
  cost: number;
  turn: number;
}

/** Regiments paid for and in training at a Barracks. They join a host when the season counter reaches `due`. */
export interface Muster {
  id: number;
  faction: string;
  units: string[];
  xp: number[];
  /** Turn number at which they arrive (ordered on turn T, tier N: arrive when turn T+N opens). */
  due: number;
  cost: number;
  /** Host to reinforce on arrival; absent = they form a new host called `name`. */
  army?: string;
  name?: string;
}

export interface Province {
  id: string;
  name: string;
  /** Colour of this province in map.png: the link between data and the map image. */
  hex: string;
  playable: boolean;
  owner: string | null;
  tier: number;
  terrain: "plains" | "hills" | "mountain" | string;
  value: number;
  move: number;
  garrison: number;
  coastal: boolean;
  adj: string[];
  cx: number;
  cy: number;
  bld: string[];
  bldLevel: Record<string, number>;
  /** Buildings the GM has unlocked here, and for which realm. */
  available: { key: string; for: string | null }[];
  queue: Job[];
  /** Regiments in training here (optional: older saves have none). Only the owning realm and the GM see them. */
  muster?: Muster[];
  upg: { toTier: number; payer: string; cost: number } | null;
  /** sab = turn in which the defender last sabotaged this siege (once per season). */
  siege: { by: string; turns: number; sab?: number } | null;
  occ: { by: string } | null;
  raid: { by: string } | null;
  expelled?: boolean;
  /** Open water (Ocean 1–4): hosts may enter it like any province, but nobody can own, build in or claim it. */
  sea?: boolean;
}

export interface Order {
  to: string;
  /** Provinces entered, in order, ending with `to`. */
  path: string[];
}

export interface Army {
  id: string;
  name: string;
  faction: string;
  at: string;
  /** Codex unit keys, one per regiment. null = legacy free-form host (men only). */
  units: string[] | null;
  /** Chevrons per regiment, parallel to units. */
  xp: number[] | null;
  men: number;
  fort: boolean;
  holy: boolean;
  /** Movement order for this season; hidden from other realms until resolved. */
  order: Order | null;
}

export interface Contest {
  at: string;
  factions: string[];
  /** meet: hostile hosts end in one province. crossed: hostile hosts swapped places.
   *  invasion: a host ended on undefended ground of a realm it is at war with. */
  kind: "meet" | "crossed" | "invasion";
}

export type Phase = "orders" | "review";

export interface GameState {
  version: number;
  title: string;
  turn: number;
  year: number;
  season: Season;
  map: { w: number; h: number; sea: string; hmax: number };
  allowance: number;
  /** orders: realms give orders simultaneously. review: moves are resolved, GM settles battles then approves. */
  phase: Phase;
  ready: string[];
  deadline: string | null;
  contested: Contest[];
  factions: Faction[];
  provinces: Province[];
  armies: Army[];
  wars: string[];
  allies: string[];
  truces: Record<string, number>;
  nextArmyId: number;
  nextMusterId?: number;
  /** The GM's additions and edits to units, rosters, buildings, emblems and economy numbers. */
  content?: Content;
}

/** A building in editable form. levels[i] = [cost to build (i = 0) or upgrade to level i+1, revenue per season at level i+1,
 *  nominal upkeep per season at level i+1 (optional; the global upkeep discount applies)]. */
export interface BuildingDef {
  n: string;
  tip?: string;
  levels: BuildingLevel[];
}
export type BuildingLevel = [number, number] | [number, number, number];

export type ZealAct = "declareWar" | "raid" | "sabotage" | "bribe" | "entrench" | "crusade";
export interface ZealRules {
  /** May players spend Influence themselves? */
  enabled: boolean;
  /** Gained by every realm each season. */
  perSeason: number;
  /** Extra per Temple the realm owns. */
  perChurch: number;
  /** Most Influence a realm can bank (each Synagogue lowers it by 1). */
  max: number;
  /** Influence lost on top of the war cost when breaking a truce or betraying an ally. */
  infamy: number;
  costs: Record<ZealAct, number>;
  /** Castas paid on top of the Influence. */
  gold: { entrench: number; bribe: number };
  /** Extra Influence per season for single realms (may be negative). */
  perRealm: Record<string, number>;
}

export interface Content {
  /** Units added or edited by the GM, by key (replacing the built-in unit with that key). */
  units?: Record<string, Unit>;
  /** Built-in units the GM removed. */
  removedUnits?: string[];
  /** Which roster a realm recruits from, when it is not the realm's own id. */
  rosterOf?: Record<string, string>;
  /** Buildings added or edited by the GM, by key. */
  buildings?: Record<string, BuildingDef>;
  /** Uploaded emblem URL by realm id. */
  emblems?: Record<string, string>;
  economy?: {
    /** Share of nominal army and Barracks upkeep that realms do not pay (0 = full upkeep, 0.8 = pay 20 %). */
    upkeepDiscount?: number;
    /** Cost to upgrade a settlement to tier N (1–4). */
    settlementCost?: Record<string, number>;
    /** Revenue per season of a settlement of tier N (0–4). */
    settlementRevenue?: Record<string, number>;
    /** Cost to upgrade Barracks to level N (2–4). */
    barracksCost?: Record<string, number>;
    /** Nominal upkeep of Barracks level N (1–4). */
    barracksUpkeep?: Record<string, number>;
  };
  zeal?: Partial<Omit<ZealRules, "costs" | "gold">> & { costs?: Partial<ZealRules["costs"]>; gold?: Partial<ZealRules["gold"]> };
}

export interface LogLine {
  txt: string;
  kind: "" | "turn" | "battle";
  /** If set, only this realm (and the GM) sees the line. */
  only?: string;
}

export interface LogEntry extends LogLine {
  id: number;
  t: number;
  d: string;
}

export type Actor =
  | { role: "gm"; name?: string }
  | { role: "player"; faction: string; name?: string }
  | { role: "spectator"; name?: string };

export interface Unit {
  key: string;
  name: string;
  faction: string;
  tier: number;
  cost: number;
  upkeep: number;
  men: number;
  class: string;
  missile: boolean;
  mounted: boolean;
  /** Other rosters that may also recruit this unit. */
  rosters?: string[];
  /** Uploaded picture (/media/<id>). */
  img?: string;
  /** A general: may be raised at any Barracks level, whatever its tier (GM's choice per unit). */
  general?: boolean;
  /** false = players cannot recruit it; only the GM can put it in a host. */
  recruitable?: boolean;
}

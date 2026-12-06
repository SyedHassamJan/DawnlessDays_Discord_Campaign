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
  upg: { toTier: number; payer: string; cost: number } | null;
  siege: { by: string; turns: number } | null;
  occ: { by: string } | null;
  raid: { by: string } | null;
  expelled?: boolean;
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
  rosters?: string[];
}

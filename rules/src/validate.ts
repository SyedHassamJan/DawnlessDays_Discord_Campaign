import type { Action } from "./actions";

/**
 * Strict shape check for every action that arrives from a client. Anything a player could type in
 * the browser console ends up here first: wrong types, huge arrays, extra keys and `__proto__`
 * tricks are rejected, and only the fields listed below survive (everything else is dropped).
 * The game rules then decide whether the (well-formed) action is allowed.
 */
type Check = (v: unknown, path: string) => unknown;
class Invalid extends Error {}
const bad = (path: string, what: string): never => { throw new Invalid(`${path}: ${what}`); };
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const str = (max: number, re?: RegExp): Check => (v, p) => {
  if (typeof v !== "string") bad(p, "expected text");
  const s = v as string;
  if (s.length > max) bad(p, `longer than ${max} characters`);
  // No control characters (newlines in names, NULs, terminal escapes...).
  if (/[\u0000-\u001f\u007f]/.test(s)) bad(p, "contains control characters");
  if (re && !re.test(s)) bad(p, "has an invalid format");
  return s;
};
const id = str(80, /^\S(.*\S)?$/);
const int = (min: number, max: number): Check => (v, p) => {
  if (typeof v !== "number" || !Number.isInteger(v)) bad(p, "expected a whole number");
  if ((v as number) < min || (v as number) > max) bad(p, `must be between ${min} and ${max}`);
  return v;
};
const bool: Check = (v, p) => (typeof v === "boolean" ? v : bad(p, "expected true/false"));
const oneOf = (...xs: string[]): Check => (v, p) => (typeof v === "string" && xs.includes(v) ? v : bad(p, `must be one of ${xs.join(", ")}`));
const nullable = (c: Check): Check => (v, p) => (v === null ? null : c(v, p));
const arr = (item: Check, max: number, min = 0): Check => (v, p) => {
  if (!Array.isArray(v)) bad(p, "expected a list");
  const a = v as unknown[];
  if (a.length < min || a.length > max) bad(p, `must have ${min}–${max} items`);
  return a.map((x, i) => item(x, `${p}[${i}]`));
};
const record = (val: Check, maxKeys: number): Check => (v, p) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) bad(p, "expected an object");
  const keys = Object.keys(v as object);
  if (keys.length > maxKeys) bad(p, `more than ${maxKeys} entries`);
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (FORBIDDEN_KEYS.has(k)) bad(p, `forbidden key ${k}`);
    id(k, `${p} key`);
    out[k] = val((v as Record<string, unknown>)[k], `${p}.${k}`);
  }
  return out;
};
type Shape = Record<string, Check | [Check, "optional"]>;
const opt = (c: Check): [Check, "optional"] => [c, "optional"];
const obj = (shape: Shape): Check => (v, p) => {
  if (!v || typeof v !== "object" || Array.isArray(v)) bad(p, "expected an object");
  for (const k of Object.keys(v as object)) if (FORBIDDEN_KEYS.has(k)) bad(p, `forbidden key ${k}`);
  const out: Record<string, unknown> = {};
  for (const [k, spec] of Object.entries(shape)) {
    const [check, optional] = Array.isArray(spec) ? [spec[0], true] : [spec, false];
    const x = (v as Record<string, unknown>)[k];
    if (x === undefined) { if (!optional) bad(`${p}.${k}`, "is required"); continue; }
    out[k] = check(x, `${p}.${k}`);
  }
  return out;
};

const unitKeys = (min: number) => arr(id, 20, min);
const job: Check = (v, p) => (v === "upg" ? v : int(0, 99)(v, p));
const name = str(60);
const color = str(7, /^#[0-9a-fA-F]{6}$/);
const BIG = 1_000_000_000;
/** A picture: one uploaded through /api/admin/media, or a built-in unit portrait. Nothing else may be used. */
const media = str(100, /^\/(media\/[a-f0-9]{32}|units\/[a-z0-9_]{1,80}\.webp)$/);
const roster = str(40, /^\S(.*\S)?$/);
const money = int(0, 1_000_000);
const level = (keys: string[]): Check => (v, p) => {
  const r = record(money, keys.length)(v, p) as Record<string, number>;
  for (const k of Object.keys(r)) if (!keys.includes(k)) bad(p, `no level ${k}`);
  return r;
};
/** A non-negative amount with at most two decimals (built-in upkeep is often x.5). */
const amount: Check = (v, p) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1_000_000) bad(p, "must be between 0 and 1000000");
  if (Math.round((v as number) * 100) !== (v as number) * 100) bad(p, "at most two decimals");
  return v;
};
const unit = obj({
  name, faction: roster, tier: int(1, 5), cost: money, upkeep: amount, men: int(1, 10_000),
  class: oneOf("inf_mel", "inf_spr", "inf_pik", "inf_mis", "cav_shk", "cav_mis", "art", "com"),
  missile: bool, mounted: bool, rosters: opt(arr(roster, 20)), img: opt(media), general: opt(bool), recruitable: opt(bool),
});
const building = obj({ n: name, tip: opt(str(200)), levels: arr(arr(money, 3, 2), 5, 1) });
const small = int(-99, 99);

const SHAPES: Record<string, Shape> = {
  setOrder: { army: id, to: id },
  clearOrder: { army: id },
  recruit: { at: id, units: unitKeys(1), name: opt(name) },
  reinforce: { army: id, units: unitKeys(1) },
  cancelMuster: { province: id, muster: int(0, 1_000_000_000) },
  disband: { army: id, index: int(0, 99) },
  transfer: { army: id, index: int(0, 99), into: id },
  merge: { army: id, into: id },
  split: { army: id },
  rename: { army: id, name },
  build: { province: id, key: id },
  upgradeBarracks: { province: id },
  upgradeTrade: { province: id, key: id },
  upgradeSettlement: { province: id },
  cancelJob: { province: id, job },
  sendMoney: { to: id, amount: int(1, 1_000_000_000) },
  endTurn: {},
  zeal: { act: oneOf("declareWar", "raid", "sabotage", "bribe", "entrench", "crusade"), target: opt(id), province: opt(id), army: opt(id) },
  abandonFort: { army: id },

  "gm.resolveOrders": {},
  "gm.approveTurn": {},
  "gm.unready": { faction: id },
  "gm.forceReady": { faction: id },
  "gm.setDeadline": { deadline: nullable(str(40)) },
  "gm.moveArmy": { army: id, to: id },
  "gm.createArmy": { faction: id, at: id, units: opt(unitKeys(0)), men: opt(int(0, 1_000_000)), name: opt(name), holy: opt(bool) },
  "gm.deleteArmy": { army: id },
  "gm.editArmy": {
    army: id,
    patch: obj({ name: opt(name), faction: opt(id), men: opt(int(0, 1_000_000)), units: opt(unitKeys(0)), xp: opt(arr(int(0, 9), 20)), fort: opt(bool), holy: opt(bool) }),
  },
  "gm.setChevrons": { army: id, index: int(0, 99), xp: int(0, 9) },
  "gm.editFaction": {
    faction: id,
    patch: obj({
      name: opt(name), color: opt(color), treasury: opt(int(-BIG, BIG)), capital: opt(nullable(id)), zeal: opt(int(0, 99)), npc: opt(bool),
      roster: opt(nullable(roster)), emblem: opt(nullable(media)),
    }),
  },
  "gm.createFaction": { id: str(40), name: opt(name), color: opt(color), npc: opt(bool), treasury: opt(int(0, BIG)), roster: opt(roster), emblem: opt(media) },
  "gm.deleteFaction": { faction: id },
  "gm.saveUnit": { key: opt(id), unit },
  "gm.removeUnit": { key: id },
  "gm.saveBuilding": { key: opt(id), building },
  "gm.removeBuilding": { key: id },
  "gm.setZeal": {
    rules: opt(obj({
      enabled: opt(bool), perSeason: opt(int(0, 20)), perChurch: opt(int(0, 20)), max: opt(int(0, 99)), infamy: opt(int(0, 99)),
      costs: opt(obj({
        declareWar: opt(int(0, 99)), raid: opt(int(0, 99)), sabotage: opt(int(0, 99)), bribe: opt(int(0, 99)), entrench: opt(int(0, 99)), crusade: opt(int(0, 99)),
      })),
      gold: opt(obj({ entrench: opt(money), bribe: opt(money) })),
    })),
    perRealm: opt(record(small, 80)), zealOf: opt(record(int(0, 99), 80)),
  },
  "gm.resetContent": { kind: oneOf("unit", "building"), key: id },
  "gm.setEconomy": {
    upkeepDiscount: opt(int(0, 100)), applyRevenue: opt(bool),
    settlementCost: opt(level(["1", "2", "3", "4"])), settlementRevenue: opt(level(["0", "1", "2", "3", "4"])),
    barracksCost: opt(level(["2", "3", "4"])), barracksUpkeep: opt(level(["1", "2", "3", "4"])),
  },
  "gm.editProvince": {
    province: id,
    patch: obj({
      name: opt(name), owner: opt(nullable(id)), tier: opt(int(0, 4)), terrain: opt(oneOf("plains", "hills", "mountain")),
      value: opt(int(0, 100_000)), move: opt(int(1, 9)), garrison: opt(int(0, 1_000_000)), coastal: opt(bool),
      bld: opt(arr(id, 40)), bldLevel: opt(record(int(0, 5), 40)),
    }),
  },
  "gm.completeJob": { province: id, job },
  "gm.declineJob": { province: id, job },
  "gm.makeAvailable": { province: id, key: id, faction: id },
  "gm.removeAvailable": { province: id, key: id },
  "gm.diplomacy": { op: oneOf("war", "peace", "ally", "unally", "truce", "endTruce"), a: id, b: id, seasons: opt(int(1, 99)) },
  "gm.claim": { province: id, faction: nullable(id), mode: oneOf("occupy", "annex", "clear") },
  "gm.siege": { province: id, op: oneOf("start", "lift", "adjust"), by: opt(id), delta: opt(int(-20, 20)) },
  "gm.raid": { province: id, by: nullable(id) },
  "gm.battle": { province: id, victor: nullable(id), losses: record(int(0, 1_000_000), 40) },
  "gm.clearContest": { province: id },
  "gm.setClock": { turn: opt(int(1, 100_000)), season: opt(oneOf("Spring", "Summer", "Autumn", "Winter")), year: opt(int(-100_000, 100_000)) },
  "gm.note": { txt: str(500), kind: opt(oneOf("", "turn", "battle")) },
};

/** A clean copy of the action, or an error message. */
export function validateAction(raw: unknown): { ok: true; action: Action } | { ok: false; error: string } {
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) bad("action", "expected an object");
    const type = (raw as { type?: unknown }).type;
    if (typeof type !== "string" || !Object.prototype.hasOwnProperty.call(SHAPES, type)) bad("action.type", "unknown action");
    const clean = obj(SHAPES[type as string])(raw, "action") as Record<string, unknown>;
    return { ok: true, action: { type, ...clean } as Action };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: `Invalid request — ${e.message}` };
    throw e;
  }
}

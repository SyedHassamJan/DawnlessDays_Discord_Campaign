import {
  ALL_ROSTERS, ARMY_CAP, BARRACKS_UPGRADE_COST, BLD, GARRISON, SETTLEMENT_REVENUE, SETTLEMENT_UPGRADE, TRADE, UNITS,
  RATES, isBaseBuilding, isBaseUnit, loadContent,
} from "./data";
import {
  army, atWar, barracksLevel, canServe, fac, forgeRank, holdout, isAllied, pairKey, playerFactions, prov, recruitTurns, syncMen, tradeLevel, unitsCost, zealCap,
} from "./economy";
import { pathTo, reachableFrom } from "./movement";
import { loseCapitalIfNeeded, resolveOrders, resolveSeason } from "./turn";
import type { Actor, Army, BuildingDef, Content, Faction, GameState, LogLine, Province, Unit, ZealAct, ZealRules } from "./types";
import { validateAction } from "./validate";

/* ---------------- action messages ---------------- */
export type PlayerAction =
  | { type: "setOrder"; army: string; to: string }
  | { type: "clearOrder"; army: string }
  | { type: "recruit"; at: string; units: string[]; name?: string }
  | { type: "reinforce"; army: string; units: string[] }
  | { type: "cancelMuster"; province: string; muster: number }
  | { type: "disband"; army: string; index: number }
  | { type: "transfer"; army: string; index: number; into: string }
  | { type: "merge"; army: string; into: string }
  | { type: "split"; army: string }
  | { type: "rename"; army: string; name: string }
  | { type: "build"; province: string; key: string }
  | { type: "upgradeBarracks"; province: string }
  | { type: "upgradeTrade"; province: string; key: string }
  | { type: "upgradeSettlement"; province: string }
  | { type: "cancelJob"; province: string; job: number | "upg" }
  | { type: "zeal"; act: ZealAct; target?: string; province?: string; army?: string }
  | { type: "abandonFort"; army: string }
  | { type: "sendMoney"; to: string; amount: number }
  | { type: "endTurn" };

export type GmAction =
  | { type: "gm.resolveOrders" }
  | { type: "gm.approveTurn" }
  | { type: "gm.unready"; faction: string }
  | { type: "gm.forceReady"; faction: string }
  | { type: "gm.setDeadline"; deadline: string | null }
  | { type: "gm.moveArmy"; army: string; to: string }
  | { type: "gm.createArmy"; faction: string; at: string; units?: string[]; men?: number; name?: string; holy?: boolean }
  | { type: "gm.deleteArmy"; army: string }
  | { type: "gm.editArmy"; army: string; patch: Partial<Pick<Army, "name" | "faction" | "men" | "units" | "xp" | "fort" | "holy">> }
  | { type: "gm.setChevrons"; army: string; index: number; xp: number }
  | { type: "gm.editFaction"; faction: string; patch: Partial<Omit<Faction, "id">> & { roster?: string | null; emblem?: string | null } }
  | { type: "gm.createFaction"; id: string; name?: string; color?: string; npc?: boolean; treasury?: number; roster?: string; emblem?: string }
  | { type: "gm.deleteFaction"; faction: string }
  | { type: "gm.saveUnit"; key?: string; unit: Omit<Unit, "key"> }
  | { type: "gm.removeUnit"; key: string }
  | { type: "gm.saveBuilding"; key?: string; building: BuildingDef }
  | { type: "gm.setZeal"; rules?: Partial<Omit<ZealRules, "costs" | "gold" | "perRealm">> & { costs?: Partial<ZealRules["costs"]>; gold?: Partial<ZealRules["gold"]> };
      perRealm?: Record<string, number>; zealOf?: Record<string, number> }
  | { type: "gm.removeBuilding"; key: string }
  | { type: "gm.resetContent"; kind: "unit" | "building"; key: string }
  | { type: "gm.setEconomy"; upkeepDiscount?: number; settlementCost?: Record<string, number>; settlementRevenue?: Record<string, number>;
      barracksCost?: Record<string, number>; barracksUpkeep?: Record<string, number>; applyRevenue?: boolean }
  | { type: "gm.editProvince"; province: string; patch: Partial<Pick<Province, "name" | "owner" | "tier" | "terrain" | "value" | "move" | "garrison" | "coastal" | "bld" | "bldLevel">> }
  | { type: "gm.completeJob"; province: string; job: number | "upg" }
  | { type: "gm.declineJob"; province: string; job: number | "upg" }
  | { type: "gm.makeAvailable"; province: string; key: string; faction: string }
  | { type: "gm.removeAvailable"; province: string; key: string }
  | { type: "gm.diplomacy"; op: "war" | "peace" | "ally" | "unally" | "truce" | "endTruce"; a: string; b: string; seasons?: number }
  | { type: "gm.claim"; province: string; faction: string | null; mode: "occupy" | "annex" | "clear" }
  | { type: "gm.siege"; province: string; op: "start" | "lift" | "adjust"; by?: string; delta?: number }
  | { type: "gm.raid"; province: string; by: string | null }
  | { type: "gm.battle"; province: string; victor: string | null; losses: Record<string, number> }
  | { type: "gm.clearContest"; province: string }
  | { type: "gm.setClock"; turn?: number; season?: GameState["season"]; year?: number }
  | { type: "gm.note"; txt: string; kind?: LogLine["kind"] };

export type Action = PlayerAction | GmAction;

export class RuleError extends Error {}
const fail = (msg: string): never => { throw new RuleError(msg); };
const n = (v: number) => Math.round(v).toLocaleString("en");

export interface ActionResult {
  ok: boolean;
  error?: string;
  log: LogLine[];
}

/**
 * Apply one action to the state, in place. Throws nothing: rule failures come back as { ok: false, error }
 * and leave the state untouched (the caller passes a clone, or discards on failure).
 */
export function applyAction(s: GameState, actor: Actor, untrusted: unknown): ActionResult {
  const v = validateAction(untrusted);
  if (!v.ok) return { ok: false, error: v.error, log: [] };
  const action = v.action;
  loadContent(s.content);
  const log: LogLine[] = [];
  const L = (txt: string, kind: LogLine["kind"] = "", only?: string) => log.push(only ? { txt, kind, only } : { txt, kind });
  try {
    if (action.type.startsWith("gm.")) {
      if (actor.role !== "gm") fail("Only the GM can do that.");
      gmAction(s, action as GmAction, L);
    } else {
      if (actor.role === "spectator") fail("Log in to give orders.");
      playerAction(s, actor, action as PlayerAction, L);
    }
    return { ok: true, log };
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, error: e.message, log: [] };
    throw e;
  }
}

type Log = (txt: string, kind?: LogLine["kind"], only?: string) => void;

const mustArmy = (s: GameState, id: string) => army(s, id) || fail("That host no longer exists.");
const mustProv = (s: GameState, id: string) => prov(s, id) || fail(`No province ${id}.`);
const mustFac = (s: GameState, id: string) => fac(s, id) || fail(`No realm ${id}.`);
const pay = (f: Faction, cost: number) => {
  if (f.treasury < cost) fail(`${f.name} holds only ${n(f.treasury)} of ${n(cost)} castas.`);
  f.treasury -= cost;
};
const checkUnits = (keys: string[]) => {
  if (!Array.isArray(keys) || !keys.length) fail("Add at least one regiment.");
  for (const k of keys) if (!UNITS[k]) fail(`Unknown unit ${k}.`);
};
/** The regiments may be raised at p: Barracks there, every tier ≤ its level. */
const checkBarracks = (p: Province, keys: string[]) => {
  const level = barracksLevel(p);
  if (!level) fail(`${p.id} has no Barracks — build Barracks I before recruiting.`);
  const closed = keys.find((k) => UNITS[k].recruitable === false);
  if (closed) fail(`${UNITS[closed].name} cannot be recruited by players — only the GM can raise it.`);
  // Generals answer to the realm, not the Barracks: any level may raise them.
  const tooHigh = keys.find((k) => UNITS[k].tier > level && !UNITS[k].general);
  if (tooHigh) fail(`${p.id}'s Barracks is Level ${level}; ${UNITS[tooHigh].name} is Tier ${UNITS[tooHigh].tier}.`);
};
const foreignNote = (keys: string[], fid: string) => {
  const foreign = keys.filter((k) => !canServe(UNITS[k], fid)).length;
  return foreign ? ` — ${foreign} regiment${foreign === 1 ? "" : "s"} from another roster, GM's call` : "";
};
/** Put paid-for regiments in training at p. They arrive when turn `due` opens (see releaseMusters). */
function queueMuster(s: GameState, p: Province, faction: string, units: string[], xp: number, cost: number, to: { army?: string; name?: string }) {
  const m = { id: s.nextMusterId ?? 1, faction, units: units.slice(), xp: units.map(() => xp), due: s.turn + recruitTurns(units), cost, ...to };
  s.nextMusterId = m.id + 1;
  (p.muster ||= []).push(m);
  return m;
}
function dropIfEmpty(s: GameState, a: Army) {
  if (a.units && !a.units.length) s.armies = s.armies.filter((x) => x !== a);
}
function newArmy(s: GameState, fields: Omit<Army, "id" | "order" | "fort" | "men"> & Partial<Army>): Army {
  const a: Army = { id: "a" + s.nextArmyId++, order: null, fort: false, men: 0, ...fields };
  syncMen(a);
  s.armies.push(a);
  return a;
}

/* ---------------- player actions ---------------- */
function playerAction(s: GameState, actor: Actor, act: PlayerAction, L: Log) {
  const gm = actor.role === "gm";
  const me = actor.role === "player" ? actor.faction : null;
  /** The realm this action is for, and whether this actor may act for it now. */
  const actFor = (fid: string) => {
    if (gm) return mustFac(s, fid);
    if (fid !== me) fail("That is not your realm.");
    if (s.phase !== "orders") fail("Orders are closed — the GM is reviewing the season.");
    if (s.ready.includes(fid)) fail("You have ended your turn. Ask the GM to reopen it.");
    return mustFac(s, fid);
  };

  switch (act.type) {
    case "setOrder": {
      const a = mustArmy(s, act.army);
      actFor(a.faction);
      if (act.to === a.at) fail("The host is already there.");
      const path = pathTo(reachableFrom(s, a.at, s.allowance, a.faction), a.at, act.to);
      if (!path) fail(`${act.to} is out of reach this season (${s.allowance} movement).`);
      a.order = { to: act.to, path: path! };
      return;
    }
    case "clearOrder": {
      const a = mustArmy(s, act.army);
      actFor(a.faction);
      a.order = null;
      return;
    }
    case "recruit": {
      const p = mustProv(s, act.at);
      const fid = gm ? p.owner || fail("Unclaimed ground — use GM create host.") : me!;
      const f = actFor(fid);
      checkUnits(act.units);
      if (act.units.length > ARMY_CAP) fail(`A host holds at most ${ARMY_CAP} regiments.`);
      if (!gm) {
        if (p.owner !== fid) fail(`${p.id} is not yours.`);
        if (p.occ) fail(`${p.id} is occupied.`);
        checkBarracks(p, act.units);
      }
      const cost = unitsCost(act.units);
      pay(f, cost);
      const xp = forgeRank(p);
      if (!gm) {
        // Players' regiments train for their tier in seasons (T1 = 1 … T4 = 4); the GM musters at once.
        const m = queueMuster(s, p, fid, act.units, xp, cost, { name: (act.name || "").trim().slice(0, 60) || `Host of ${p.id}` });
        L(`${f.name} began training ${act.units.length} regiment${act.units.length === 1 ? "" : "s"} at ${p.id} (${n(cost)} castas) — ready in ${m.due - s.turn} season${m.due - s.turn === 1 ? "" : "s"}${foreignNote(act.units, fid)}`, "", fid);
        return;
      }
      const a = newArmy(s, { name: (act.name || "").trim().slice(0, 60) || `Host of ${p.id}`, faction: fid, at: p.id, units: act.units.slice(), xp: act.units.map(() => xp), holy: false });
      L(`${f.name} mustered ${a.name} at ${p.id} (${act.units.length} regiments · ${n(cost)} castas)${foreignNote(act.units, fid)}`);
      return;
    }
    case "reinforce": {
      const a = mustArmy(s, act.army);
      const f = actFor(a.faction);
      checkUnits(act.units);
      if (!a.units) fail("Free-form hosts cannot take regiments; ask the GM to convert it.");
      if (a.units!.length + act.units.length > ARMY_CAP) fail(`A host holds at most ${ARMY_CAP} regiments.`);
      const p = mustProv(s, a.at);
      if (!gm) {
        if (p.owner !== a.faction || p.occ) fail(`${a.name} must stand in its own realm's territory to be reinforced.`);
        // A crusade host musters the realm's own faithful anywhere in its lands, free and without Barracks.
        if (a.holy) {
          if (act.units.some((k) => !canServe(UNITS[k], a.faction))) fail("A war host takes only units of your own roster.");
          if (act.units.some((k) => UNITS[k].recruitable === false)) fail("That unit can only be raised by the GM.");
        }
        else checkBarracks(p, act.units);
      }
      const cost = a.holy ? 0 : unitsCost(act.units);
      pay(f, cost);
      const xp = forgeRank(p);
      if (!gm && !a.holy) {
        const m = queueMuster(s, p, a.faction, act.units, xp, cost, { army: a.id });
        L(`${f.name} began training ${act.units.length} regiment${act.units.length === 1 ? "" : "s"} at ${a.at} for ${a.name} (${n(cost)} castas) — ready in ${m.due - s.turn} season${m.due - s.turn === 1 ? "" : "s"}${foreignNote(act.units, a.faction)}`, "", a.faction);
        return;
      }
      a.units!.push(...act.units);
      a.xp = [...(a.xp || []), ...act.units.map(() => xp)];
      syncMen(a);
      L(`${f.name} reinforced ${a.name} at ${a.at} (+${act.units.length} · ${n(cost)} castas)${foreignNote(act.units, a.faction)}`);
      return;
    }
    case "cancelMuster": {
      const p = mustProv(s, act.province);
      const m = p.muster?.find((x) => x.id === act.muster) || fail("Those regiments are no longer in training.");
      const f = actFor(m!.faction);
      p.muster = p.muster!.filter((x) => x !== m);
      f.treasury += m!.cost;
      L(`${f.name} called off training at ${p.id} (${n(m!.cost)} castas refunded)`, "", f.id);
      return;
    }
    case "disband": {
      const a = mustArmy(s, act.army);
      const f = actFor(a.faction);
      const k = a.units?.[act.index] ?? fail("No such regiment.");
      a.units!.splice(act.index, 1);
      a.xp?.splice(act.index, 1);
      syncMen(a);
      // Only a player disbanding their own regiment gets the money back; a GM disband refunds nothing.
      const refund = a.holy || gm ? 0 : UNITS[k]?.cost || 0;
      f.treasury += refund;
      L(`${f.name} disbanded ${UNITS[k]?.name || k} from ${a.name}${refund ? ` (${n(refund)} refunded)` : ""}`);
      dropIfEmpty(s, a);
      return;
    }
    case "sendMoney": {
      if (!me) fail("Only a realm's player can send castas.");
      const from = actFor(me!), to = mustFac(s, act.to);
      if (to.id === from.id) fail("You cannot send castas to yourself.");
      if (!Number.isInteger(act.amount) || act.amount < 1) fail("Send at least 1 casta.");
      pay(from, act.amount);
      to.treasury += act.amount;
      L(`You sent ${n(act.amount)} castas to ${to.name}`, "", from.id);
      L(`${from.name} sent you ${n(act.amount)} castas`, "", to.id);
      return;
    }
    case "transfer":
    case "merge": {
      const a = mustArmy(s, act.army), b = mustArmy(s, act.into);
      actFor(a.faction);
      if (a === b || a.faction !== b.faction || a.at !== b.at) fail("Both hosts must be yours and stand in the same province.");
      if (!a.units || !b.units) fail("Free-form hosts cannot exchange regiments.");
      if (a.holy !== b.holy) fail("War hosts only combine with war hosts.");
      if (a.order || b.order) fail("Clear the hosts' march orders first.");
      const idx = act.type === "transfer" ? [act.index] : a.units!.map((_, i) => i);
      if (act.type === "transfer" && a.units![act.index] === undefined) fail("No such regiment.");
      if (b.units!.length + idx.length > ARMY_CAP) fail(`${b.name} would exceed ${ARMY_CAP} regiments.`);
      for (const i of idx.slice().reverse()) {
        b.units!.push(a.units![i]);
        (b.xp ||= []).push(a.xp?.[i] || 0);
      }
      for (const i of idx.slice().reverse()) { a.units!.splice(i, 1); a.xp?.splice(i, 1); }
      syncMen(a); syncMen(b);
      L(act.type === "merge" ? `${a.name} merged into ${b.name} at ${a.at}` : `A regiment of ${a.name} joined ${b.name} at ${a.at}`);
      dropIfEmpty(s, a);
      return;
    }
    case "split": {
      const a = mustArmy(s, act.army);
      actFor(a.faction);
      if (!a.units || a.units.length < 2) fail("A host needs at least two regiments to split.");
      if (a.order) fail("Clear the host's march order first.");
      const own = a.units!;
      const half = Math.floor(own.length / 2);
      const units = own.splice(own.length - half), xp = (a.xp || []).splice(own.length);
      syncMen(a);
      const d = newArmy(s, { name: `${a.name} (detachment)`, faction: a.faction, at: a.at, units, xp, holy: a.holy });
      L(`${a.name} split off ${d.name} at ${a.at}`);
      return;
    }
    case "rename": {
      const a = mustArmy(s, act.army);
      actFor(a.faction);
      const name = String(act.name || "").trim().slice(0, 60);
      if (!name) fail("Give the host a name.");
      a.name = name;
      return;
    }
    case "build": {
      const p = mustProv(s, act.province);
      const slot = p.available.find((x) => x.key === act.key) || fail("That building has not been made available here.");
      const fid = slot!.for || p.owner || fail("No realm may build this.");
      const f = actFor(fid!);
      if (p.bld.includes(act.key) || p.queue.some((j) => j.key === act.key)) fail("Already built or queued.");
      const cost = BLD[act.key]?.cost ?? fail("Unknown building.");
      pay(f, cost!);
      p.queue.push({ key: act.key, kind: "build", payer: fid!, cost: cost!, turn: s.turn });
      L(`${f.name} starts construction: ${BLD[act.key].n} at ${p.id} (${n(cost!)} castas)`);
      return;
    }
    case "upgradeBarracks": {
      const p = mustProv(s, act.province);
      const f = actFor(p.owner || fail("Unclaimed."));
      const toLevel = barracksLevel(p) + 1;
      if (toLevel < 2) fail("There is no Barracks here.");
      if (toLevel > 4) fail("The Barracks is at its highest level.");
      if (p.queue.some((j) => j.key === "barracks")) fail("An upgrade is already queued.");
      const cost = BARRACKS_UPGRADE_COST[toLevel];
      pay(f, cost);
      p.queue.push({ key: "barracks", kind: "barracksUpgrade", toLevel, payer: f.id, cost, turn: s.turn });
      L(`${f.name} starts upgrading Barracks at ${p.id} to Level ${toLevel} (${n(cost)} castas)`);
      return;
    }
    case "upgradeTrade": {
      const p = mustProv(s, act.province);
      const f = actFor(p.owner || fail("Unclaimed."));
      const level = tradeLevel(p, act.key);
      if (!level) fail("That building is not here.");
      if (level >= TRADE[act.key].l.length) fail(`Already at its highest level (${level}).`);
      if (p.queue.some((j) => j.key === act.key)) fail("An upgrade is already queued.");
      const cost = TRADE[act.key].l[level][0];
      pay(f, cost);
      p.queue.push({ key: act.key, kind: "tradeUpgrade", toLevel: level + 1, payer: f.id, cost, turn: s.turn });
      L(`${f.name} starts upgrading ${TRADE[act.key].n} at ${p.id} to Level ${level + 1} (${n(cost)} castas)`);
      return;
    }
    case "upgradeSettlement": {
      const p = mustProv(s, act.province);
      const f = actFor(p.owner || fail("Unclaimed."));
      if (p.tier >= 4) fail("Already a grand city.");
      if (p.upg) fail("An upgrade is already under way.");
      const u = SETTLEMENT_UPGRADE[p.tier + 1];
      pay(f, u.cost);
      p.upg = { toTier: p.tier + 1, payer: f.id, cost: u.cost };
      L(`${f.name} starts construction: ${p.id} → ${u.n} (${n(u.cost)} castas)`);
      return;
    }
    case "cancelJob": {
      const p = mustProv(s, act.province);
      const job = act.job === "upg" ? p.upg : p.queue[act.job];
      if (!job) fail("No such construction.");
      const f = actFor(job!.payer);
      refundJob(p, act.job);
      f.treasury += job!.cost;
      L(`${f.name} cancels construction at ${p.id} (${n(job!.cost)} refunded)`);
      return;
    }
    case "zeal":
      return zealAction(s, act, actFor, me, gm, L);
    case "abandonFort": {
      const a = mustArmy(s, act.army);
      actFor(a.faction);
      if (!a.fort) fail("That host has no fort.");
      a.fort = false;
      L(`${a.name} abandons its fort at ${a.at}`);
      return;
    }
    case "endTurn": {
      if (gm) fail("The GM ends turns with Force ready.");
      const f = actFor(me!);
      s.ready.push(f.id);
      L(`${f.name} has given its orders.`, "turn");
      maybeResolve(s, L);
      return;
    }
  }
  fail("Unknown action.");
}

function refundJob(p: Province, job: number | "upg") {
  if (job === "upg") p.upg = null;
  else p.queue.splice(job, 1);
}

/** When every realm is ready, orders resolve at once. */
export function maybeResolve(s: GameState, L: Log) {
  if (s.phase !== "orders") return false;
  const waiting = playerFactions(s).filter((f) => !s.ready.includes(f));
  if (waiting.length) return false;
  resolveOrders(s, L);
  return true;
}

/* ---------------- GM actions ---------------- */
function gmAction(s: GameState, act: GmAction, L: Log) {
  switch (act.type) {
    case "gm.resolveOrders":
      if (s.phase !== "orders") fail("Orders are already resolved.");
      resolveOrders(s, L);
      return;
    case "gm.approveTurn":
      if (s.phase !== "review") fail("Resolve the orders first.");
      resolveSeason(s, L);
      return;
    case "gm.unready":
      s.ready = s.ready.filter((f) => f !== act.faction);
      L(`The GM reopens ${mustFac(s, act.faction).name}'s turn.`, "turn");
      return;
    case "gm.forceReady": {
      const f = mustFac(s, act.faction);
      if (!s.ready.includes(f.id)) s.ready.push(f.id);
      L(`The GM ends ${f.name}'s turn.`, "turn");
      maybeResolve(s, L);
      return;
    }
    case "gm.setDeadline":
      if (act.deadline !== null && Number.isNaN(Date.parse(act.deadline))) fail("Invalid deadline.");
      s.deadline = act.deadline;
      return;
    case "gm.moveArmy": {
      const a = mustArmy(s, act.army);
      mustProv(s, act.to);
      L(`${a.name} moved ${a.at} → ${act.to} (GM)`);
      a.at = act.to; a.order = null; a.fort = false;
      return;
    }
    case "gm.createArmy": {
      mustFac(s, act.faction); mustProv(s, act.at);
      if (act.units) checkUnits(act.units);
      const a = newArmy(s, { name: act.name || `Host of ${act.at}`, faction: act.faction, at: act.at, units: act.units || null, xp: act.units ? act.units.map(() => 0) : null, holy: !!act.holy });
      if (!act.units) a.men = Math.max(0, Math.round(act.men || 0));
      L(`${act.faction} raised ${a.name} at ${act.at}${a.holy ? " — a war host" : ""}`, "battle");
      return;
    }
    case "gm.deleteArmy": {
      const a = mustArmy(s, act.army);
      s.armies = s.armies.filter((x) => x !== a);
      L(`${a.name} (${a.faction}) disbanded by the GM`);
      return;
    }
    case "gm.editArmy": {
      const a = mustArmy(s, act.army);
      const p = act.patch;
      if (p.faction) mustFac(s, p.faction);
      if (p.units) checkUnits(p.units);
      Object.assign(a, pick(p, ["name", "faction", "men", "units", "xp", "fort", "holy"]));
      if (a.units && (!a.xp || a.xp.length !== a.units.length)) a.xp = a.units.map((_, i) => a.xp?.[i] || 0);
      syncMen(a);
      return;
    }
    case "gm.setChevrons": {
      const a = mustArmy(s, act.army);
      if (!a.units?.[act.index]) fail("No such regiment.");
      a.xp = a.units!.map((_, i) => a.xp?.[i] || 0);
      a.xp[act.index] = act.xp;
      return;
    }
    case "gm.editFaction": {
      const f = mustFac(s, act.faction);
      const p = act.patch;
      if (p.capital) mustProv(s, p.capital);
      const before = { treasury: f.treasury, zeal: f.zeal, capital: f.capital };
      Object.assign(f, pick(p, ["name", "color", "treasury", "capital", "zeal", "npc"]));
      if (p.capital !== undefined && p.capital !== before.capital)
        L(p.capital ? `${f.name} raises a new seat at ${mustProv(s, p.capital).name}` : `${f.name} no longer has a capital (GM)`);
      if (p.npc !== undefined) s.ready = s.ready.filter((x) => x !== f.id || !p.npc);
      if (p.roster !== undefined) setRoster(s, f.id, p.roster);
      if (p.emblem !== undefined) setEmblem(s, f.id, p.emblem);
      if (p.treasury !== undefined && p.treasury !== before.treasury) L(`GM treasury adjustment: ${f.name} ${n(before.treasury)} → ${n(f.treasury)}`);
      if (p.zeal !== undefined && p.zeal !== before.zeal) L(`GM sets ${f.name}'s Influence to ${f.zeal}✦`);
      return;
    }
    case "gm.createFaction": {
      const id = act.id.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9 '-]{0,38}[A-Za-z0-9]$/.test(id)) fail("Realm names use letters, digits, spaces, ' and -, 2–40 characters.");
      if (s.factions.some((f) => f.id.toLowerCase() === id.toLowerCase() || f.name.toLowerCase() === id.toLowerCase())) fail(`There is already a realm called ${id}.`);
      s.factions.push({ id, name: act.name?.trim() || id, color: act.color || "#888888", treasury: act.treasury ?? 0, capital: null, zeal: 0, npc: !!act.npc });
      if (act.roster) setRoster(s, id, act.roster);
      if (act.emblem) setEmblem(s, id, act.emblem);
      L(`A new realm rises: ${act.name?.trim() || id}`, "turn");
      return;
    }
    case "gm.deleteFaction": {
      const f = mustFac(s, act.faction);
      const lands = s.provinces.filter((p) => p.owner === f.id).length, hosts = s.armies.filter((a) => a.faction === f.id).length;
      if (lands || hosts) fail(`${f.name} still holds ${lands} province(s) and ${hosts} host(s). Give them away first.`);
      const involves = (k: string) => k.split("|").includes(f.id);
      s.factions = s.factions.filter((x) => x !== f);
      s.ready = s.ready.filter((x) => x !== f.id);
      s.wars = s.wars.filter((k) => !involves(k));
      s.allies = s.allies.filter((k) => !involves(k));
      for (const k of Object.keys(s.truces)) if (involves(k)) delete s.truces[k];
      for (const p of s.provinces) {
        p.available = p.available.filter((x) => x.for !== f.id);
        if (p.siege?.by === f.id) p.siege = null;
        if (p.occ?.by === f.id) p.occ = null;
        if (p.raid?.by === f.id) p.raid = null;
      }
      const c = content(s);
      if (c.rosterOf) delete c.rosterOf[f.id];
      if (c.emblems) delete c.emblems[f.id];
      loadContent(s.content);
      L(`${f.name} is no more (removed by the GM)`, "turn");
      return;
    }
    case "gm.saveUnit": {
      const u = act.unit;
      const roster = u.faction.trim();
      if (!roster || roster === ALL_ROSTERS) fail("Choose the roster this unit belongs to.");
      if (act.key && !UNITS[act.key]) fail("No such unit.");
      const key = act.key || freeKey(`${roster}_${u.name}`, (k) => !!UNITS[k]);
      const clean: Unit = {
        key, name: u.name.trim(), faction: roster, tier: u.tier, cost: u.cost, upkeep: u.upkeep, men: u.men, class: u.class,
        missile: u.missile, mounted: u.mounted,
        ...(u.rosters?.length ? { rosters: [...new Set(u.rosters.map((r) => r.trim()).filter((r) => r && r !== roster && r !== ALL_ROSTERS))] } : {}),
        ...(u.img ? { img: u.img } : {}),
        ...(u.general ? { general: true } : {}),
        ...(u.recruitable === false ? { recruitable: false } : {}),
      };
      if (!clean.name) fail("Give the unit a name.");
      if (Object.values(UNITS).some((x) => x.key !== key && x.faction === roster && x.name.toLowerCase() === clean.name.toLowerCase()))
        fail(`The ${roster} roster already has a unit called ${clean.name}.`);
      const c = content(s);
      (c.units ??= {})[key] = clean;
      if (c.removedUnits) c.removedUnits = c.removedUnits.filter((k) => k !== key);
      loadContent(s.content);
      L(act.key ? `The GM revised ${clean.name} (${roster} roster)` : `New regiment in the ${roster} roster: ${clean.name} (Tier ${clean.tier})`);
      return;
    }
    case "gm.removeUnit": {
      const u = UNITS[act.key] || fail("No such unit.");
      const using = s.armies.filter((a) => a.units?.includes(act.key));
      if (using.length) fail(`${u!.name} still serves in ${using.length} host(s): ${using.slice(0, 5).map((a) => a.name).join(", ")}. Disband those regiments first.`);
      const c = content(s);
      if (c.units) delete c.units[act.key];
      if (isBaseUnit(act.key)) c.removedUnits = [...new Set([...(c.removedUnits || []), act.key])];
      loadContent(s.content);
      L(`${u!.name} was struck from the ${u!.faction} roster (GM)`);
      return;
    }
    case "gm.saveBuilding": {
      const b = act.building;
      if (act.key === "barracks") fail("Barracks follows its own rules; change its costs under Economy.");
      if (act.key && !BLD[act.key]) fail("No such building.");
      const name = b.n.trim() || fail("Give the building a name.");
      const twin = Object.entries(BLD).find(([k, x]) => k !== act.key && x.n.toLowerCase() === name!.toLowerCase());
      if (twin) fail(`There is already a building called ${twin[1].n} — edit that one instead.`);
      const key = act.key || freeKey(name!, (k) => !!BLD[k] || k === "barracks");
      const c = content(s);
      (c.buildings ??= {})[key] = { n: name!, tip: (b.tip || "").trim(), levels: b.levels.map((l) => (l[2] ? [l[0], l[1], l[2]] : [l[0], l[1]]) as BuildingDef["levels"][number]) };
      loadContent(s.content);
      L(act.key ? `The GM revised the ${name} building` : `A new building can be raised: ${name}`);
      return;
    }
    case "gm.removeBuilding": {
      const b = BLD[act.key] || fail("No such building.");
      if (isBaseBuilding(act.key)) fail("Built-in buildings cannot be removed; edit them instead.");
      const where = s.provinces.filter((p) => p.bld.includes(act.key) || p.queue.some((j) => j.key === act.key) || p.available.some((x) => x.key === act.key));
      if (where.length) fail(`${b!.n} is built, queued or allowed in ${where.length} province(s): ${where.slice(0, 5).map((p) => p.id).join(", ")}.`);
      delete content(s).buildings?.[act.key];
      loadContent(s.content);
      L(`The ${b!.n} building was withdrawn (GM)`);
      return;
    }
    case "gm.resetContent": {
      const c = content(s);
      if (act.kind === "unit") {
        if (!isBaseUnit(act.key)) fail("Only built-in units can be reset.");
        if (c.units) delete c.units[act.key];
        if (c.removedUnits) c.removedUnits = c.removedUnits.filter((k) => k !== act.key);
      } else {
        if (!isBaseBuilding(act.key)) fail("Only built-in buildings can be reset.");
        if (c.buildings) delete c.buildings[act.key];
      }
      loadContent(s.content);
      L(`The GM restored the original ${act.kind === "unit" ? UNITS[act.key]?.name : BLD[act.key]?.n}`);
      return;
    }
    case "gm.setZeal": {
      const z = (content(s).zeal ??= {});
      if (act.rules) {
        const { costs, gold, ...rest } = act.rules;
        Object.assign(z, rest);
        if (costs) z.costs = { ...(z.costs || {}), ...costs };
        if (gold) z.gold = { ...(z.gold || {}), ...gold };
      }
      if (act.perRealm) {
        for (const fid of Object.keys(act.perRealm)) mustFac(s, fid);
        z.perRealm = { ...(z.perRealm || {}), ...act.perRealm };
        for (const [k, v] of Object.entries(z.perRealm)) if (!v) delete z.perRealm[k];
      }
      loadContent(s.content);
      for (const [fid, v] of Object.entries(act.zealOf || {})) {
        const f = mustFac(s, fid);
        f.zeal = Math.max(0, Math.min(zealCap(s, fid), v));
      }
      if (act.rules) L(`Influence rules revised: +${RATES.zeal.perSeason}✦ a season, +${RATES.zeal.perChurch} per Temple, bank of ${RATES.zeal.max}${RATES.zeal.enabled ? "" : " — Influence actions suspended"}`, "turn");
      return;
    }
    case "gm.setEconomy": {
      const allowed = { settlementCost: ["1", "2", "3", "4"], settlementRevenue: ["0", "1", "2", "3", "4"], barracksCost: ["2", "3", "4"], barracksUpkeep: ["1", "2", "3", "4"] };
      for (const [k, keys] of Object.entries(allowed)) {
        const rec = act[k as keyof typeof allowed];
        if (rec) for (const t of Object.keys(rec)) if (!keys.includes(t)) fail(`${k}: no level ${t}.`);
      }
      const oldRevenue = { ...SETTLEMENT_REVENUE };
      const e = (content(s).economy ??= {});
      if (act.upkeepDiscount !== undefined) {
        e.upkeepDiscount = act.upkeepDiscount / 100;
        L(`Upkeep changes: realms now pay ${100 - act.upkeepDiscount}% of nominal army and Barracks upkeep`, "turn");
      }
      for (const k of Object.keys(allowed) as (keyof typeof allowed)[]) if (act[k]) e[k] = { ...(e[k] || {}), ...act[k] };
      loadContent(s.content);
      if (act.settlementRevenue && act.applyRevenue) {
        // Provinces still at their tier's old standard revenue follow the new table; hand-set values are kept.
        let n = 0;
        for (const p of s.provinces) if (p.playable && p.value === oldRevenue[p.tier] && SETTLEMENT_REVENUE[p.tier] !== p.value) { p.value = SETTLEMENT_REVENUE[p.tier]; n++; }
        L(`Settlement revenue revised: ${n} province(s) now yield the new amounts`, "turn");
      } else if (act.settlementRevenue || act.settlementCost || act.barracksCost || act.barracksUpkeep) L("The GM revised settlement and Barracks costs", "");
      return;
    }
    case "gm.editProvince": {
      const p = mustProv(s, act.province);
      const patch = act.patch;
      if (p.sea && (patch.owner || patch.bld?.length || patch.tier)) fail("Open water cannot be owned or built on.");
      if (patch.owner !== undefined && patch.owner !== p.owner) {
        if (patch.owner) mustFac(s, patch.owner);
        loseCapitalIfNeeded(s, p.owner, patch.owner, p.id, L);
        L(`${p.id} passes to ${patch.owner || "no one"} (GM)`);
      }
      Object.assign(p, pick(patch, ["name", "owner", "tier", "terrain", "value", "move", "garrison", "coastal", "bld", "bldLevel"]));
      if (patch.tier !== undefined) p.value = SETTLEMENT_REVENUE[p.tier] ?? p.value;
      return;
    }
    case "gm.completeJob": {
      const p = mustProv(s, act.province);
      if (act.job === "upg") {
        const u = p.upg || fail("No settlement upgrade queued.");
        p.tier = u!.toTier;
        p.value = SETTLEMENT_REVENUE[p.tier];
        p.garrison = Math.max(p.garrison, GARRISON[p.tier]);
        p.upg = null;
        L(`${p.id} is now a ${SETTLEMENT_UPGRADE[p.tier].n}`);
        return;
      }
      const j = p.queue[act.job] || fail("No such job.");
      if (j!.kind === "build") {
        if (!p.bld.includes(j!.key)) p.bld.push(j!.key);
        if (TRADE[j!.key] || j!.key === "barracks") p.bldLevel[j!.key] = 1;
        p.available = p.available.filter((x) => x.key !== j!.key);
      } else p.bldLevel[j!.key] = j!.toLevel!;
      p.queue.splice(act.job, 1);
      L(`Construction complete: ${(BLD[j!.key] || TRADE[j!.key])?.n || j!.key}${j!.toLevel ? ` Level ${j!.toLevel}` : ""} at ${p.id}`);
      return;
    }
    case "gm.declineJob": {
      const p = mustProv(s, act.province);
      const job = act.job === "upg" ? p.upg : p.queue[act.job];
      if (!job) fail("No such job.");
      refundJob(p, act.job);
      const f = fac(s, job!.payer);
      if (f) f.treasury += job!.cost;
      L(`The GM declines construction at ${p.id} — ${n(job!.cost)} refunded to ${job!.payer}`);
      return;
    }
    case "gm.makeAvailable": {
      const p = mustProv(s, act.province);
      mustFac(s, act.faction);
      if (!BLD[act.key]) fail("Unknown building.");
      p.available = p.available.filter((x) => x.key !== act.key).concat({ key: act.key, for: act.faction });
      L(`${act.faction} may construct ${BLD[act.key].n} at ${p.id}.`, "", act.faction);
      return;
    }
    case "gm.removeAvailable": {
      const p = mustProv(s, act.province);
      p.available = p.available.filter((x) => x.key !== act.key);
      return;
    }
    case "gm.diplomacy": {
      const a = mustFac(s, act.a), b = mustFac(s, act.b);
      if (a === b) fail("Choose two different realms.");
      const k = pairKey(a.id, b.id);
      const drop = (arr: string[]) => arr.filter((x) => x !== k);
      switch (act.op) {
        case "war": s.wars = drop(s.wars).concat(k); s.allies = drop(s.allies); delete s.truces[k]; L(`${a.name} declares war on ${b.name}`, "battle"); break;
        case "peace": s.wars = drop(s.wars); L(`${a.name} and ${b.name} make peace`, "battle"); break;
        case "ally": s.allies = drop(s.allies).concat(k); s.wars = drop(s.wars); L(`${a.name} and ${b.name} are now allies`); break;
        case "unally": s.allies = drop(s.allies); L(`The alliance of ${a.name} and ${b.name} is dissolved`); break;
        case "truce": s.wars = drop(s.wars); s.truces[k] = act.seasons || 2; L(`${a.name} and ${b.name} agree a truce (${s.truces[k]} seasons)`); break;
        case "endTruce": delete s.truces[k]; L(`The truce between ${a.name} and ${b.name} ends`); break;
      }
      return;
    }
    case "gm.claim": {
      const p = mustProv(s, act.province);
      if (p.sea && act.mode !== "clear") fail("Open water cannot be claimed.");
      if (act.mode === "clear" || !act.faction) { p.occ = null; L(`Occupation of ${p.id} lifted`); return; }
      mustFac(s, act.faction);
      if (act.mode === "occupy") {
        if (p.owner === act.faction) fail("A realm cannot occupy its own land.");
        p.occ = { by: act.faction };
        L(`${act.faction} occupied ${p.id}${p.owner ? ` (held by ${p.owner})` : ""}`);
      } else {
        loseCapitalIfNeeded(s, p.owner, act.faction, p.id, L);
        L(`${act.faction} annexed ${p.id}${p.owner ? ` from ${p.owner}` : ""}`);
        p.owner = act.faction; p.occ = null;
      }
      return;
    }
    case "gm.siege": {
      const p = mustProv(s, act.province);
      if (act.op === "start") {
        if (p.tier < 2) fail("Only fortified cities (tier 2+) can be besieged.");
        mustFac(s, act.by || "");
        p.siege = { by: act.by!, turns: holdout(p) };
        L(`${act.by} lays siege to ${p.id} — it can hold ${p.siege.turns} seasons`, "battle");
      } else if (act.op === "lift") {
        if (!p.siege) fail("No siege here.");
        L(`The siege of ${p.id} is lifted`, "battle");
        p.siege = null;
      } else {
        const siege = p.siege || fail("No siege here.");
        siege.turns = Math.max(1, siege.turns + (act.delta || 0));
      }
      return;
    }
    case "gm.raid": {
      const p = mustProv(s, act.province);
      if (act.by) mustFac(s, act.by);
      p.raid = act.by ? { by: act.by } : null;
      if (act.by) L(`${act.by} raids ${p.id}`, "battle");
      return;
    }
    case "gm.battle": {
      const p = mustProv(s, act.province);
      const lostUnits: Record<string, string[]> = {};
      for (const [fid, men] of Object.entries(act.losses || {})) {
        const hosts = s.armies.filter((a) => a.at === p.id && a.faction === fid);
        const tot = hosts.reduce((t, a) => t + a.men, 0) || 1;
        for (const a of hosts) (lostUnits[fid] ||= []).push(...applyLoss(a, Math.round((men * a.men) / tot)));
      }
      const sides = [...new Set(s.armies.filter((a) => a.at === p.id).map((a) => a.faction))];
      if (act.victor) {
        for (const fid of sides) {
          if (fid === act.victor) continue;
          for (const a of s.armies.filter((x) => x.at === p.id && x.faction === fid && x.men > 0)) {
            const back = p.adj.find((id) => prov(s, id)?.owner === fid);
            if (back) { a.at = back; a.fort = false; }
          }
        }
        L(`${act.victor} won the battle at ${p.id} — ${Object.entries(act.losses).map(([f, m]) => `${f} lost ${n(m)}`).join(", ")}`, "battle");
      } else L(`Battle at ${p.id} ended without decision`, "battle");
      for (const [fid, ks] of Object.entries(lostUnits)) for (const k of ks) L(`${fid} struck ${UNITS[k]?.name || k} from the rolls`, "battle");
      s.armies = s.armies.filter((a) => a.men > 0);
      s.contested = s.contested.filter((c) => c.at !== p.id);
      return;
    }
    case "gm.clearContest":
      s.contested = s.contested.filter((c) => c.at !== act.province);
      return;
    case "gm.setClock":
      if (act.turn !== undefined) s.turn = Math.max(1, Math.floor(act.turn));
      if (act.season) s.season = act.season;
      if (act.year !== undefined) s.year = Math.floor(act.year);
      L(`The GM sets the clock to turn ${s.turn}, ${s.season} ${s.year}`, "turn");
      return;
    case "gm.note":
      L(String(act.txt).slice(0, 500), act.kind || "");
      return;
  }
  fail("Unknown GM action.");
}

/** Remove regiments cheapest-first until `men` losses are covered. */
export function applyLoss(a: Army, men: number): string[] {
  if (!a.units) { a.men = Math.max(0, a.men - men); return []; }
  const lost: string[] = [];
  let rem = men;
  while (rem > 0 && a.units.length) {
    let bi = 0;
    a.units.forEach((k, i) => { if ((UNITS[k]?.cost || 0) < (UNITS[a.units![bi]]?.cost || 0)) bi = i; });
    const um = UNITS[a.units[bi]]?.men || 1;
    if (rem < um / 2) break;
    lost.push(a.units.splice(bi, 1)[0]);
    a.xp?.splice(bi, 1);
    rem -= um;
  }
  syncMen(a);
  return lost;
}

const content = (s: GameState): Content => (s.content ??= {});

/* ---------------- Influence (players) ---------------- */
const ZEAL_NAMES: Record<ZealAct, string> = {
  declareWar: "declare war", raid: "raid", sabotage: "sabotage a siege", bribe: "bribe the gates", entrench: "entrench", crusade: "call a war host",
};
function zealAction(s: GameState, act: Extract<PlayerAction, { type: "zeal" }>, actFor: (fid: string) => Faction, me: string | null, gm: boolean, L: Log) {
  const Z = RATES.zeal;
  /** Realm-wide actions are the player's own; the GM has Diplomacy and the province tools for those. */
  const own = () => actFor(me || fail("The GM does this with Diplomacy and the province tools."));
  if (!Z.enabled && !gm) fail("The GM has suspended Influence actions.");
  const cost = Z.costs[act.act];
  const spend = (f: Faction, what: string, gold = 0) => {
    if ((f.zeal || 0) < cost) fail(`${f.name} has ${f.zeal || 0}✦ — ${ZEAL_NAMES[act.act]} needs ${cost}✦.`);
    if (gold) pay(f, gold);
    f.zeal -= cost;
    L(`${f.name} spends ${cost}✦${gold ? ` and ${n(gold)} castas` : ""} — ${what}`, "battle");
  };
  const myHost = () => {
    const a = mustArmy(s, act.army || fail("Choose a host."));
    return { a, f: actFor(a.faction) };
  };
  switch (act.act) {
    case "declareWar": {
      const target = mustFac(s, act.target || fail("Choose a realm."));
      const f = own();
      if (target.id === f.id) fail("A realm cannot war on itself.");
      if (atWar(s, f.id, target.id)) fail(`You are already at war with ${target.name}.`);
      const k = pairKey(f.id, target.id);
      const truce = s.truces[k] !== undefined, ally = isAllied(s, f.id, target.id);
      spend(f, `${f.name} declares war on ${target.name}`);
      if (truce || ally) {
        f.zeal = Math.max(0, f.zeal - Z.infamy);
        delete s.truces[k];
        s.allies = s.allies.filter((x) => x !== k);
        L(`INFAMY — ${f.name} ${ally ? "betrays its ally" : "breaks the truce with"} ${target.name} (−${Z.infamy}✦)`, "battle");
      }
      s.wars.push(k);
      return;
    }
    case "raid": {
      const { a, f } = myHost();
      const p = mustProv(s, act.province || fail("Choose a province."));
      if (!p.playable || !p.owner || p.owner === f.id) fail("Raid a province held by another realm.");
      if (!atWar(s, f.id, p.owner)) fail(`You are not at war with ${p.owner}.`);
      if (a.at !== p.id && !mustProv(s, a.at).adj.includes(p.id)) fail(`${a.name} must stand in or next to ${p.id}.`);
      if (p.raid) fail(`${p.id} is already being raided.`);
      spend(f, `${a.name} raids ${p.id} and carries off its revenue this season`);
      p.raid = { by: f.id };
      return;
    }
    case "sabotage": {
      const p = mustProv(s, act.province || fail("Choose a province."));
      const f = actFor(p.owner || fail("Unclaimed."));
      const siege = p.siege || fail(`${p.id} is not under siege.`);
      if (siege!.sab === s.turn) fail("That siege was already sabotaged this season.");
      spend(f, `saboteurs set back the siege of ${p.id} by a season`);
      siege!.turns++;
      siege!.sab = s.turn;
      return;
    }
    case "bribe": {
      const p = mustProv(s, act.province || fail("Choose a province."));
      const f = own();
      if (p.siege?.by !== f.id) fail(`You are not besieging ${p.id}.`);
      spend(f, `the gates of ${p.id} are opened by bribery — it is occupied and passes to ${f.name} at season's end`, Z.gold.bribe);
      p.siege = null;
      p.occ = { by: f.id };
      return;
    }
    case "entrench": {
      const { a, f } = myHost();
      if (a.fort) fail(`${a.name} is already entrenched.`);
      spend(f, `${a.name} raises a fort at ${a.at} — battles there are fought on the fort map`, Z.gold.entrench);
      a.fort = true;
      return;
    }
    case "crusade": {
      const f = own();
      if (!s.wars.some((w) => w.split("|").includes(f.id))) fail("A war host needs a war: declare one first.");
      if (s.armies.some((x) => x.faction === f.id && x.holy)) fail(`${f.name} already has a war host in the field.`);
      const free = (p?: Province) => !!p && p.owner === f.id && !p.occ && !p.siege;
      const at = (free(prov(s, f.capital || "")) ? f.capital : null) || s.provinces.find((p) => free(p) && p.playable && !p.sea)?.id || s.provinces.find((p) => p.owner === f.id && !p.occ)?.id;
      if (!at) fail(`${f.name} holds no land to gather the faithful.`);
      spend(f, `a war host is called`);
      newArmy(s, { name: `War host of ${f.name}`, faction: f.id, at: at!, units: [], xp: [], holy: true });
      L(`CRUSADE — the faithful of ${f.name} gather at ${at}: no upkeep, free regiments from its own roster, disbanded when its wars end`, "battle");
      return;
    }
  }
}

function setRoster(s: GameState, fid: string, roster: string | null) {
  const c = content(s);
  c.rosterOf ??= {};
  if (roster && roster.trim()) c.rosterOf[fid] = roster.trim();
  else delete c.rosterOf[fid];
  loadContent(s.content);
}
function setEmblem(s: GameState, fid: string, url: string | null) {
  const c = content(s);
  c.emblems ??= {};
  if (url) c.emblems[fid] = url;
  else delete c.emblems[fid];
  loadContent(s.content);
}
/** A lowercase key from a name that `taken` does not already use. */
function freeKey(name: string, taken: (k: string) => boolean) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 70) || "item";
  let k = base;
  for (let i = 2; taken(k); i++) k = `${base}_${i}`;
  return k;
}

function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

export { zealCap };

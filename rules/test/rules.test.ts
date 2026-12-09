import { describe, expect, it } from "vitest";
import initial from "../../data/initial-state.json";
import {
  applyAction, applyPatch, army, diffState, fac, playerFactions, prov, reachableFrom, viewPatch, viewState, UNITS,
  type Actor, type GameState,
} from "../src";

const fresh = () => structuredClone(initial) as unknown as GameState;
const gm: Actor = { role: "gm" };
const as = (faction: string): Actor => ({ role: "player", faction });

describe("import", () => {
  it("is turn 11 with the Orocarni and no dangling references", () => {
    const s = fresh();
    expect(s.turn).toBe(11);
    expect(s.provinces.filter((p) => p.id.startsWith("Orocarni_"))).toHaveLength(5);
    const ids = new Set(s.provinces.map((p) => p.id));
    for (const p of s.provinces) for (const a of p.adj) expect(ids.has(a), `${p.id} -> ${a}`).toBe(true);
    for (const a of s.armies) expect(ids.has(a.at)).toBe(true);
    for (const a of s.armies) for (const k of a.units || []) expect(UNITS[k], k).toBeTruthy();
  });
});

describe("movement and orders", () => {
  it("accepts an in-reach order and hides it from other realms", () => {
    const s = fresh();
    const a = s.armies[0];
    const reach = reachableFrom(s, a.at, s.allowance, a.faction);
    const to = Object.keys(reach.dist).find((id) => id !== a.at)!;
    const r = applyAction(s, as(a.faction), { type: "setOrder", army: a.id, to });
    expect(r.ok).toBe(true);
    expect(army(s, a.id)!.order!.to).toBe(to);
    const other = s.factions.find((f) => f.id !== a.faction)!.id;
    expect(viewState(s, as(other)).armies.find((x) => x.id === a.id)!.order).toBeNull();
    expect(viewState(s, as(a.faction)).armies.find((x) => x.id === a.id)!.order).not.toBeNull();
  });

  it("rejects out-of-reach orders and other realms' hosts", () => {
    const s = fresh();
    const a = s.armies[0];
    const reach = reachableFrom(s, a.at, s.allowance, a.faction);
    const far = s.provinces.find((p) => p.playable && reach.dist[p.id] === undefined)!;
    expect(applyAction(s, as(a.faction), { type: "setOrder", army: a.id, to: far.id }).ok).toBe(false);
    const other = s.factions.find((f) => f.id !== a.faction)!.id;
    expect(applyAction(s, as(other), { type: "setOrder", army: a.id, to: far.id }).error).toMatch(/not your realm/);
  });

  it("resolves all moves at once when the last realm ends its turn", () => {
    const s = fresh();
    const a = s.armies[0];
    const reach = reachableFrom(s, a.at, s.allowance, a.faction);
    const to = Object.keys(reach.dist).find((id) => id !== a.at)!;
    applyAction(s, as(a.faction), { type: "setOrder", army: a.id, to });
    const players = playerFactions(s);
    for (const f of players.slice(0, -1)) expect(applyAction(s, as(f), { type: "endTurn" }).ok).toBe(true);
    expect(s.phase).toBe("orders");
    expect(army(s, a.id)!.at).not.toBe(to);
    // a realm that ended its turn is locked out
    expect(applyAction(s, as(players[0]), { type: "endTurn" }).ok).toBe(false);
    applyAction(s, as(players.at(-1)!), { type: "endTurn" });
    expect(s.phase).toBe("review");
    expect(army(s, a.id)!.at).toBe(to);
    // players cannot act during review
    expect(applyAction(s, as(a.faction), { type: "clearOrder", army: a.id }).ok).toBe(false);
  });
});

describe("season", () => {
  it("pays income, charges upkeep, advances the clock", () => {
    const s = fresh();
    expect(applyAction(s, gm, { type: "gm.approveTurn" }).ok).toBe(false);
    applyAction(s, gm, { type: "gm.resolveOrders" });
    const before = structuredClone(s);
    const r = applyAction(s, gm, { type: "gm.approveTurn" });
    expect(r.ok).toBe(true);
    expect(s.turn).toBe(12);
    expect(s.season).toBe("Winter");
    expect(s.phase).toBe("orders");
    expect(s.ready).toEqual([]);
    expect(s.provinces.filter((p) => p.occ)).toHaveLength(0);
    const changed = s.factions.filter((f) => f.treasury !== fac(before, f.id)!.treasury);
    expect(changed.length).toBeGreaterThan(10);
  });
});

describe("recruitment and building", () => {
  it("musters at an owned Barracks and charges the treasury", () => {
    const s = fresh();
    const p = s.provinces.find((q) => q.owner && q.bld.includes("barracks") && !q.occ && fac(s, q.owner)!.treasury > 3000)!;
    const f = fac(s, p.owner)!;
    const unit = s.armies.find((a) => a.faction === f.id)?.units?.find((k) => UNITS[k].tier === 1)
      || Object.values(UNITS).find((u) => u.tier === 1 && u.cost <= f.treasury)!.key;
    const t0 = f.treasury;
    const r = applyAction(s, as(f.id), { type: "recruit", at: p.id, units: [unit] });
    expect(r.ok, r.error).toBe(true);
    expect(fac(s, f.id)!.treasury).toBe(t0 - UNITS[unit].cost);
    expect(s.armies.at(-1)!.at).toBe(p.id);
  });

  it("refuses recruitment without a Barracks or money", () => {
    const s = fresh();
    const p = s.provinces.find((q) => q.owner && !q.bld.includes("barracks"))!;
    const unit = Object.values(UNITS).find((u) => u.tier === 1)!.key;
    expect(applyAction(s, as(p.owner!), { type: "recruit", at: p.id, units: [unit] }).error).toMatch(/Barracks/);
  });

  it("queues and refunds a barracks upgrade", () => {
    const s = fresh();
    const p = s.provinces.find((q) => q.owner && q.bld.includes("barracks") && (q.bldLevel.barracks || 1) < 4 && !q.queue.length && fac(s, q.owner)!.treasury > 6000)!;
    const f = fac(s, p.owner)!;
    const t0 = f.treasury;
    expect(applyAction(s, as(f.id), { type: "upgradeBarracks", province: p.id }).ok).toBe(true);
    expect(fac(s, f.id)!.treasury).toBeLessThan(t0);
    expect(applyAction(s, as(f.id), { type: "cancelJob", province: p.id, job: 0 }).ok).toBe(true);
    expect(fac(s, f.id)!.treasury).toBe(t0);
    expect(prov(s, p.id)!.queue).toHaveLength(0);
  });
});

describe("patches", () => {
  it("round-trips through diff/apply and filters orders", () => {
    const s = fresh();
    const a = s.armies[0];
    const next = structuredClone(s);
    const to = Object.keys(reachableFrom(next, a.at, 3, a.faction).dist).find((id) => id !== a.at)!;
    applyAction(next, as(a.faction), { type: "setOrder", army: a.id, to });
    const patch = diffState(s, next)!;
    expect(patch.armies).toHaveLength(1);
    expect(JSON.stringify(applyPatch(s, patch))).toBe(JSON.stringify(next));
    const other = s.factions.find((f) => f.id !== a.faction)!.id;
    expect(viewPatch(patch, as(other)).armies![0].order).toBeNull();
  });

  it("spectators cannot act and GM actions need the GM", () => {
    const s = fresh();
    expect(applyAction(s, { role: "spectator" }, { type: "endTurn" }).ok).toBe(false);
    expect(applyAction(s, as("Gondor"), { type: "gm.resolveOrders" }).error).toMatch(/GM/);
  });
});

describe("map data", () => {
  it("every playable province except the sea islands has a neighbour, links are symmetric, no stray-pixel hubs", () => {
    const s = fresh();
    const P = new Map(s.provinces.map((p) => [p.id, p]));
    const lonely = s.provinces.filter((p) => p.playable && !p.adj.length).map((p) => p.id);
    expect(lonely.sort()).toEqual(["Province_270", "Province_90"]); // Durin's Light, Tol Falas
    expect(Math.max(...s.provinces.map((p) => p.adj.length))).toBeLessThanOrEqual(10);
    expect(P.get("Province_433")!.adj).not.toContain("Province_351"); // Minas Tirith no longer "borders" Mirkwood
    for (const p of s.provinces) for (const a of p.adj) expect(P.get(a)!.adj, `${a} -> ${p.id}`).toContain(p.id);
  });
});

describe("capitals", () => {
  it("a captured capital is lost (+2✦) until the GM names a new one", () => {
    const s = fresh();
    const lost = s.factions.find((f) => f.capital && prov(s, f.capital)?.owner === f.id && !f.npc)!;
    const taker = s.factions.find((f) => f.id !== lost.id)!;
    const seat = lost.capital!;
    lost.zeal = 0;
    expect(applyAction(s, gm, { type: "gm.claim", province: seat, faction: taker.id, mode: "occupy" }).ok).toBe(true);
    expect(fac(s, lost.id)!.capital).toBe(seat); // occupied, not yet taken
    const r = applyAction(s, gm, { type: "gm.claim", province: seat, faction: taker.id, mode: "annex" });
    expect(r.ok).toBe(true);
    expect(fac(s, lost.id)!.capital).toBeNull();
    expect(fac(s, lost.id)!.zeal).toBe(2);
    expect(r.ok && r.log.some((l) => /capital falls/.test(l.txt))).toBe(true);
    // the GM names a new seat in a province the realm still holds
    const other = s.provinces.find((p) => p.owner === lost.id)!;
    const r2 = applyAction(s, gm, { type: "gm.editFaction", faction: lost.id, patch: { capital: other.id } });
    expect(r2.ok).toBe(true);
    expect(fac(s, lost.id)!.capital).toBe(other.id);
    expect(r2.ok && r2.log.some((l) => /new seat/.test(l.txt))).toBe(true);
    // a player cannot move their own capital
    expect(applyAction(s, as(lost.id), { type: "gm.editFaction", faction: lost.id, patch: { capital: seat } }).ok).toBe(false);
  });
});

describe("refunds, chevrons, sending money", () => {
  const withUnits = (s: GameState) => s.armies.find((a) => a.units && a.units.length > 1 && !a.holy)!;

  it("refunds a player's own disband but not the GM's", () => {
    const s = fresh(), a = withUnits(s), f = fac(s, a.faction)!, cost = UNITS[a.units![0]].cost;
    const t0 = f.treasury;
    expect(applyAction(s, gm, { type: "disband", army: a.id, index: 0 }).ok).toBe(true);
    expect(f.treasury).toBe(t0);
    const s2 = fresh(), b = withUnits(s2), g = fac(s2, b.faction)!, t1 = g.treasury;
    expect(applyAction(s2, as(b.faction), { type: "disband", army: b.id, index: 0 }).ok).toBe(true);
    expect(g.treasury).toBe(t1 + cost);
  });

  it("lets only the GM set chevrons", () => {
    const s = fresh(), a = withUnits(s);
    expect(applyAction(s, as(a.faction), { type: "gm.setChevrons", army: a.id, index: 0, xp: 3 }).ok).toBe(false);
    expect(applyAction(s, gm, { type: "gm.setChevrons", army: a.id, index: 1, xp: 3 }).ok).toBe(true);
    expect(army(s, a.id)!.xp![1]).toBe(3);
    expect(army(s, a.id)!.xp).toHaveLength(a.units!.length);
  });

  it("moves castas between realms and refuses overdrafts", () => {
    const s = fresh();
    const [x, y] = playerFactions(s).slice(0, 2);
    const fx = fac(s, x)!, fy = fac(s, y)!, tx = fx.treasury, ty = fy.treasury;
    expect(applyAction(s, as(x), { type: "sendMoney", to: y, amount: 10 }).ok).toBe(true);
    expect(fx.treasury).toBe(tx - 10);
    expect(fy.treasury).toBe(ty + 10);
    expect(applyAction(s, as(x), { type: "sendMoney", to: y, amount: tx + 1 }).ok).toBe(false);
    expect(applyAction(s, as(x), { type: "sendMoney", to: x, amount: 1 }).ok).toBe(false);
    expect(applyAction(s, as(x), { type: "sendMoney", to: y, amount: -5 }).ok).toBe(false);
    expect(applyAction(s, gm, { type: "sendMoney", to: y, amount: 1 }).ok).toBe(false);
  });
});

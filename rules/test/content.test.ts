import { describe, expect, it } from "vitest";
import initial from "../../data/initial-state.json";
import {
  ALL_ROSTERS, BLD, CODEX, EMBLEMS, RATES, TRADE, UNITS, applyAction, canServe, fac, incomeOf, loadContent, playerFactions, resolveSeason, rosterNames, upkeepOf,
  type Actor, type GameState,
} from "../src";

const fresh = () => structuredClone(initial) as unknown as GameState;
const gm: Actor = { role: "gm" };
const gondor: Actor = { role: "player", faction: "Gondor" };
const img = "/media/0123456789abcdef0123456789abcdef";
const ok = (s: GameState, a: unknown, who: Actor = gm) => {
  const r = applyAction(s, who, a);
  expect(r.error, JSON.stringify(a)).toBeUndefined();
  return r;
};

describe("GM workshop", () => {
  it("creates a human realm with its own roster, emblem and units", () => {
    const s = fresh();
    ok(s, { type: "gm.createFaction", id: "Orocarni", name: "Orocarni", color: "#336699", npc: false, treasury: 4000, emblem: img });
    expect(fac(s, "Orocarni")).toMatchObject({ treasury: 4000, npc: false });
    expect(EMBLEMS.Orocarni).toBe(img);
    ok(s, { type: "gm.saveUnit", unit: { name: "Red Mountain Guard", faction: "Orocarni", tier: 2, cost: 900, upkeep: 450, men: 120, class: "inf_spr", missile: false, mounted: false, img } });
    const u = CODEX.units.find((x) => x.faction === "Orocarni")!;
    expect(u).toMatchObject({ key: "orocarni_red_mountain_guard", img });
    expect(canServe(u, "Orocarni")).toBe(true);
    // A province with Barracks II, handed to the new realm, can muster it.
    const p = s.provinces.find((x) => x.owner === "Gondor" && (x.bldLevel.barracks || 1) >= 2 && x.bld.includes("barracks"))
      || s.provinces.find((x) => x.bld.includes("barracks"))!;
    ok(s, { type: "gm.editProvince", province: p.id, patch: { owner: "Orocarni", bldLevel: { ...p.bldLevel, barracks: 2 } } });
    ok(s, { type: "recruit", at: p.id, units: [u.key] }, { role: "player", faction: "Orocarni" });
    expect(fac(s, "Orocarni")!.treasury).toBe(3100);
    expect(playerFactions(s)).toContain("Orocarni");
  });

  it("AI realms never hold up the turn; a realm can share another roster", () => {
    const s = fresh();
    ok(s, { type: "gm.createFaction", id: "Rebels of Harad", npc: true, roster: "Umbar" });
    expect(CODEX.rosterOf["Rebels of Harad"]).toBe("Umbar");
    expect(canServe(CODEX.units.find((u) => u.faction === "Umbar")!, "Rebels of Harad")).toBe(true);
    const p = s.provinces.find((x) => x.owner === "Umbar")!;
    ok(s, { type: "gm.editProvince", province: p.id, patch: { owner: "Rebels of Harad" } });
    expect(playerFactions(s)).not.toContain("Rebels of Harad");
  });

  it("a realm set to every roster recruits any unit, including ones added later", () => {
    const s = fresh();
    ok(s, { type: "gm.createFaction", id: "Event Host", npc: true, roster: ALL_ROSTERS });
    for (const u of CODEX.units) expect(canServe(u, "Event Host"), u.key).toBe(true);
    ok(s, { type: "gm.saveUnit", unit: { name: "Eregion Spears", faction: "Eregion", tier: 1, cost: 500, upkeep: 125, men: 135, class: "inf_mel", missile: false, mounted: false } });
    expect(canServe(CODEX.units.find((u) => u.name === "Eregion Spears")!, "Event Host")).toBe(true);
    expect(rosterNames(s.factions.map((f) => f.id))).not.toContain(ALL_ROSTERS);
    expect(canServe(CODEX.units.find((u) => u.faction === "Mordor")!, "Gondor")).toBe(false);
    // "*" is not a roster a unit can belong to
    expect(applyAction(s, gm, { type: "gm.saveUnit", unit: { name: "X", faction: "*", tier: 1, cost: 1, upkeep: 0, men: 1, class: "inf_mel", missile: false, mounted: false } }).error).toMatch(/roster/);
    // back to its own roster
    ok(s, { type: "gm.editFaction", faction: "Event Host", patch: { roster: null } });
    expect(canServe(CODEX.units.find((u) => u.faction === "Mordor")!, "Event Host")).toBe(false);
  });

  it("refuses bad realm names, duplicates and deleting realms that still hold things", () => {
    const s = fresh();
    expect(applyAction(s, gm, { type: "gm.createFaction", id: "gondor" }).error).toMatch(/already/);
    expect(applyAction(s, gm, { type: "gm.createFaction", id: "<script>" }).error).toMatch(/letters/);
    expect(applyAction(s, gm, { type: "gm.createFaction", id: "X", emblem: "https://evil.example/a.png" }).ok).toBe(false);
    expect(applyAction(s, gm, { type: "gm.deleteFaction", faction: "Gondor" }).error).toMatch(/still holds/);
    ok(s, { type: "gm.createFaction", id: "Short Lived" });
    ok(s, { type: "gm.deleteFaction", faction: "Short Lived" });
    expect(fac(s, "Short Lived")).toBeUndefined();
  });

  it("edits, resets and removes units, and only the GM may", () => {
    const s = fresh();
    const u = CODEX.units.find((x) => x.faction === "Gondor")!;
    const edit = { type: "gm.saveUnit", key: u.key, unit: { ...u, key: undefined, cost: 1, name: "Cheap" } };
    expect(applyAction(s, gondor, edit).error).toMatch(/GM/);
    delete (edit.unit as Record<string, unknown>).key;
    ok(s, edit);
    expect(UNITS[u.key]).toMatchObject({ cost: 1, name: "Cheap" });
    ok(s, { type: "gm.resetContent", kind: "unit", key: u.key });
    expect(UNITS[u.key].cost).toBe(u.cost);
    const used = s.armies.find((a) => a.units?.length)!.units![0];
    expect(applyAction(s, gm, { type: "gm.removeUnit", key: used }).error).toMatch(/still serves/);
    const unused = CODEX.units.find((x) => !s.armies.some((a) => a.units?.includes(x.key)))!;
    ok(s, { type: "gm.removeUnit", key: unused.key });
    expect(UNITS[unused.key]).toBeUndefined();
    expect(s.content!.removedUnits).toContain(unused.key);
  });

  it("adds a building with revenue per season that the owner earns", () => {
    const s = fresh();
    ok(s, { type: "gm.saveBuilding", building: { n: "Tide Mill", tip: "coastal", levels: [[600, 80], [1000, 150]] } });
    expect(BLD.tide_mill).toMatchObject({ n: "Tide Mill", cost: 600 });
    expect(TRADE.tide_mill.l).toEqual([[600, 80], [1000, 150]]);
    const p = s.provinces.find((x) => x.owner === "Gondor" && x.playable && !x.occ && !x.raid)!;
    const before = incomeOf(s, "Gondor").total;
    ok(s, { type: "gm.makeAvailable", province: p.id, key: "tide_mill", faction: "Gondor" });
    ok(s, { type: "build", province: p.id, key: "tide_mill" }, gondor);
    ok(s, { type: "gm.completeJob", province: p.id, job: p.queue.findIndex((j) => j.key === "tide_mill") });
    expect(incomeOf(s, "Gondor").total).toBe(before + 80);
    ok(s, { type: "upgradeTrade", province: p.id, key: "tide_mill" }, gondor);
    expect(applyAction(s, gm, { type: "gm.removeBuilding", key: "tide_mill" }).error).toMatch(/built, queued or allowed/);
    expect(applyAction(s, gm, { type: "gm.saveBuilding", building: { n: "salt works", levels: [[1, 1]] } }).error).toMatch(/already a building/);
    expect(applyAction(s, gm, { type: "gm.saveBuilding", key: "barracks", building: { n: "B", levels: [[1, 1]] } }).ok).toBe(false);
  });

  it("the upkeep slider changes what every realm pays", () => {
    const s = fresh();
    const at80 = upkeepOf(s, "Gondor").total;
    ok(s, { type: "gm.setEconomy", upkeepDiscount: 0 });
    expect(RATES.upkeepDiscount).toBe(0);
    const full = upkeepOf(s, "Gondor").total;
    expect(full).toBeGreaterThan(at80 * 4.5);
    const t0 = fac(s, "Gondor")!.treasury, gain = incomeOf(s, "Gondor").total;
    s.phase = "review";
    resolveSeason(s, () => {});
    expect(fac(s, "Gondor")!.treasury).toBe(Math.max(0, t0 + gain - full));
    expect(applyAction(s, gm, { type: "gm.setEconomy", upkeepDiscount: 101 }).ok).toBe(false);
    expect(applyAction(s, gm, { type: "gm.setEconomy", barracksCost: { "9": 5 } }).ok).toBe(false);
  });

  it("content travels with the state: another state loads its own tables", () => {
    const a = fresh();
    ok(a, { type: "gm.setEconomy", upkeepDiscount: 50 });
    const b = fresh();
    loadContent(b.content);
    expect(RATES.upkeepDiscount).toBe(0.8);
    loadContent(a.content);
    expect(RATES.upkeepDiscount).toBe(0.5);
  });
});

describe("Influence", () => {
  const mordor: Actor = { role: "player", faction: "Mordor" };
  const setup = () => {
    const s = fresh();
    s.wars = s.wars.filter((k) => !k.split("|").includes("Gondor"));
    s.allies = s.allies.filter((k) => !k.split("|").includes("Gondor"));
    for (const k of Object.keys(s.truces)) if (k.split("|").includes("Gondor")) delete s.truces[k];
    fac(s, "Gondor")!.zeal = 10;
    fac(s, "Gondor")!.treasury = 50_000;
    return s;
  };

  it("declaring war costs Influence; breaking a truce adds infamy", () => {
    const s = setup();
    ok(s, { type: "zeal", act: "declareWar", target: "Mordor" }, gondor);
    expect(s.wars).toContain("Gondor|Mordor");
    expect(fac(s, "Gondor")!.zeal).toBe(9);
    expect(applyAction(s, gondor, { type: "zeal", act: "declareWar", target: "Mordor" }).error).toMatch(/already at war/);
    s.truces["Dale|Gondor"] = 2;
    ok(s, { type: "zeal", act: "declareWar", target: "Dale" }, gondor);
    expect(fac(s, "Gondor")!.zeal).toBe(9 - 1 - 3);
    expect(s.truces["Dale|Gondor"]).toBeUndefined();
  });

  it("raids need a war and a host in or next to the province", () => {
    const s = setup();
    const host = s.armies.find((a) => a.faction === "Gondor")!;
    const here = s.provinces.find((p) => p.id === host.at)!;
    const target = s.provinces.find((p) => here.adj.includes(p.id) && p.owner && p.owner !== "Gondor" && p.playable)
      || s.provinces.find((p) => p.owner && p.owner !== "Gondor" && p.playable)!;
    if (!here.adj.includes(target.id)) ok(s, { type: "gm.moveArmy", army: host.id, to: target.adj[0] });
    ok(s, { type: "gm.editProvince", province: target.id, patch: {} });
    const raid = { type: "zeal", act: "raid", army: host.id, province: target.id };
    expect(applyAction(s, gondor, raid).error).toMatch(/not at war/);
    ok(s, { type: "gm.diplomacy", op: "war", a: "Gondor", b: target.owner! });
    const far = s.provinces.find((p) => p.owner === target.owner && p.id !== target.id && !p.adj.includes(s.armies.find((a) => a.id === host.id)!.at) && p.id !== s.armies.find((a) => a.id === host.id)!.at)!;
    expect(applyAction(s, gondor, { ...raid, province: far.id }).error).toMatch(/must stand/);
    ok(s, raid, gondor);
    expect(s.provinces.find((p) => p.id === target.id)!.raid).toEqual({ by: "Gondor" });
    expect(fac(s, "Gondor")!.zeal).toBe(8);
  });

  it("entrench, sabotage, bribe and crusade", () => {
    const s = setup();
    const host = s.armies.find((a) => a.faction === "Gondor")!;
    ok(s, { type: "zeal", act: "entrench", army: host.id }, gondor);
    expect(s.armies.find((a) => a.id === host.id)!.fort).toBe(true);
    expect(fac(s, "Gondor")!).toMatchObject({ zeal: 7, treasury: 48_500 });
    ok(s, { type: "abandonFort", army: host.id }, gondor);

    const mine = s.provinces.find((p) => p.owner === "Gondor" && p.tier >= 2)!;
    ok(s, { type: "gm.siege", province: mine.id, op: "start", by: "Mordor" });
    const turns = s.provinces.find((p) => p.id === mine.id)!.siege!.turns;
    ok(s, { type: "zeal", act: "sabotage", province: mine.id }, gondor);
    expect(s.provinces.find((p) => p.id === mine.id)!.siege!.turns).toBe(turns + 1);
    expect(applyAction(s, gondor, { type: "zeal", act: "sabotage", province: mine.id }).error).toMatch(/already sabotaged/);

    fac(s, "Mordor")!.zeal = 5; fac(s, "Mordor")!.treasury = 2000;
    ok(s, { type: "zeal", act: "bribe", province: mine.id }, mordor);
    expect(s.provinces.find((p) => p.id === mine.id)!).toMatchObject({ siege: null, occ: { by: "Mordor" } });

    expect(applyAction(s, gondor, { type: "zeal", act: "crusade" }).error).toMatch(/needs a war|has 5/);
    fac(s, "Gondor")!.zeal = 10;
    ok(s, { type: "gm.diplomacy", op: "war", a: "Gondor", b: "Mordor" });
    ok(s, { type: "zeal", act: "crusade" }, gondor);
    const holy = s.armies.find((a) => a.faction === "Gondor" && a.holy)!;
    const unit = CODEX.units.find((u) => u.faction === "Gondor" && u.tier === 5) || CODEX.units.find((u) => u.faction === "Gondor")!;
    const t0 = fac(s, "Gondor")!.treasury;
    ok(s, { type: "reinforce", army: holy.id, units: [unit.key, unit.key] }, gondor);
    expect(fac(s, "Gondor")!.treasury).toBe(t0);
    const foreign = CODEX.units.find((u) => u.faction === "Mordor")!;
    expect(applyAction(s, gondor, { type: "reinforce", army: holy.id, units: [foreign.key] }).error).toMatch(/own roster/);
  });

  it("the GM sets costs, gain per season and per-realm bonuses; seasons apply them automatically", () => {
    const s = setup();
    ok(s, { type: "gm.setZeal", rules: { perSeason: 2, costs: { declareWar: 4 } }, perRealm: { Mordor: 3 }, zealOf: { Gondor: 3, Mordor: 0 } });
    expect(applyAction(s, gondor, { type: "zeal", act: "declareWar", target: "Mordor" }).error).toMatch(/needs 4/);
    s.phase = "review";
    resolveSeason(s, () => {});
    expect(fac(s, "Mordor")!.zeal).toBeGreaterThanOrEqual(5);
    expect(fac(s, "Gondor")!.zeal).toBeGreaterThanOrEqual(5);
    ok(s, { type: "gm.setZeal", rules: { enabled: false } });
    expect(applyAction(s, gondor, { type: "zeal", act: "entrench", army: s.armies.find((a) => a.faction === "Gondor")!.id }).error).toMatch(/suspended/);
  });

  it("buildings can carry upkeep, paid every season", () => {
    const s = fresh();
    ok(s, { type: "gm.saveBuilding", building: { n: "Watchtower Line", levels: [[500, 0, 100], [800, 0, 150]] } });
    const p = s.provinces.find((x) => x.owner === "Gondor" && x.playable && !x.occ)!;
    const before = upkeepOf(s, "Gondor").total;
    ok(s, { type: "gm.editProvince", province: p.id, patch: { bld: [...p.bld, "watchtower_line"] } });
    expect(upkeepOf(s, "Gondor").total).toBe(before + 20); // 100 at the default 80 % discount
  });
});

describe("generals and GM-only units", () => {
  it("a general can be raised at Barracks I; a GM-only unit cannot be recruited by players", () => {
    const s = fresh();
    const p = s.provinces.find((x) => x.owner === "Gondor" && x.bld.includes("barracks") && !x.occ)!;
    ok(s, { type: "gm.editProvince", province: p.id, patch: { bldLevel: { ...p.bldLevel, barracks: 1 } } });
    fac(s, "Gondor")!.treasury = 100_000;
    const high = CODEX.units.find((u) => u.faction === "Gondor" && u.tier >= 3)!;
    expect(applyAction(s, gondor, { type: "recruit", at: p.id, units: [high.key] }).error).toMatch(/Barracks is Level 1/);
    const { key, ...rest } = high;
    ok(s, { type: "gm.saveUnit", key, unit: { ...rest, general: true } });
    ok(s, { type: "recruit", at: p.id, units: [high.key] }, gondor);
    ok(s, { type: "gm.saveUnit", key, unit: { ...rest, general: true, recruitable: false } });
    expect(applyAction(s, gondor, { type: "recruit", at: p.id, units: [high.key] }).error).toMatch(/only the GM/);
    ok(s, { type: "recruit", at: p.id, units: [high.key] }); // the GM still can
    expect(UNITS[key]).toMatchObject({ general: true, recruitable: false });
  });
});

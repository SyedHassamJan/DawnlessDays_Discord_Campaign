import { describe, expect, it } from "vitest";
import initial from "../../data/initial-state.json";
import {
  BLD, CODEX, EMBLEMS, RATES, TRADE, UNITS, applyAction, canServe, fac, incomeOf, loadContent, playerFactions, resolveSeason, upkeepOf,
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

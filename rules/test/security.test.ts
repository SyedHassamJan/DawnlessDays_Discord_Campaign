import { describe, expect, it } from "vitest";
import initial from "../../data/initial-state.json";
import { applyAction, fac, validateAction, type Actor, type GameState } from "../src";

const fresh = () => structuredClone(initial) as unknown as GameState;
const gondor: Actor = { role: "player", faction: "Gondor" };
const gm: Actor = { role: "gm" };

/** What a player could send by hand from the browser console. */
describe("hostile payloads", () => {
  const rejected = (action: unknown, actor: Actor = gondor) => {
    const s = fresh();
    const before = JSON.stringify(s);
    const r = applyAction(s, actor, action);
    expect(r.ok, JSON.stringify(action)).toBe(false);
    expect(JSON.stringify(s)).toBe(before); // nothing changed
    return r.error!;
  };

  it("rejects garbage instead of crashing", () => {
    for (const x of [null, undefined, 42, "endTurn", [], [{ type: "endTurn" }], { type: 7 }, { type: "nope" }, { type: "toString" }, { type: "__proto__" }])
      expect(rejected(x)).toMatch(/Invalid request/);
  });

  it("rejects wrong types and out-of-range numbers", () => {
    rejected({ type: "disband", army: "a1", index: "0" });
    rejected({ type: "disband", army: "a1", index: -1 });
    rejected({ type: "disband", army: "a1", index: 1.5 });
    rejected({ type: "disband", army: "a1", index: Infinity });
    rejected({ type: "setOrder", army: { $ne: null }, to: "x" });
    rejected({ type: "recruit", at: "Province_12", units: "gondor_x" });
    rejected({ type: "recruit", at: "Province_12", units: Array(21).fill("gondor_x") });
    rejected({ type: "gm.editFaction", faction: "Gondor", patch: { treasury: 1e12 } }, gm);
    rejected({ type: "gm.editFaction", faction: "Gondor", patch: { treasury: "999999" } }, gm);
  });

  it("rejects SQL- and script-looking text only by shape, never by executing it", () => {
    // These are just strings: they are never put into SQL or HTML. Over-long or multi-line ones are refused.
    rejected({ type: "rename", army: "a1", name: "x".repeat(61) });
    rejected({ type: "rename", army: "a1", name: "line1\nline2" });
    const s = fresh();
    const mine = s.armies.find((a) => a.faction === "Gondor")!;
    const r = applyAction(s, gondor, { type: "rename", army: mine.id, name: "'; DROP TABLE users; -- <script>" });
    expect(r.ok).toBe(true);
    expect(s.armies.find((a) => a.id === mine.id)!.name).toBe("'; DROP TABLE users; -- <script>");
  });

  it("blocks prototype pollution and drops unknown fields", () => {
    rejected({ type: "gm.battle", province: "Province_12", victor: null, losses: JSON.parse('{"__proto__": 5}') }, gm);
    rejected(JSON.parse('{"type":"endTurn","__proto__":{"role":"gm"}}'));
    const v = validateAction({ type: "gm.editFaction", faction: "Gondor", patch: { treasury: 5, id: "Mordor", evil: 1 } });
    expect(v.ok && v.action).toEqual({ type: "gm.editFaction", faction: "Gondor", patch: { treasury: 5 } });
    expect(({} as Record<string, unknown>).role).toBeUndefined();
  });

  it("accepts only site pictures: uploads and built-in unit portraits", () => {
    const unit = (img: string) => ({ type: "gm.saveUnit", unit: { name: "X", faction: "Gondor", tier: 1, cost: 1, upkeep: 0, men: 1, class: "inf_mel", missile: false, mounted: false, img } });
    expect(validateAction(unit("/units/gondor_gondor_archers.webp")).ok).toBe(true);
    expect(validateAction(unit("/media/0123456789abcdef0123456789abcdef")).ok).toBe(true);
    for (const bad of ["https://evil.example/x.webp", "/units/../worker.js", "/units/x.svg", "//evil.example/units/x.webp", "javascript:alert(1)", "/units/X Y.webp"])
      expect(validateAction(unit(bad)).ok, bad).toBe(false);
  });

  it("cannot smuggle a GM action or edit money as a player", () => {
    expect(rejected({ type: "gm.editFaction", faction: "Gondor", patch: { treasury: 999999 } })).toMatch(/GM/);
    rejected({ type: "endTurn", actor: { role: "gm" } }, { role: "spectator" });
    const s = fresh();
    const t0 = fac(s, "Gondor")!.treasury;
    applyAction(s, gondor, { type: "endTurn", treasury: 1e9 });
    expect(fac(s, "Gondor")!.treasury).toBe(t0);
  });

  it("cannot overspend, recruit anywhere, or touch another realm", () => {
    const s = fresh();
    const mordorProv = s.provinces.find((p) => p.owner === "Mordor" && p.bld.includes("barracks"))!;
    expect(applyAction(s, gondor, { type: "recruit", at: mordorProv.id, units: ["gondor_gondor_sword_militia"] }).ok).toBe(false);
    const mordorHost = s.armies.find((a) => a.faction === "Mordor")!;
    expect(applyAction(s, gondor, { type: "disband", army: mordorHost.id, index: 0 }).ok).toBe(false);
    fac(s, "Gondor")!.treasury = 0;
    const own = s.provinces.find((p) => p.owner === "Gondor" && p.bld.includes("barracks"))!;
    const unit = s.armies.find((a) => a.faction === "Gondor")!.units![0];
    expect(applyAction(s, gondor, { type: "recruit", at: own.id, units: [unit] }).error).toMatch(/holds only/);
  });
});

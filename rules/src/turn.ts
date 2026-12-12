import { atWar, fac, incomeOf, prov, syncMen, upkeepOf, zealCap, zealGain } from "./economy";
import { ARMY_CAP } from "./data";
import { loadContent } from "./data";
import { SEASONS, type Contest, type GameState, type LogLine } from "./types";

type Log = (txt: string, kind?: LogLine["kind"], only?: string) => void;

export const dateLabel = (s: GameState) => `${s.season} ${s.year}`;

/** Influence a realm gains when its capital falls (campaign rules: "+2✦, and the GM selects its new capital"). */
export const CAPITAL_LOSS_ZEAL = 2;

/** Whenever a province changes hands: if it was the previous owner's capital, the capital is lost (no seat on the map) until the GM names a new one. */
export function loseCapitalIfNeeded(s: GameState, prevOwner: string | null, newOwner: string | null, pid: string, log: Log) {
  if (!prevOwner || prevOwner === newOwner) return;
  const f = fac(s, prevOwner);
  if (f && f.capital === pid) {
    f.capital = null;
    const before = f.zeal || 0;
    f.zeal = Math.min(Math.max(zealCap(s, f.id), before), before + CAPITAL_LOSS_ZEAL);
    const name = prov(s, pid)?.name || pid;
    log(`${f.name}'s capital falls — ${name} is lost${f.zeal > before ? ` (+${f.zeal - before}✦)` : ""}. The GM will name a new seat.`, "battle");
  }
}

/**
 * Orders phase → review phase. Every host with an order marches at the same moment.
 * Afterwards the GM sees `contested`: provinces where hostile hosts meet, hosts that
 * swapped places with an enemy (they would have met on the road), and invasions of undefended ground.
 */
export function resolveOrders(s: GameState, log: Log) {
  loadContent(s.content);
  const moving = s.armies.filter((a) => a.order);
  const contested: Contest[] = [];
  const seen = new Set<string>();
  for (const a of moving)
    for (const b of moving) {
      if (a === b || !atWar(s, a.faction, b.faction)) continue;
      if (a.order!.to === b.at && b.order!.to === a.at) {
        const key = [a.at, b.at].sort().join("~");
        if (seen.has(key)) continue;
        seen.add(key);
        contested.push({ at: a.order!.to, factions: [a.faction, b.faction].sort(), kind: "crossed" });
        log(`${a.name} and ${b.name} cross paths between ${a.at} and ${b.at} — the GM rules on the clash.`, "battle");
      }
    }
  for (const a of moving) {
    const from = a.at;
    a.at = a.order!.to;
    a.order = null;
    if (a.fort) a.fort = false;
    log(`${a.name} (${a.faction}) marched ${from} → ${a.at}`);
  }
  const byProv = new Map<string, string[]>();
  for (const a of s.armies) byProv.set(a.at, [...new Set([...(byProv.get(a.at) || []), a.faction])]);
  for (const [at, facs] of byProv) {
    const hostile = facs.filter((x) => facs.some((y) => atWar(s, x, y)));
    if (hostile.length >= 2) {
      contested.push({ at, factions: hostile.sort(), kind: "meet" });
      log(`Hostile hosts meet at ${at}: ${hostile.join(" vs ")}`, "battle");
      continue;
    }
    const p = prov(s, at);
    const invaders = facs.filter((f) => p?.owner && atWar(s, f, p.owner));
    if (p && invaders.length && !facs.includes(p.owner!))
      contested.push({ at, factions: [...invaders, p.owner!].sort(), kind: "invasion" });
  }
  s.contested = contested;
  s.phase = "review";
  s.deadline = null;
  log(`All orders are in for ${dateLabel(s)} — hosts have marched. Awaiting the GM.`, "turn");
}

/** Regiments whose training is done join their host (or form a new one). Their realm is told; a lost province refunds them. */
function releaseMusters(s: GameState, ev: (txt: string, kind?: LogLine["kind"]) => void) {
  for (const p of s.provinces) {
    if (!p.muster?.length) continue;
    const ready = p.muster.filter((m) => m.due <= s.turn);
    if (!ready.length) continue;
    p.muster = p.muster.filter((m) => m.due > s.turn);
    for (const m of ready) {
      const f = fac(s, m.faction);
      if (!f) continue;
      if (p.owner !== m.faction) {
        f.treasury += m.cost;
        ev(`${f.name}'s regiments at ${p.id} were never mustered — the Barracks is lost. ${m.cost.toLocaleString("en")} castas refunded.`);
        continue;
      }
      let a = m.army ? s.armies.find((x) => x.id === m.army && x.faction === m.faction && x.at === p.id && x.units) : undefined;
      if (a && a.units!.length + m.units.length > ARMY_CAP) a = undefined;
      if (a) {
        a.units!.push(...m.units);
        a.xp = [...(a.xp || []), ...m.xp];
      } else {
        a = { id: "a" + s.nextArmyId++, name: m.name || `Host of ${p.id}`, faction: m.faction, at: p.id, units: m.units.slice(), xp: m.xp.slice(), men: 0, fort: false, holy: false, order: null };
        s.armies.push(a);
      }
      syncMen(a);
      ev(`${f.name}: ${m.units.length} regiment${m.units.length === 1 ? "" : "s"} finished training at ${p.id} and joined ${a.name}`);
    }
    if (!p.muster.length) delete p.muster;
  }
}

/** Review phase → next season: occupations annex, sieges tick, income and upkeep, zeal, truces, clock. */
export function resolveSeason(s: GameState, log: Log) {
  loadContent(s.content);
  const events: [string, LogLine["kind"]][] = [];
  const ev = (txt: string, kind: LogLine["kind"] = "") => events.push([txt, kind]);

  for (const p of s.provinces) {
    if (!p.occ) continue;
    ev(`${p.occ.by} annexed ${p.id}${p.owner ? ` from ${p.owner}` : ""}`);
    loseCapitalIfNeeded(s, p.owner, p.occ.by, p.id, log);
    p.owner = p.occ.by;
    p.occ = null;
  }
  for (const p of s.provinces) {
    if (!p.siege) continue;
    p.siege.turns--;
    if (p.siege.turns <= 0) {
      ev(`${p.id} starved out — it falls to ${p.siege.by}`, "battle");
      loseCapitalIfNeeded(s, p.owner, p.siege.by, p.id, log);
      p.owner = p.siege.by;
      p.occ = null;
      p.siege = null;
    }
  }
  const gain: Record<string, number> = {};
  for (const f of s.factions) gain[f.id] = incomeOf(s, f.id).total;
  for (const p of s.provinces) {
    if (!p.raid) continue;
    if (fac(s, p.raid.by) && !p.occ) ev(`${p.raid.by} carried off ${p.id}'s revenue`);
    p.raid = null;
  }
  for (const f of s.factions) {
    const upkeep = upkeepOf(s, f.id).total;
    f.treasury += (gain[f.id] || 0) - upkeep;
    if (f.treasury < 0) {
      log(`${f.name} cannot meet upkeep — ${(-f.treasury).toLocaleString("en")} castas short. The GM decides what starves.`, "battle");
      f.treasury = 0;
    }
    f.zeal = Math.max(0, Math.min(zealCap(s, f.id), (f.zeal || 0) + zealGain(s, f.id)));
    if (gain[f.id] || upkeep) log(`${f.name}: +${(gain[f.id] || 0).toLocaleString("en")} income, −${upkeep.toLocaleString("en")} upkeep`, "", f.id);
  }
  for (const k of Object.keys(s.truces)) {
    s.truces[k]--;
    if (s.truces[k] <= 0) {
      delete s.truces[k];
      ev(`The truce between ${k.replace("|", " and ")} has expired`);
    }
  }
  // War hosts disband once their realm is at war with no one.
  s.armies = s.armies.filter((a) => {
    if (!a.holy || s.wars.some((w) => w.split("|").includes(a.faction))) return true;
    ev(`${a.name} disbands — ${a.faction} is at war with no one`);
    return false;
  });

  s.turn++;
  s.season = SEASONS[(SEASONS.indexOf(s.season) + 1) % 4];
  if (s.season === "Spring") s.year++;
  s.phase = "orders";
  s.ready = [];
  s.contested = [];
  releaseMusters(s, ev);
  log(`${dateLabel(s)} opens — all realms may give orders.`, "turn");
  for (const [txt, kind] of events) log(txt, kind);
}

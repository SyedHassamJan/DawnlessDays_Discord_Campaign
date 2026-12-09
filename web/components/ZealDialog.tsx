"use client";
import { useState } from "react";
import { RATES, atWar, fac, isAllied, pairKey, zealCap, zealGain, type Action, type GameState, type ZealAct } from "@tdd/rules";
import { fmt, Modal } from "./ui";

function Row({ on, cost, title, gold = 0, children, desc }: { on: boolean; cost: number; title: string; gold?: number; children: React.ReactNode; desc: string }) {
  return (
    <div className={`zeal-row ${on ? "" : "off"}`}>
      <div className="zeal-cost">{cost}✦{gold ? <small>+{fmt(gold)}</small> : null}</div>
      <div className="grow"><b>{title}</b><div className="hint">{desc}</div><div className="row wrap">{children}</div></div>
    </div>
  );
}

/** A player's Influence: what it buys, and the targets each action may take right now. The server re-checks everything. */
export default function ZealDialog({ state: s, me, act, onClose }: { state: GameState; me: string; act: (a: Action, ok?: string) => Promise<boolean>; onClose: () => void }) {
  const Z = RATES.zeal;
  const f = fac(s, me)!;
  const locked = s.phase !== "orders" || s.ready.includes(me);
  const myHosts = s.armies.filter((a) => a.faction === me);
  const atWarWith = s.factions.filter((x) => x.id !== me && atWar(s, me, x.id));
  const [pick, setPick] = useState<Record<string, string>>({});
  const set = (k: string, v: string) => setPick((p) => ({ ...p, [k]: v }));
  const go = async (a: Action, msg: string, sure?: string) => {
    if (sure && !confirm(sure)) return;
    if (await act(a, msg)) onClose();
  };
  const can = (k: ZealAct, gold = 0) => !locked && Z.enabled && f.zeal >= Z.costs[k] && f.treasury >= gold;

  // Raid targets: enemy provinces in or next to one of my hosts.
  const raidable = myHosts.flatMap((a) => {
    const here = s.provinces.find((p) => p.id === a.at)!;
    return [here.id, ...here.adj].map((id) => s.provinces.find((p) => p.id === id)!)
      .filter((p) => p.playable && p.owner && p.owner !== me && atWar(s, me, p.owner) && !p.raid)
      .map((p) => ({ value: `${a.id}|${p.id}`, label: `${a.name} → ${p.name} (${p.owner})` }));
  });
  const besiegedMine = s.provinces.filter((p) => p.owner === me && p.siege && p.siege.sab !== s.turn);
  const myLeaguers = s.provinces.filter((p) => p.siege?.by === me);
  const unfortified = myHosts.filter((a) => !a.fort);
  const fortified = myHosts.filter((a) => a.fort);
  const others = s.factions.filter((x) => x.id !== me && !atWar(s, me, x.id)).sort((a, b) => a.name.localeCompare(b.name));
  const target = others.find((x) => x.id === pick.war);
  const breaking = target && (s.truces[pairKey(me, target.id)] !== undefined || isAllied(s, me, target.id));

  return (
    <Modal title={`${f.name}'s Influence`} onClose={onClose} wide>
      <p>
        You hold <b className="big-inline">{f.zeal}✦</b> of {zealCap(s, me)} · next season <b className="pos">+{zealGain(s, me)}</b>
        <span className="dim"> ({Z.perSeason} a season{Z.perChurch ? `, +${Z.perChurch} per Temple` : ""}{Z.perRealm[me] ? `, ${Z.perRealm[me] > 0 ? "+" : ""}${Z.perRealm[me]} granted by the GM` : ""})</span>
      </p>
      {!Z.enabled && <p className="alert">The GM has suspended Influence actions.</p>}
      {locked && Z.enabled && <p className="alert">{s.phase !== "orders" ? "Influence can be spent while orders are open." : "You have ended your turn."}</p>}

      <Row on={can("declareWar", 0)} cost={Z.costs.declareWar} title="Declare war" desc={`Starts a war at once. Breaking a truce or betraying an ally costs ${Z.infamy}✦ more (infamy).`}>
        <select value={pick.war || ""} onChange={(e) => set("war", e.target.value)}>
          <option value="">Choose a realm…</option>
          {others.map((x) => <option key={x.id} value={x.id}>{x.name}{isAllied(s, me, x.id) ? " (ally)" : s.truces[pairKey(me, x.id)] !== undefined ? " (truce)" : ""}</option>)}
        </select>
        <button className="btn sm danger" disabled={!can("declareWar") || !target}
          onClick={() => go({ type: "zeal", act: "declareWar", target: target!.id }, `War declared on ${target!.name}`,
            `Declare war on ${target!.name}?${breaking ? ` This ${isAllied(s, me, target!.id) ? "betrays your ally" : "breaks a truce"}: −${Z.infamy}✦ infamy.` : ""}`)}>
          Declare war
        </button>
      </Row>

      <Row on={can("raid", 0)} cost={Z.costs.raid} title="Raid" desc="One of your hosts in or next to an enemy province carries off its revenue this season.">
        <select value={pick.raid || ""} onChange={(e) => set("raid", e.target.value)}>
          <option value="">{raidable.length ? "Host → province…" : "No enemy province in reach"}</option>
          {raidable.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <button className="btn sm" disabled={!can("raid") || !pick.raid}
          onClick={() => { const [army, province] = pick.raid.split("|"); go({ type: "zeal", act: "raid", army, province }, "Raid ordered"); }}>Raid</button>
      </Row>

      <Row on={can("sabotage", 0)} cost={Z.costs.sabotage} title="Sabotage a siege" desc="Your agents set back an enemy siege of your city by one season (once per season).">
        <select value={pick.sab || ""} onChange={(e) => set("sab", e.target.value)}>
          <option value="">{besiegedMine.length ? "Besieged city…" : "None of your cities is besieged"}</option>
          {besiegedMine.map((p) => <option key={p.id} value={p.id}>{p.name} — by {p.siege!.by}, {p.siege!.turns} season(s) left</option>)}
        </select>
        <button className="btn sm" disabled={!can("sabotage") || !pick.sab} onClick={() => go({ type: "zeal", act: "sabotage", province: pick.sab }, "Siege sabotaged")}>Sabotage</button>
      </Row>

      <Row on={can("bribe", Z.gold.bribe)} cost={Z.costs.bribe} gold={Z.gold.bribe} title="Bribe the gates" desc="A city you are besieging opens its gates: it is occupied now and becomes yours at the end of the season.">
        <select value={pick.bribe || ""} onChange={(e) => set("bribe", e.target.value)}>
          <option value="">{myLeaguers.length ? "City you besiege…" : "You are besieging no city"}</option>
          {myLeaguers.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.owner})</option>)}
        </select>
        <button className="btn sm" disabled={!can("bribe", Z.gold.bribe) || !pick.bribe} onClick={() => go({ type: "zeal", act: "bribe", province: pick.bribe }, "The gates are open")}>Bribe</button>
      </Row>

      <Row on={can("entrench", Z.gold.entrench)} cost={Z.costs.entrench} gold={Z.gold.entrench} title="Entrench" desc="A host raises a fort where it stands: battles there are fought on the fort map until it marches.">
        <select value={pick.fort || ""} onChange={(e) => set("fort", e.target.value)}>
          <option value="">{unfortified.length ? "Host…" : "No host to entrench"}</option>
          {unfortified.map((a) => <option key={a.id} value={a.id}>{a.name} at {a.at}</option>)}
        </select>
        <button className="btn sm" disabled={!can("entrench", Z.gold.entrench) || !pick.fort} onClick={() => go({ type: "zeal", act: "entrench", army: pick.fort }, "Fort raised")}>Entrench</button>
        {fortified.map((a) => (
          <button key={a.id} className="btn xs ghost" disabled={locked} onClick={() => go({ type: "abandonFort", army: a.id }, "Fort abandoned")}>abandon fort: {a.name}</button>
        ))}
      </Row>

      <Row on={can("crusade", 0)} cost={Z.costs.crusade} title="Call to war" desc="While at war: a war host gathers at your capital. It pays no upkeep and musters regiments of your own roster for free; it disbands when your wars end.">
        <button className="btn sm danger" disabled={!can("crusade") || !atWarWith.length || myHosts.some((a) => a.holy)}
          onClick={() => go({ type: "zeal", act: "crusade" }, "War host called", "Call a war host? Then open the new host and use Reinforce to raise its regiments.")}>
          Call to war
        </button>
        <span className="dim small">{!atWarWith.length ? "You are at war with no one." : myHosts.some((a) => a.holy) ? "Your war host is already in the field." : `At war with ${atWarWith.map((x) => x.name).join(", ")}.`}</span>
      </Row>
    </Modal>
  );
}

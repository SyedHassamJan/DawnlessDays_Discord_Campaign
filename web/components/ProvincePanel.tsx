"use client";
import { useEffect, useRef, useState } from "react";
import {
  ARMY_CAP, BARRACKS_UPGRADE_COST, BLD, SETTLEMENT_UPGRADE, TIER_NAMES, TRADE, UNITS,
  barracksLevel, fac, holdout, prov, tradeIncome, tradeLevel, tradeRevenue,
  type Action, type Actor, type Army, type GameState,
} from "@tdd/rules";
import Codex from "./Codex";
import RecruitDialog from "./RecruitDialog";
import { emblem, fmt } from "./ui";

interface Props {
  state: GameState;
  you: Actor;
  id: string;
  act: (a: Action, ok?: string) => Promise<boolean>;
  onOrder: (armyId: string, teleport?: boolean) => void;
  /** The host currently waiting for a destination, if any. */
  ordering?: { id: string; teleport: boolean } | null;
  /** The host picked on the map (highlighted here). */
  armySel?: string;
  /** Show (or hide) a host's unit cards. */
  onSelectArmy?: (armyId: string) => void;
}

export default function ProvincePanel({ state, you, id, act, onOrder, ordering, armySel, onSelectArmy }: Props) {
  const p = prov(state, id);
  const [recruit, setRecruit] = useState<{ at: string; army?: Army } | null>(null);
  const [raise, setRaise] = useState(false);
  if (!p) return null;
  const gm = you.role === "gm";
  const me = you.role === "player" ? you.faction : null;
  const open = state.phase === "orders" && !!me && !state.ready.includes(me);
  /** May the viewer act for this realm right now? Mirrors the server's check. */
  const can = (fid: string | null | undefined) => gm || (open && !!fid && fid === me);
  const owner = fac(state, p.owner);
  const armies = state.armies.filter((a) => a.at === p.id);
  const contest = state.contested.find((c) => c.at === p.id);

  return (
    <div className="prov">
      <div className="prov-head">
        {owner && emblem(owner.id, 34)}
        <div>
          <h2>{p.name}{owner?.capital === p.id && <span className="cap-star" title={`Capital of ${owner.name}`}> ★</span>}</h2>
          <div className="dim">{p.sea ? `Open water · move ${p.move} · hosts may sail here` : `${p.id} · ${TIER_NAMES[p.tier]} · ${p.terrain} · move ${p.move}`}</div>
        </div>
      </div>
      {!p.sea && <dl className="kv">
        <dt>Held by</dt><dd style={{ color: owner?.color }}>{owner?.name || "Unclaimed"}{owner?.capital === p.id ? " · capital" : ""}</dd>
        <dt>Revenue</dt><dd>{fmt(p.value + tradeIncome(p))} / season</dd>
        <dt>Garrison</dt><dd>{fmt(p.garrison)}</dd>
        {p.occ && <><dt>Occupied</dt><dd>by {p.occ.by} — annexes at season end</dd></>}
        {p.siege && <><dt>Siege</dt><dd>{p.siege.by} · {p.siege.turns} season(s) left</dd></>}
        {p.raid && <><dt>Raid</dt><dd>{p.raid.by} takes next season&apos;s revenue</dd></>}
      </dl>}
      {contest && <div className="alert">⚔ {contest.kind === "meet" ? "Hostile hosts meet here" : contest.kind === "crossed" ? "Hosts crossed paths" : "Invasion"}: {contest.factions.join(" vs ")}</div>}

      <h3>Hosts</h3>
      {!armies.length && <p className="dim">None.</p>}
      {armies.map((a) => (
        <ArmyCard key={a.id} a={a} state={state} can={can(a.faction)} gm={gm} act={act} onOrder={onOrder} ordering={ordering}
          onReinforce={() => setRecruit({ at: p.id, army: a })} sel={a.id === armySel} onSelect={onSelectArmy && (() => onSelectArmy(a.id))} />
      ))}
      {can(p.owner) && barracksLevel(p) > 0 && !p.occ && (
        <button className="btn block" onClick={() => setRecruit({ at: p.id })}>⚔ Muster a new host here</button>
      )}

      {!p.sea && <><h3>Works</h3>
      <Works state={state} pid={p.id} can={can} gm={gm} act={act} /></>}

      {gm && p.sea && (
        <div className="gm-box">
          <h3>GM · open water</h3>
          <label>Name<input key={p.name} defaultValue={p.name} maxLength={60} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && act({ type: "gm.editProvince", province: p.id, patch: { name: e.target.value.trim() } }, "Renamed")} /></label>
          <button className="btn block" onClick={() => setRaise(true)}>Raise a host here</button>
        </div>
      )}
      {gm && !p.sea && <GmProvince state={state} pid={p.id} act={act} onRaise={() => setRaise(true)} />}
      {raise && <Codex state={state} you={you} act={act} onClose={() => setRaise(false)} start={{ realm: p.owner || undefined, where: p.id }} />}
      {recruit && <RecruitDialog state={state} at={recruit.at} army={recruit.army} gm={gm} act={act} onClose={() => setRecruit(null)} />}
    </div>
  );
}

function ArmyCard({ a, state, can, gm, act, onOrder, ordering, onReinforce, sel, onSelect }: {
  a: Army; state: GameState; can: boolean; gm: boolean; act: Props["act"]; onOrder: (id: string, teleport?: boolean) => void; ordering?: { id: string; teleport: boolean } | null; onReinforce: () => void;
  sel?: boolean; onSelect?: () => void;
}) {
  const [openRoll, setOpenRoll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Bring the picked host into view inside the panel's own list only. (scrollIntoView would also scroll the game area
  // sideways to reveal the panel when it is closed, pushing the whole map off the screen.)
  useEffect(() => {
    const el = box.current, pane = el?.closest(".pane") as HTMLElement | null;
    if (!sel || !el || !pane || !pane.closest(".side.open")) return;
    const top = el.offsetTop - pane.offsetTop, bottom = top + el.offsetHeight;
    if (top < pane.scrollTop) pane.scrollTo({ top, behavior: "smooth" });
    else if (bottom > pane.scrollTop + pane.clientHeight) pane.scrollTo({ top: bottom - pane.clientHeight, behavior: "smooth" });
  }, [sel]);
  const f = fac(state, a.faction);
  const mates = state.armies.filter((b) => b !== a && b.at === a.at && b.faction === a.faction && b.units && b.holy === a.holy);
  return (
    <div ref={box} className={`army ${sel ? "sel" : ""}`} style={{ borderLeftColor: f?.color }}>
      <div className={`army-head ${onSelect ? "pickable" : ""}`} onClick={onSelect} title={onSelect ? (sel ? "Hide unit cards" : "Show unit cards") : undefined}>
        <b>{a.name}</b>
        <span className="dim">{f?.name} · {fmt(a.men)} men{a.units ? ` · ${a.units.length}/${ARMY_CAP}` : ""}{a.fort ? " · entrenched" : ""}{a.holy ? " · war host" : ""}</span>
      </div>
      {a.order && <div className="order">→ marching to <b>{a.order.to}</b> <span className="dim">via {a.order.path.join(" → ")}</span></div>}
      {can && (
        <div className="row wrap">
          <button className="btn sm primary" onClick={() => onOrder(a.id)}>{ordering?.id === a.id && !ordering.teleport ? "✕ Cancel" : a.order ? "Change march" : "March…"}</button>
          {gm && <button className="btn sm" title="GM: put this host anywhere at once, outside the turn" onClick={() => onOrder(a.id, true)}>{ordering?.id === a.id && ordering.teleport ? "✕ Cancel" : "⚡ Teleport"}</button>}
          {a.order && <button className="btn sm" onClick={() => act({ type: "clearOrder", army: a.id })}>Hold</button>}
          {a.units && <button className="btn sm" onClick={onReinforce}>Reinforce</button>}
          {a.units && a.units.length > 1 && <button className="btn sm" onClick={() => act({ type: "split", army: a.id })}>Split</button>}
          {mates.map((m) => <button key={m.id} className="btn sm" onClick={() => act({ type: "merge", army: a.id, into: m.id })}>Merge into {m.name}</button>)}
          <button className="btn sm ghost" onClick={() => { const n = prompt("Rename host", a.name); if (n) act({ type: "rename", army: a.id, name: n }); }}>Rename</button>
          {gm && <button className="btn sm danger" onClick={() => confirm(`Disband ${a.name}?`) && act({ type: "gm.deleteArmy", army: a.id })}>Delete</button>}
        </div>
      )}
      {a.units && (
        <button className="link" onClick={() => setOpenRoll(!openRoll)}>{openRoll ? "Hide" : "Show"} muster roll</button>
      )}
      {openRoll && a.units && (
        <table className="roll">
          <tbody>
            {a.units.map((k, i) => (
              <tr key={i}>
                <td>{UNITS[k]?.name || k}</td>
                <td className="dim">T{UNITS[k]?.tier}</td>
                <td title="Chevrons">
                  {gm && <button className="btn xs" title="Remove a chevron" disabled={!(a.xp?.[i])} onClick={() => act({ type: "gm.setChevrons", army: a.id, index: i, xp: Math.max(0, (a.xp?.[i] || 0) - 1) })}>−</button>}
                  {"›".repeat(a.xp?.[i] || 0)}
                  {gm && <button className="btn xs" title="Give a chevron" disabled={(a.xp?.[i] || 0) >= 9} onClick={() => act({ type: "gm.setChevrons", army: a.id, index: i, xp: Math.min(9, (a.xp?.[i] || 0) + 1) })}>+</button>}
                </td>
                <td>
                  {can && <button className="btn xs danger" title={gm ? "Disband (no refund)" : `Disband (refund ${fmt(UNITS[k]?.cost || 0)})`}
                    onClick={() => confirm(gm ? `Disband ${UNITS[k]?.name}? As GM you give no refund.` : `Disband ${UNITS[k]?.name}? Its recruitment cost is refunded.`) && act({ type: "disband", army: a.id, index: i })}>✕</button>}
                  {can && mates.map((m) => (
                    <button key={m.id} className="btn xs" title={`Transfer to ${m.name}`} onClick={() => act({ type: "transfer", army: a.id, index: i, into: m.id })}>→{m.name.slice(0, 10)}</button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Works({ state, pid, can, gm, act }: { state: GameState; pid: string; can: (f: string | null | undefined) => boolean; gm: boolean; act: Props["act"] }) {
  const p = prov(state, pid)!;
  const mine = can(p.owner);
  const bl = barracksLevel(p);
  return (
    <div className="works">
      {!p.bld.length && <p className="dim">Nothing built.</p>}
      {p.bld.map((k) => {
        const lvl = tradeLevel(p, k);
        const queued = p.queue.some((j) => j.key === k);
        return (
          <div className="work" key={k}>
            <span><b>{(BLD[k] || TRADE[k])?.n || k}</b>{k === "barracks" ? ` · Level ${bl} (tiers 1–${bl})` : lvl ? ` · Level ${lvl}${tradeRevenue(p, k) ? ` · +${tradeRevenue(p, k)}` : ""}${TRADE[k].l[lvl - 1][2] ? ` · −${TRADE[k].l[lvl - 1][2]} upkeep` : ""}` : ""}</span>
            {mine && !queued && k === "barracks" && bl < 4 && (
              <button className="btn xs" onClick={() => act({ type: "upgradeBarracks", province: pid })}>Upgrade · {fmt(BARRACKS_UPGRADE_COST[bl + 1])}</button>
            )}
            {mine && !queued && lvl > 0 && lvl < TRADE[k].l.length && (
              <button className="btn xs" onClick={() => act({ type: "upgradeTrade", province: pid, key: k })}>Upgrade · {fmt(TRADE[k].l[lvl][0])}</button>
            )}
          </div>
        );
      })}
      {p.available.filter((x) => !p.bld.includes(x.key) && !p.queue.some((j) => j.key === x.key) && (gm || can(x.for || p.owner))).map((x) => (
        <div className="work avail" key={x.key}>
          <span>{BLD[x.key]?.n || x.key} <span className="dim">· available{x.for && x.for !== p.owner ? ` to ${x.for}` : ""}</span></span>
          <button className="btn xs primary" onClick={() => act({ type: "build", province: pid, key: x.key })}>Build · {fmt(BLD[x.key]?.cost || 0)}</button>
        </div>
      ))}
      {mine && p.tier < 4 && !p.upg && (
        <button className="btn sm block" onClick={() => act({ type: "upgradeSettlement", province: pid })}>
          Upgrade to {SETTLEMENT_UPGRADE[p.tier + 1].n} · {fmt(SETTLEMENT_UPGRADE[p.tier + 1].cost)}
        </button>
      )}
      {!!p.muster?.length && <h4>In training</h4>}
      {p.muster?.map((m) => (
        <div className="work queued" key={`m${m.id}`}>
          <span>{m.units.length} regiment{m.units.length === 1 ? "" : "s"} <span className="dim">· {m.faction} · {m.army ? "reinforcing a host" : m.name} · arrives in {Math.max(0, m.due - state.turn)} season{m.due - state.turn === 1 ? "" : "s"}</span></span>
          {(gm || can(m.faction)) && <button className="btn xs" onClick={() => act({ type: "cancelMuster", province: pid, muster: m.id }, "Training called off, castas refunded")}>Cancel</button>}
        </div>
      ))}
      {(p.queue.length > 0 || p.upg) && <h4>Under construction</h4>}
      {p.upg && (
        <div className="work queued">
          <span>{SETTLEMENT_UPGRADE[p.upg.toTier]?.n} <span className="dim">· {p.upg.payer} · {fmt(p.upg.cost)}</span></span>
          <JobButtons pid={pid} job="upg" payer={p.upg.payer} can={can} gm={gm} act={act} />
        </div>
      )}
      {p.queue.map((j, i) => (
        <div className="work queued" key={i}>
          <span>{(BLD[j.key] || TRADE[j.key])?.n || j.key}{j.toLevel ? ` → L${j.toLevel}` : ""} <span className="dim">· {j.payer} · {fmt(j.cost)} · since turn {j.turn}</span></span>
          <JobButtons pid={pid} job={i} payer={j.payer} can={can} gm={gm} act={act} />
        </div>
      ))}
      <p className="hint">Construction completes when the GM approves it. Cancelling refunds the cost.</p>
    </div>
  );
}

function JobButtons({ pid, job, payer, can, gm, act }: { pid: string; job: number | "upg"; payer: string; can: (f: string) => boolean; gm: boolean; act: Props["act"] }) {
  return (
    <span className="row">
      {gm && <button className="btn xs primary" onClick={() => act({ type: "gm.completeJob", province: pid, job })}>Complete</button>}
      {gm && <button className="btn xs" onClick={() => act({ type: "gm.declineJob", province: pid, job })}>Decline</button>}
      {!gm && can(payer) && <button className="btn xs" onClick={() => act({ type: "cancelJob", province: pid, job })}>Cancel</button>}
    </span>
  );
}

function GmProvince({ state, pid, act, onRaise }: { state: GameState; pid: string; act: Props["act"]; onRaise: () => void }) {
  const p = prov(state, pid)!;
  const [bldKey, setBldKey] = useState("");
  const [bldFor, setBldFor] = useState(p.owner || "");
  const [losses, setLosses] = useState<Record<string, number>>({});
  const [victor, setVictor] = useState("");
  const sides = [...new Set(state.armies.filter((a) => a.at === pid).map((a) => a.faction))];
  const facs = state.factions;
  return (
    <div className="gm-box">
      <h3>GM · province</h3>
      <div className="grid2">
        <label>Owner
          <select value={p.owner || ""} onChange={(e) => act({ type: "gm.editProvince", province: pid, patch: { owner: e.target.value || null } })}>
            <option value="">— unclaimed —</option>
            {facs.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label>Tier
          <select value={p.tier} onChange={(e) => act({ type: "gm.editProvince", province: pid, patch: { tier: +e.target.value } })}>
            {TIER_NAMES.map((n, i) => <option key={i} value={i}>{i} · {n}</option>)}
          </select>
        </label>
        {p.owner && (() => {
          const o = facs.find((f) => f.id === p.owner)!;
          return o.capital === pid
            ? <button className="btn xs" title="This realm then has no capital until you name one" onClick={() => act({ type: "gm.editFaction", faction: o.id, patch: { capital: null } }, `${o.name} has no capital now`)}>✕ Remove as {o.name}&apos;s capital</button>
            : <button className="btn xs" onClick={() => act({ type: "gm.editFaction", faction: o.id, patch: { capital: pid } }, `${p.name} is now ${o.name}'s capital`)}>★ Make {o.name}&apos;s capital{o.capital ? "" : " (it has none)"}</button>;
        })()}
        <span />
        <label>Name<input defaultValue={p.name} onBlur={(e) => e.target.value !== p.name && act({ type: "gm.editProvince", province: pid, patch: { name: e.target.value } })} /></label>
        <label>Garrison<input type="number" defaultValue={p.garrison} onBlur={(e) => +e.target.value !== p.garrison && act({ type: "gm.editProvince", province: pid, patch: { garrison: +e.target.value } })} /></label>
      </div>
      <div className="row wrap">
        <select id={`claim-${pid}`} defaultValue="">
          <option value="">Realm…</option>
          {facs.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        {(["occupy", "annex"] as const).map((m) => (
          <button key={m} className="btn xs" onClick={() => {
            const f = (document.getElementById(`claim-${pid}`) as HTMLSelectElement).value;
            if (f) act({ type: "gm.claim", province: pid, faction: f, mode: m });
          }}>{m}</button>
        ))}
        {p.occ && <button className="btn xs" onClick={() => act({ type: "gm.claim", province: pid, faction: null, mode: "clear" })}>clear occupation</button>}
        {p.tier >= 2 && !p.siege && <button className="btn xs" onClick={() => {
          const f = (document.getElementById(`claim-${pid}`) as HTMLSelectElement).value;
          if (f) act({ type: "gm.siege", province: pid, op: "start", by: f });
        }}>besiege ({holdout(p)})</button>}
        {p.siege && <>
          <button className="btn xs" onClick={() => act({ type: "gm.siege", province: pid, op: "adjust", delta: -1 })}>siege −1</button>
          <button className="btn xs" onClick={() => act({ type: "gm.siege", province: pid, op: "adjust", delta: 1 })}>siege +1</button>
          <button className="btn xs" onClick={() => act({ type: "gm.siege", province: pid, op: "lift" })}>lift siege</button>
        </>}
        <button className="btn xs" onClick={() => {
          const f = (document.getElementById(`claim-${pid}`) as HTMLSelectElement).value;
          act({ type: "gm.raid", province: pid, by: f || null });
        }}>{p.raid ? "clear/set raid" : "raid"}</button>
      </div>
      <div className="row wrap">
        <select value={bldKey} onChange={(e) => setBldKey(e.target.value)}>
          <option value="">Make building available…</option>
          {Object.entries(BLD).filter(([k]) => !p.bld.includes(k)).map(([k, b]) => <option key={k} value={k}>{b.n} · {fmt(b.cost)}</option>)}
        </select>
        <select value={bldFor} onChange={(e) => setBldFor(e.target.value)}>
          {facs.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <button className="btn xs" disabled={!bldKey || !bldFor} onClick={() => act({ type: "gm.makeAvailable", province: pid, key: bldKey, faction: bldFor })}>Allow</button>
      </div>
      {p.available.map((x) => (
        <div key={x.key} className="dim small">{BLD[x.key]?.n} available to {x.for} <button className="btn xs ghost" onClick={() => act({ type: "gm.removeAvailable", province: pid, key: x.key })}>×</button></div>
      ))}
      {sides.length >= 2 && (
        <div className="battle">
          <h4>Record battle</h4>
          {sides.map((f) => (
            <label key={f} className="row">{f} losses
              <input type="number" min={0} value={losses[f] || 0} onChange={(e) => setLosses({ ...losses, [f]: +e.target.value })} />
            </label>
          ))}
          <select value={victor} onChange={(e) => setVictor(e.target.value)}>
            <option value="">Draw / no decision</option>
            {sides.map((f) => <option key={f} value={f}>{f} wins</option>)}
          </select>
          <button className="btn sm primary" onClick={() => act({ type: "gm.battle", province: pid, victor: victor || null, losses }, "Battle recorded")}>Record outcome</button>
        </div>
      )}
      <button className="btn sm primary block" onClick={onRaise}>⚔ Raise a host here: any realm, any units</button>
      <button className="btn xs ghost" onClick={() => {
        const f = prompt("Raise a free-form host for which realm id?", p.owner || "");
        const men = f ? Number(prompt("How many men?", "500")) : 0;
        if (f && men > 0) act({ type: "gm.createArmy", faction: f, at: pid, men });
      }}>+ free-form host (men only, no units)</button>
    </div>
  );
}

"use client";
import { useState } from "react";
import { ARMY_CAP, UNITS, UNIT_CLASSES, fac, upkeepPaid, type Action, type Army, type GameState, type Unit } from "@tdd/rules";
import { emblem, fmt } from "./ui";

const CLASS_SHORT: Record<string, string> = { inf_mel: "INF", inf_spr: "SPR", inf_pik: "PIK", inf_mis: "BOW", cav_shk: "CAV", cav_mis: "HA", art: "ART", com: "GEN" };

interface Props {
  state: GameState;
  army: Army;
  /** May the viewer give this host orders now? */
  can: boolean;
  gm: boolean;
  act: (a: Action, ok?: string) => Promise<boolean>;
  onOrder: (armyId: string, teleport?: boolean) => void;
  /** The host currently waiting for a destination, if any. */
  ordering?: { id: string; teleport: boolean } | null;
  onClose: () => void;
}

/** The selected host's regiments as a strip of unit cards along the bottom of the map; hover a card for its details. */
export default function ArmyBar({ state, army: a, can, gm, act, onOrder, ordering, onClose }: Props) {
  const [tip, setTip] = useState<{ i: number; x: number; y: number } | null>(null);
  const f = fac(state, a.faction);
  const units = a.units || [];
  const tipUnit = tip ? UNITS[units[tip.i]] : undefined;

  return (
    <div className="armybar" style={{ borderTopColor: f?.color }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="armybar-head">
        {emblem(a.faction, 20)}
        <b className="armybar-name">{a.name}</b>
        <span className="dim small">
          {f?.name || a.faction} · {fmt(a.men)} men{a.units ? ` · ${units.length}/${ARMY_CAP}` : ""}{a.fort ? " · entrenched" : ""}{a.holy ? " · war host" : ""}
          {a.order ? <> · <span className="order-inline">→ {a.order.to}</span></> : ""}
        </span>
        <span className="spacer" />
        {can && <button className="btn xs primary" onClick={() => onOrder(a.id)}>{ordering?.id === a.id && !ordering.teleport ? "✕ Cancel" : a.order ? "Change march" : "March…"}</button>}
        {can && gm && <button className="btn xs" title="GM: put this host anywhere at once, outside the turn" onClick={() => onOrder(a.id, true)}>{ordering?.id === a.id && ordering.teleport ? "✕ Cancel" : "⚡ Teleport"}</button>}
        {can && a.order && <button className="btn xs" onClick={() => act({ type: "clearOrder", army: a.id })}>Hold</button>}
        <button className="btn xs ghost" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {a.units ? (
        <div className="cards" onMouseLeave={() => setTip(null)}>
          {units.map((k, i) => {
            const u = UNITS[k];
            const xp = a.xp?.[i] || 0;
            return (
              <div key={i} className={`ucard ${u?.general || u?.class === "com" ? "gen" : ""}`}
                onMouseMove={(e) => setTip({ i, x: e.clientX, y: e.clientY })}
                onClick={(e) => setTip(tip?.i === i ? null : { i, x: e.clientX, y: e.clientY })}>
                {u?.img
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={u.img} alt={u.name} loading="lazy" draggable={false} />
                  : <span className="ucard-ph">{CLASS_SHORT[u?.class || ""] || "?"}</span>}
                {xp > 0 && <span className="ucard-xp" title={`${xp} chevron${xp === 1 ? "" : "s"}`}>{"›".repeat(Math.min(xp, 3))}{xp > 3 ? xp : ""}</span>}
                {(u?.mounted || u?.missile) && <span className="ucard-kind">{u.mounted ? "🐎" : ""}{u.missile ? "🏹" : ""}</span>}
                <span className="ucard-men">{u?.men ?? "?"}</span>
              </div>
            );
          })}
          {Array.from({ length: Math.max(0, ARMY_CAP - units.length) }, (_, i) => (
            <div key={`empty-${i}`} className="ucard empty" title="Empty regiment slot" />
          ))}
        </div>
      ) : (
        <p className="dim small">An old free-form host: {fmt(a.men)} men, no regiment list.</p>
      )}
      {tip && <UnitTip u={tipUnit} keyName={units[tip.i]} xp={a.xp?.[tip.i] || 0} x={tip.x} y={tip.y} />}
    </div>
  );
}

function UnitTip({ u, keyName, xp, x, y }: { u?: Unit; keyName: string; xp: number; x: number; y: number }) {
  const W = 240;
  const left = Math.max(8, Math.min(x + 14, window.innerWidth - W - 8));
  const bottom = window.innerHeight - y + 14;
  return (
    <div className="utip" style={{ left, bottom, width: W }}>
      {!u ? <b>{keyName} (removed unit)</b> : (<>
        <div className="utip-name">{u.name}</div>
        <div className="dim small">Tier {u.tier} · {UNIT_CLASSES[u.class] || u.class}{u.general ? " · general" : ""}</div>
        <dl>
          <dt>Men</dt><dd>{fmt(u.men)}</dd>
          <dt>Type</dt><dd>{u.mounted ? "Mounted" : "On foot"}{u.missile ? " · missile" : " · melee"}</dd>
          <dt>Chevrons</dt><dd>{xp ? `${"›".repeat(Math.min(xp, 9))} ${xp}` : "none"}</dd>
          <dt>Cost</dt><dd>{fmt(u.cost)} ◈</dd>
          <dt>Upkeep</dt><dd>{fmt(Math.round(u.upkeep * upkeepPaid()))} ◈ / season</dd>
          <dt>Roster</dt><dd>{u.faction}</dd>
        </dl>
      </>)}
    </div>
  );
}

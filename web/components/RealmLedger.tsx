"use client";
import { useEffect, useState } from "react";
import { incomeOf, upkeepOf, type GameState } from "@tdd/rules";
import { emblem, fmt } from "./ui";

/** Short money: 12,345 → 12.3k, 2,500,000 → 2.5M. */
function gk(n: number) {
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1) + "k";
  return fmt(n);
}

/**
 * The realms ledger (bottom left of the map, as on the old map): every realm that holds land or hosts,
 * with provinces held, treasury and what it gains or loses next season (income − upkeep).
 */
export default function RealmLedger({ state, me, onGo }: { state: GameState; me?: string; onGo: (provinceId: string) => void }) {
  const [open, setOpen] = useState(true);
  useEffect(() => { setOpen(localStorage.getItem("tdd-ledger") !== "closed"); }, []);
  const toggle = () => { localStorage.setItem("tdd-ledger", open ? "closed" : "open"); setOpen(!open); };

  const rows = state.factions
    .map((f) => {
      const held = state.provinces.filter((p) => p.playable && p.owner === f.id).length;
      const hosts = state.armies.filter((a) => a.faction === f.id).length;
      const inc = incomeOf(state, f.id).total, up = upkeepOf(state, f.id).total;
      return { f, held, hosts, inc, up, net: inc - up };
    })
    .filter((r) => r.held || r.hosts)
    .sort((a, b) => +(b.f.id === me) - +(a.f.id === me) || b.f.treasury - a.f.treasury);

  return (
    <div className={`ledger ${open ? "" : "closed"}`} onPointerDown={(e) => e.stopPropagation()}>
      <button className="ledger-head" onClick={toggle} aria-expanded={open}>
        <span>Realms</span><span className="dim small">{open ? "▾" : `▸ ${rows.length}`}</span>
      </button>
      {open && (
        <div className="ledger-body">
          <div className="ledger-row cols dim"><span>Realm</span><span title="Provinces held">Prov.</span><span title="Treasury now">◈ Treasury</span><span title="Income − upkeep next season">Next</span></div>
          {rows.map(({ f, held, inc, up, net }) => (
            <div key={f.id} className={`ledger-row ${f.id === me ? "mine" : ""} ${f.capital ? "go" : ""}`}
              title={`${f.name}\nTreasury ${fmt(f.treasury)}\nIncome +${fmt(inc)} · upkeep −${fmt(up)} per season${f.capital ? "\nClick: go to the capital" : ""}`}
              onClick={() => f.capital && onGo(f.capital)}>
              <span className="nm"><span className="swatch" style={{ background: f.color }} />{emblem(f.id, 16)}<span>{f.name}</span></span>
              <span>{held}</span>
              <span>{gk(f.treasury)}</span>
              <span className={net < 0 ? "neg" : "pos"}>{net >= 0 ? "+" : ""}{gk(net)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

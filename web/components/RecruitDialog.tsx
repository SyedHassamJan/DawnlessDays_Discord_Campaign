"use client";
import { useMemo, useState } from "react";
import { ARMY_CAP, CODEX, barracksLevel, canServe, fac, prov, recruitTurns, unitsCost, upkeepPaid, type Action, type Army, type GameState } from "@tdd/rules";
import { fmt, Modal } from "./ui";

/** Pick regiments for a new host at `at`, or to reinforce `army`. The server re-checks everything. */
export default function RecruitDialog({ state, at, army, gm, act, onClose }: {
  state: GameState; at: string; army?: Army; gm: boolean; act: (a: Action, ok?: string) => Promise<boolean>; onClose: () => void;
}) {
  const p = prov(state, at)!;
  const fid = army?.faction || p.owner!;
  const f = fac(state, fid)!;
  const level = barracksLevel(p);
  const [picked, setPicked] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState("");
  const room = ARMY_CAP - (army?.units?.length || 0);

  const units = useMemo(() => CODEX.units
    .filter((u) => (showAll || canServe(u, fid)) && (gm || ((u.tier <= level || u.general) && u.recruitable !== false)))
    .filter((u) => !q || u.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.tier - b.tier || a.cost - b.cost),
    // CODEX follows state.content (GM roster edits)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fid, level, gm, showAll, q, state.content]);
  const cost = army?.holy ? 0 : unitsCost(picked);
  const count = (k: string) => picked.filter((x) => x === k).length;

  const instant = gm || !!army?.holy;
  const wait = picked.length ? recruitTurns(picked) : 0;
  const submit = async () => {
    const ok = army
      ? await act({ type: "reinforce", army: army.id, units: picked }, gm || army.holy ? `${army.name} reinforced` : `Training begun — ready in ${wait} season${wait === 1 ? "" : "s"}`)
      : await act({ type: "recruit", at, units: picked }, gm ? "Host mustered" : `Training begun — ready in ${wait} season${wait === 1 ? "" : "s"}`);
    if (ok) onClose();
  };

  return (
    <Modal title={army ? `Reinforce ${army.name}` : `Muster at ${p.name}`} onClose={onClose} wide>
      <div className="row wrap">
        <span>Barracks level <b>{level || "none"}</b> (tiers 1–{level})</span>
        <span>Treasury <b>{fmt(f.treasury)}</b></span>
        <input placeholder="Filter units…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="small"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> other rosters (GM&apos;s call)</label>
      </div>
      <div className="recruit">
        <table className="units">
          <thead><tr><th>Unit</th><th>Tier</th>{!instant && <th>Trains</th>}<th>Men</th><th>Cost</th><th>Upkeep</th><th /></tr></thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.key} className={canServe(u, fid) ? "" : "foreign"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <td>{u.img && <img className="unit-img" src={u.img} alt="" loading="lazy" />}{u.name}{u.mounted ? " 🐎" : ""}{u.missile ? " 🏹" : ""}{u.general ? <span className="pill human">general</span> : null}{u.recruitable === false ? <span className="pill ai">GM only</span> : null}</td>
                <td>{u.tier}</td>{!instant && <td>{recruitTurns([u.key])} {recruitTurns([u.key]) === 1 ? "season" : "seasons"}</td>}<td>{u.men}</td><td>{fmt(u.cost)}</td><td>{fmt(u.upkeep * upkeepPaid())}</td>
                <td className="nowrap">
                  {count(u.key) > 0 && <button className="btn xs" onClick={() => { const i = picked.lastIndexOf(u.key); setPicked(picked.filter((_, j) => j !== i)); }}>−</button>}
                  {count(u.key) > 0 && <b> {count(u.key)} </b>}
                  <button className="btn xs" disabled={picked.length >= room} onClick={() => setPicked([...picked, u.key])}>+</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row end">
        <span>{picked.length}/{room} regiments · <b className={cost > f.treasury ? "neg" : ""}>{fmt(cost)}</b> castas{!instant && wait > 0 ? <> · ready in <b>{wait}</b> season{wait === 1 ? "" : "s"}</> : null}</span>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!picked.length || cost > f.treasury} onClick={submit}>⚔ {army ? "Reinforce" : "Muster"}{instant ? "" : " (train)"}</button>
      </div>
    </Modal>
  );
}

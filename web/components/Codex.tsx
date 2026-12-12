"use client";
import { useMemo, useState } from "react";
import { ALL_ROSTERS, ARMY_CAP, CODEX, UNITS, UNIT_CLASSES, barracksLevel, canServe, recruitTurns, rosterNames, unitsCost, upkeepPaid, type Action, type GameState } from "@tdd/rules";
import { fmt, Modal } from "./ui";

type You = { role: "gm" | "player" | "spectator"; faction?: string };

/** Planner codes, compatible with the old map: RQ1|<realm>|key,key,… */
export const planCode = (realm: string, keys: string[]) => `RQ1|${realm}|${keys.join(",")}`;
export function parsePlan(text: string): { realm: string; keys: string[]; unknown: string[] } | null {
  const m = /RQ1\|([^|\n]+)\|([^\s|]*)/.exec(text);
  if (!m) return null;
  const all = m[2].split(",").map((k) => k.trim()).filter(Boolean);
  return { realm: m[1].trim(), keys: all.filter((k) => UNITS[k]).slice(0, ARMY_CAP), unknown: all.filter((k) => !UNITS[k]) };
}

/** Everyone: browse every roster's units. Players and the GM: plan a host, share it as a code, and muster it. */
/** `start` opens the planner straight away, e.g. from a province's GM tools: { realm, where }. */
export default function Codex({ state: s, you, act, onClose, start }: {
  state: GameState; you: You; act: (a: Action, ok?: string) => Promise<boolean>; onClose: () => void; start?: { realm?: string; where?: string };
}) {
  const gm = you.role === "gm";
  const me = you.role === "player" ? you.faction : undefined;
  const [tab, setTab] = useState<"browse" | "plan">(start ? "plan" : "browse");
  // every roster with units, plus every realm (a new realm shows even before the GM adds its units)
  const rosters = useMemo(() => rosterNames(s.factions.map((f) => f.id)), [s.content, s.factions]); // eslint-disable-line react-hooks/exhaustive-deps
  // Realms that recruit from another roster, or from every roster, are listed too (value "@realm id").
  const borrowers = s.factions.filter((f) => CODEX.rosterOf[f.id]);
  const [roster, setRoster] = useState<string>(() => (me ? (CODEX.rosterOf[me] ? `@${me}` : me) : ""));
  const [tier, setTier] = useState(0);
  const [cls, setCls] = useState("");
  const [q, setQ] = useState("");

  // planner
  const [realm, setRealm] = useState<string>(start?.realm || me || s.factions[0]?.id || "");
  // The GM may raise a host from any roster: "" = the realm's own, "*" = every roster, or one roster's name.
  const [src, setSrc] = useState("");
  const [plan, setPlan] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [where, setWhere] = useState(start?.where || "");
  const [msg, setMsg] = useState("");

  const browse = useMemo(() => CODEX.units
    .filter((u) => (!roster || (roster.startsWith("@") ? canServe(u, roster.slice(1)) : u.faction === roster || (u.rosters || []).includes(roster))) && (!tier || u.tier === tier) && (!cls || u.class === cls))
    .filter((u) => !q || u.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.faction.localeCompare(b.faction) || a.tier - b.tier || a.cost - b.cost),
  [roster, tier, cls, q, s.content]); // eslint-disable-line react-hooks/exhaustive-deps

  const fromSrc = (u: (typeof CODEX.units)[number]) =>
    !gm || !src ? canServe(u, realm) : src === ALL_ROSTERS || u.faction === src || (u.rosters || []).includes(src);
  const planUnits = useMemo(() => CODEX.units.filter((u) => fromSrc(u) && (gm || u.recruitable !== false))
    .sort((a, b) => a.tier - b.tier || a.cost - b.cost), [realm, gm, src, s.content]); // eslint-disable-line react-hooks/exhaustive-deps
  const units = plan.map((k) => UNITS[k]).filter(Boolean);
  const cost = unitsCost(plan);
  const men = units.reduce((t, u) => t + u.men, 0);
  const upkeep = units.reduce((t, u) => t + u.upkeep, 0) * upkeepPaid();
  const needs = units.reduce((t, u) => (u.general ? t : Math.max(t, u.tier)), 0);
  const gmOnly = units.filter((u) => u.recruitable === false);
  const count = (k: string) => plan.filter((x) => x === k).length;
  const treasury = s.factions.find((f) => f.id === realm)?.treasury ?? 0;

  // Where it can be mustered: the GM anywhere; a player in an own province with a free Barracks of the level needed.
  const places = gm
    ? s.provinces.filter((p) => p.playable).sort((a, b) => (b.owner === realm ? 1 : 0) - (a.owner === realm ? 1 : 0) || a.name.localeCompare(b.name))
    : s.provinces.filter((p) => p.owner === realm && !p.occ && barracksLevel(p) >= Math.max(1, needs));

  const load = () => {
    const r = parsePlan(code);
    if (!r) return setMsg("That is not a planner code (it starts with RQ1|).");
    if (gm || r.realm === me) setRealm(r.realm);
    setPlan(r.keys);
    setMsg(`Loaded ${r.keys.length} regiment(s) for ${r.realm}${r.unknown.length ? ` — ${r.unknown.length} unknown unit(s) skipped: ${r.unknown.join(", ")}` : ""}.`);
  };
  const copy = async () => {
    const c = planCode(realm, plan);
    setCode(c);
    try { await navigator.clipboard.writeText(c); setMsg("Code copied — paste it in Discord or send it to the GM."); } catch { setMsg("Copy the code from the box."); }
  };
  const muster = async () => {
    if (!where) return;
    const ok = gm
      ? await act({ type: "gm.createArmy", faction: realm, at: where, units: plan }, `Host raised at ${where}`)
      : await act({ type: "recruit", at: where, units: plan }, `Training begun — ready in ${recruitTurns(plan)} season${recruitTurns(plan) === 1 ? "" : "s"}`);
    if (ok) { setPlan([]); onClose(); }
  };

  const tiers = [1, 2, 3, 4, 5];
  return (
    <Modal title="Unit Codex" onClose={onClose} wide>
      <nav className="tabs ws-tabs">
        <button className={tab === "browse" ? "on" : ""} onClick={() => setTab("browse")}>Browse units</button>
        <button className={tab === "plan" ? "on" : ""} onClick={() => setTab("plan")}>Army planner{plan.length ? ` (${plan.length})` : ""}</button>
      </nav>

      {tab === "browse" && (<>
        <div className="row wrap">
          <select value={roster} onChange={(e) => setRoster(e.target.value)} aria-label="Roster">
            <option value="">All rosters</option>
            {rosters.map((r) => <option key={r} value={r}>{r}</option>)}
            {borrowers.length > 0 && (
              <optgroup label="Realms using other rosters">
                {borrowers.map((f) => <option key={f.id} value={`@${f.id}`}>{f.name} ({CODEX.rosterOf[f.id] === ALL_ROSTERS ? "every roster" : `uses ${CODEX.rosterOf[f.id]}`})</option>)}
              </optgroup>
            )}
          </select>
          <select value={tier} onChange={(e) => setTier(+e.target.value)} aria-label="Tier">
            <option value={0}>All tiers</option>
            {tiers.map((t) => <option key={t} value={t}>Tier {t}</option>)}
          </select>
          <select value={cls} onChange={(e) => setCls(e.target.value)} aria-label="Type">
            <option value="">All types</option>
            {Object.entries(UNIT_CLASSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input placeholder="Search units…" value={q} onChange={(e) => setQ(e.target.value)} />
          <span className="dim small">{browse.length} unit{browse.length === 1 ? "" : "s"}</span>
        </div>
        <div className="recruit">
          <table className="units">
            <thead><tr><th>Unit</th><th>Roster</th><th>Tier</th><th>Type</th><th>Men</th><th>Cost</th><th>Upkeep</th></tr></thead>
            <tbody>
              {browse.map((u) => (
                <tr key={u.key}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <td>{u.img && <img className="unit-img tall" src={u.img} alt="" loading="lazy" />}{u.name}{u.mounted ? " 🐎" : ""}{u.missile ? " 🏹" : ""}
                    {u.general ? <span className="pill human">general</span> : null}{u.recruitable === false ? <span className="pill ai">GM only</span> : null}</td>
                  <td className="small">{u.faction}{u.rosters?.length ? <span className="dim"> +{u.rosters.length}</span> : null}</td>
                  <td>{u.tier}</td><td className="small">{UNIT_CLASSES[u.class] || u.class}</td>
                  <td>{u.men}</td><td>{fmt(u.cost)}</td><td>{fmt(u.upkeep * upkeepPaid())}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}

      {tab === "plan" && (<>
        <div className="row wrap">
          <label>Realm{" "}
            <select value={realm} disabled={!gm && !!me} onChange={(e) => { setRealm(e.target.value); setPlan([]); }}>
              {s.factions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
          {gm && (
            <label>Units from{" "}
              <select value={src} onChange={(e) => setSrc(e.target.value)}>
                <option value="">its own roster</option>
                <option value={ALL_ROSTERS}>every roster</option>
                {rosters.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          )}
          <input className="grow" placeholder="Paste a planner code: RQ1|Realm|unit,unit,…" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn sm" onClick={load}>Load code</button>
          <button className="btn sm" disabled={!plan.length} onClick={copy}>Copy code</button>
          <button className="btn sm ghost" disabled={!plan.length} onClick={() => setPlan([])}>Clear</button>
        </div>
        {msg && <p className="hint">{msg}</p>}
        <div className="plan-grid">
          <div className="recruit">
            <table className="units">
              <thead><tr><th>Unit</th><th>Tier</th><th>Men</th><th>Cost</th><th /></tr></thead>
              <tbody>
                {planUnits.map((u) => (
                  <tr key={u.key}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <td>{u.img && <img className="unit-img" src={u.img} alt="" loading="lazy" />}{u.name}{u.general ? <span className="pill human">general</span> : null}{u.recruitable === false ? <span className="pill ai">GM only</span> : null}</td>
                    <td>{u.tier}</td><td>{u.men}</td><td>{fmt(u.cost)}</td>
                    <td className="nowrap">
                      {count(u.key) > 0 && <button className="btn xs" onClick={() => { const i = plan.lastIndexOf(u.key); setPlan(plan.filter((_, j) => j !== i)); }}>−</button>}
                      {count(u.key) > 0 && <b> {count(u.key)} </b>}
                      <button className="btn xs" disabled={plan.length >= ARMY_CAP} onClick={() => setPlan([...plan, u.key])}>+</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="plan-sum">
            <h3>The host</h3>
            <div className="kv"><span>Regiments</span><b>{plan.length}/{ARMY_CAP}</b></div>
            <div className="kv"><span>Men</span><b>{fmt(men)}</b></div>
            <div className="kv"><span>Cost</span><b className={cost > treasury ? "neg" : ""}>{fmt(cost)}</b></div>
            <div className="kv"><span>Upkeep a season</span><b>{fmt(upkeep)}</b></div>
            <div className="kv"><span>Barracks needed</span><b>{needs ? `level ${needs}` : plan.length ? "any (generals only)" : "—"}</b></div>
            <div className="kv"><span>Treasury</span><b>{fmt(treasury)}</b></div>
            {gmOnly.length > 0 && <p className="alert small">{gmOnly.map((u) => u.name).join(", ")}: only the GM can raise {gmOnly.length === 1 ? "it" : "them"}.</p>}
            {(gm || me === realm) && (<>
              <h3>{gm ? "Raise this host (GM)" : "Muster it"}</h3>
              <select value={where} onChange={(e) => setWhere(e.target.value)}>
                <option value="">{places.length ? "Province…" : `No province of yours has a Barracks ${needs > 1 ? `level ${needs}` : ""}`}</option>
                {places.map((p) => <option key={p.id} value={p.id}>{p.name}{p.owner && p.owner !== realm ? ` (${p.owner})` : ""}{gm ? "" : ` · Barracks ${barracksLevel(p)}`}</option>)}
              </select>
              <button className="btn primary block" disabled={!plan.length || !where || (!gm && (cost > treasury || gmOnly.length > 0))} onClick={muster}>
                ⚔ {gm ? "Raise host" : "Muster"}
              </button>
              {gm
                ? <p className="hint">GM hosts cost nothing and need no Barracks: any tier, any roster, in any province.</p>
                : <p className="hint">The server re-checks your gold and the Barracks when you muster.</p>}
            </>)}
          </div>
        </div>
      </>)}
    </Modal>
  );
}

"use client";
import { useEffect, useState } from "react";
import { incomeOf, playerFactions, upkeepOf, type Action, type GameState } from "@tdd/rules";
import type { Campaign } from "@/lib/useCampaign";
import { emblem, fmt } from "./ui";

interface Props { c: Campaign; act: (a: Action, ok?: string) => Promise<boolean>; toast: (t: string, k?: "ok" | "err") => void }

export default function GmPanel({ c, act, toast }: Props) {
  const s = c.state;
  return (
    <div className="gm">
      {s && <TurnControls s={s} act={act} undo={async () => { try { await c.undo(); toast("Undone"); } catch (e) { toast((e as Error).message, "err"); } }} />}
      {s && <Diplomacy s={s} act={act} />}
      {s && <Realms s={s} act={act} />}
      <Admin s={s} toast={toast} />
    </div>
  );
}

function TurnControls({ s, act, undo }: { s: GameState; act: Props["act"]; undo: () => void }) {
  const players = playerFactions(s);
  const [deadline, setDeadline] = useState("");
  return (
    <section>
      <h3>Season</h3>
      <p>{s.season} {s.year} · turn {s.turn} · <b>{s.phase === "orders" ? "orders open" : "review"}</b></p>
      <div className="row wrap">
        {s.phase === "orders" && <button className="btn primary" onClick={() => confirm("Resolve all orders now, including realms that are not ready?") && act({ type: "gm.resolveOrders" }, "Orders resolved")}>Resolve orders now</button>}
        {s.phase === "review" && <button className="btn primary" onClick={() => confirm(`Approve ${s.season} ${s.year}? Occupations annex, sieges tick, income and upkeep are paid and the next season opens.`) && act({ type: "gm.approveTurn" }, "Season approved")}>Approve season ▸</button>}
        <button className="btn" onClick={undo}>Undo last GM action</button>
      </div>
      {s.phase === "orders" && (
        <div className="row wrap">
          <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          <button className="btn sm" disabled={!deadline} onClick={() => act({ type: "gm.setDeadline", deadline: new Date(deadline).toISOString() }, "Deadline set")}>Set deadline</button>
          {s.deadline && <button className="btn sm ghost" onClick={() => act({ type: "gm.setDeadline", deadline: null })}>Clear ({new Date(s.deadline).toLocaleString()})</button>}
        </div>
      )}
      {s.contested.length > 0 && (
        <>
          <h4>Contested</h4>
          {s.contested.map((x) => (
            <div key={x.at + x.kind} className="row">
              <span>⚔ {x.at} · {x.kind} · {x.factions.join(" vs ")}</span>
              <button className="btn xs ghost" onClick={() => act({ type: "gm.clearContest", province: x.at })}>dismiss</button>
            </div>
          ))}
          <p className="hint">Open a province to record its battle, occupy or besiege.</p>
        </>
      )}
      <h4>Realms ({s.ready.filter((f) => players.includes(f)).length}/{players.length} ready)</h4>
      <div className="ready-list">
        {players.map((fid) => {
          const ready = s.ready.includes(fid);
          return (
            <div key={fid} className={`ready-row ${ready ? "ready" : ""}`}>
              {emblem(fid, 16)} <span>{fid}</span>
              <span className="spacer" />
              {s.phase === "orders" && (ready
                ? <button className="btn xs" onClick={() => act({ type: "gm.unready", faction: fid })}>reopen</button>
                : <button className="btn xs" onClick={() => act({ type: "gm.forceReady", faction: fid })}>force ready</button>)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Diplomacy({ s, act }: { s: GameState; act: Props["act"] }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const ops = ["war", "peace", "ally", "unally", "truce", "endTruce"] as const;
  return (
    <section>
      <h3>Diplomacy</h3>
      <div className="row wrap">
        <select value={a} onChange={(e) => setA(e.target.value)}><option value="">Realm…</option>{s.factions.map((f) => <option key={f.id}>{f.id}</option>)}</select>
        <select value={b} onChange={(e) => setB(e.target.value)}><option value="">Realm…</option>{s.factions.map((f) => <option key={f.id}>{f.id}</option>)}</select>
      </div>
      <div className="row wrap">{ops.map((op) => <button key={op} className="btn xs" disabled={!a || !b} onClick={() => act({ type: "gm.diplomacy", op, a, b })}>{op}</button>)}</div>
      <p className="small">Wars: {s.wars.join(", ") || "none"}<br />Alliances: {s.allies.join(", ") || "none"}<br />Truces: {Object.entries(s.truces).map(([k, v]) => `${k} (${v})`).join(", ") || "none"}</p>
    </section>
  );
}

function Realms({ s, act }: { s: GameState; act: Props["act"] }) {
  return (
    <section>
      <h3>Realms</h3>
      <table className="realms">
        <thead><tr><th>Realm</th><th>◈</th><th>±/season</th><th>✦</th><th>NPC</th></tr></thead>
        <tbody>
          {s.factions.map((f) => (
            <tr key={f.id}>
              <td>{emblem(f.id, 16)} <span style={{ color: f.color }}>{f.name}</span></td>
              <td><input className="num" type="number" defaultValue={f.treasury} key={f.treasury}
                onBlur={(e) => +e.target.value !== f.treasury && act({ type: "gm.editFaction", faction: f.id, patch: { treasury: +e.target.value } })} /></td>
              <td>{fmt(incomeOf(s, f.id).total - upkeepOf(s, f.id).total)}</td>
              <td><input className="num sm" type="number" defaultValue={f.zeal} key={f.zeal}
                onBlur={(e) => +e.target.value !== f.zeal && act({ type: "gm.editFaction", faction: f.id, patch: { zeal: +e.target.value } })} /></td>
              <td><input type="checkbox" checked={f.npc} onChange={(e) => act({ type: "gm.editFaction", faction: f.id, patch: { npc: e.target.checked } })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface UserRow { discord_id: string; username: string; faction: string | null; role: string; last_login: string }
interface Snap { id: number; turn: number; label: string; created_at: string }

function Admin({ s, toast }: { s: GameState | null; toast: Props["toast"] }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [pwFaction, setPwFaction] = useState("");
  const [pw, setPw] = useState("");
  const call = async (path: string, body?: unknown) => {
    const r = await fetch(path, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  const reload = () => {
    call("/api/admin/users").then((j) => setUsers(j.users)).catch(() => {});
    call("/api/admin/snapshots").then((j) => setSnaps(j.snapshots)).catch(() => {});
  };
  useEffect(reload, []);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => { toast(ok); reload(); }).catch((e) => toast(e.message, "err"));

  return (
    <section>
      <h3>Players</h3>
      <p className="hint">Players appear here after their first Discord login. Pick their realm.</p>
      {users.map((u) => (
        <div key={u.discord_id} className="row">
          <span title={u.discord_id}>{u.username}</span>
          <select value={u.faction || ""} onChange={(e) => run(call("/api/admin/users", { discordId: u.discord_id, faction: e.target.value || null, role: u.role }), "Saved")}>
            <option value="">spectator</option>
            {s?.factions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <select value={u.role} onChange={(e) => run(call("/api/admin/users", { discordId: u.discord_id, faction: u.faction, role: e.target.value }), "Saved")}>
            <option value="player">player</option><option value="gm">GM</option>
          </select>
        </div>
      ))}

      <h3>Realm passwords</h3>
      <p className="hint">For players who would rather not use Discord. Leave the password empty to remove it.</p>
      <div className="row wrap">
        <select value={pwFaction} onChange={(e) => setPwFaction(e.target.value)}>
          <option value="">Realm…</option>
          {s?.factions.filter((f) => !f.npc).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          <option value="__gm__">GM password</option>
        </select>
        <input type="password" placeholder="new password (8+ chars)" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
        <button className="btn sm" disabled={!pwFaction} onClick={() => run(call("/api/admin/password", { faction: pwFaction, password: pw || null }).then(() => setPw("")), pw ? "Password set" : "Password removed")}>Save</button>
      </div>

      <h3>Data</h3>
      <div className="row wrap">
        <a className="btn sm" href="/api/admin/export" download="campaign-export.json">Download state + chronicle</a>
        <label className="btn sm">
          Import JSON…
          <input type="file" accept="application/json" hidden onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file || !confirm(`Replace the live campaign with ${file.name}? (The current state is kept for undo.)`)) return;
            const body = JSON.parse(await file.text());
            run(call("/api/admin/import", body.state ? body : { state: body }), "Imported");
          }} />
        </label>
      </div>
      {snaps.length > 0 && <h4>Season snapshots</h4>}
      {snaps.slice(0, 20).map((x) => (
        <div key={x.id} className="row small">
          <span>{x.label}</span><span className="dim">{x.created_at}</span>
          <button className="btn xs" onClick={() => confirm(`Restore ${x.label}? Everyone is reloaded onto that state.`) && run(call("/api/admin/restore", { id: x.id }), "Restored")}>restore</button>
        </div>
      ))}
    </section>
  );
}

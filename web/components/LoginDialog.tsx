"use client";
import { useEffect, useState } from "react";
import type { Faction } from "@tdd/rules";
import { Modal } from "./ui";

/** Discord login, or a realm password for players who would rather not use Discord. */
export default function LoginDialog({ onClose, factions }: { onClose: () => void; factions: Faction[] }) {
  const [opts, setOpts] = useState<{ discord: boolean; factions: string[] } | null>(null);
  const [faction, setFaction] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { fetch("/api/login-options").then((r) => r.json()).then(setOpts).catch(() => setOpts({ discord: false, factions: [] })); }, []);

  const name = (id: string) => factions.find((f) => f.id === id)?.name || id;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    const r = await fetch("/auth/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ faction, password }) });
    setBusy(false);
    if (r.ok) location.reload();
    else setErr(((await r.json().catch(() => ({}))) as { error?: string }).error || "Login failed");
  };

  return (
    <Modal title="Log in" onClose={onClose}>
      {opts?.discord && (
        <>
          <a className="btn discord block" href="/auth/discord/login">Log in with Discord</a>
          <p className="hint">The GM links your Discord account to your realm.</p>
          <div className="or">or use your realm&apos;s password</div>
        </>
      )}
      <form onSubmit={submit} className="stack">
        <select value={faction} onChange={(e) => setFaction(e.target.value)} required>
          <option value="">Choose your realm…</option>
          {(opts?.factions || []).map((f) => <option key={f} value={f}>{name(f)}</option>)}
          <option value="__gm__">Game Master</option>
        </select>
        <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        {err && <div className="error">{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? "Checking…" : "Log in"}</button>
      </form>
      <p className="hint">Without logging in you can watch the map, but not give orders.</p>
    </Modal>
  );
}

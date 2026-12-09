"use client";
import { useState } from "react";
import { fac, type Action, type GameState } from "@tdd/rules";
import { fmt, Modal } from "./ui";

/** A player sends castas from their treasury to another realm. The server re-checks everything. */
export default function SendMoneyDialog({ state: s, me, act, onClose }: { state: GameState; me: string; act: (a: Action, ok?: string) => Promise<boolean>; onClose: () => void }) {
  const f = fac(s, me)!;
  const others = s.factions.filter((x) => x.id !== me && !x.npc).sort((a, b) => a.name.localeCompare(b.name));
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const amt = Number(amount);
  const locked = s.phase !== "orders" || s.ready.includes(me);
  const ok = !locked && !!to && Number.isInteger(amt) && amt >= 1 && amt <= f.treasury;
  const target = others.find((x) => x.id === to);
  return (
    <Modal title="Send castas" onClose={onClose}>
      <p>Treasury: <b>◈ {fmt(f.treasury)}</b>. The sum leaves your treasury at once and goes to the realm you choose.</p>
      {locked && <p className="alert">{s.phase !== "orders" ? "Money can be sent while orders are open." : "You have ended your turn."}</p>}
      {amount !== "" && !Number.isInteger(amt) && <p className="alert">Whole castas only — no decimals.</p>}
      <div className="row wrap">
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Send to">
          <option value="">Send to…</option>
          {others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <input type="number" min={1} max={f.treasury} step={1} placeholder="Amount" value={amount} aria-label="Amount" onChange={(e) => setAmount(e.target.value)} />
        <button className="btn primary" disabled={!ok}
          onClick={async () => { if (confirm(`Send ${fmt(amt)} castas to ${target?.name}? This cannot be undone.`) && await act({ type: "sendMoney", to, amount: amt }, `Sent ${fmt(amt)} to ${target?.name}`)) onClose(); }}>
          Send
        </button>
      </div>
    </Modal>
  );
}

"use client";
import { useState } from "react";
import type { LogEntry } from "@tdd/rules";

export default function LogPanel({ log, more }: { log: LogEntry[]; more: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  let lastDate = "";
  return (
    <div className="log">
      {log.map((e) => {
        const head = e.d !== lastDate ? <div className="log-date">{e.d}</div> : null;
        lastDate = e.d;
        return (
          <div key={e.id}>
            {head}
            <div className={`log-line ${e.kind}`}>{e.only && <span className="tag">private</span>}{e.txt}</div>
          </div>
        );
      })}
      {log.length > 0 && (
        <button className="btn sm ghost" disabled={busy} onClick={async () => { setBusy(true); await more().catch(() => {}); setBusy(false); }}>
          {busy ? "Loading…" : "Older entries"}
        </button>
      )}
    </div>
  );
}

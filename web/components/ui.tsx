"use client";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { EMBLEMS } from "@tdd/rules";

export const fmt = (n: number) => Math.round(n).toLocaleString("en");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** A realm's emblem: the GM's upload, otherwise the built-in /emblems/<slug>.png. */
export const emblemSrc = (fid: string) => EMBLEMS[fid] || `/emblems/${slug(fid)}.png`;
export const emblem = (fid: string, size = 22) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img className="emblem" src={emblemSrc(fid)} width={size} height={size} alt="" onError={(e) => { (e.target as HTMLImageElement).style.visibility = "hidden"; }} />
);

export interface Toast { id: number; text: string; kind: "ok" | "err" }
export function useToasts() {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: Toast["kind"] = "ok") => {
    const id = ++seq.current;
    setItems((t) => [...t, { id, text, kind }]);
    setTimeout(() => setItems((t) => t.filter((x) => x.id !== id)), kind === "err" ? 6000 : 3000);
  }, []);
  return { items, push };
}
export function Toasts({ items }: { items: Toast[] }) {
  return <div className="toasts">{items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>;
}

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function Confirm({ title, body, confirm, onConfirm, onCancel }: { title: string; body: ReactNode; confirm: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Modal title={title} onClose={onCancel}>
      <p>{body}</p>
      <div className="row end">
        <button className="btn ghost" onClick={onCancel}>Cancel</button>
        <button className="btn primary" onClick={onConfirm} autoFocus>{confirm}</button>
      </div>
    </Modal>
  );
}

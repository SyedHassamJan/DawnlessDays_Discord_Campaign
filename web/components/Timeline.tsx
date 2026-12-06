"use client";
import { useEffect, useRef, useState } from "react";
import type { GameState } from "@tdd/rules";
import { listFrames, loadFrame, type Frame } from "@/lib/timeline";

/** Turn-map timeline: step or play through every finished season; the last stop is the live map. */
export default function Timeline({ live, onShow, onClose }: { live: GameState; onShow: (s: GameState | null, label?: string) => void; onClose: () => void }) {
  const [frames, setFrames] = useState<Frame[] | null>(null);
  const [i, setI] = useState(0); // frames.length = live
  const [playing, setPlaying] = useState(false);
  const [err, setErr] = useState("");
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    listFrames().then((f) => { setFrames(f); setI(Math.max(0, f.length - 1)); }).catch(() => setErr("Could not load the timeline."));
  }, []);

  useEffect(() => {
    if (!frames) return;
    if (i >= frames.length) { onShow(null); return; }
    let stale = false;
    loadFrame(frames[i], liveRef.current)
      .then((s) => { if (!stale) onShow(s, `${frames[i].label} · turn ${frames[i].turn}`); })
      .catch((e) => setErr((e as Error).message));
    return () => { stale = true; };
  }, [frames, i, onShow]);

  useEffect(() => {
    if (!playing || !frames) return;
    if (i >= frames.length) { setPlaying(false); return; }
    const t = setTimeout(() => setI((x) => x + 1), 1600);
    return () => clearTimeout(t);
  }, [playing, i, frames]);

  if (err) return <div className="timeline"><span className="error">{err}</span><button className="btn sm" onClick={onClose}>Close</button></div>;
  if (!frames) return <div className="timeline"><span className="dim">Loading the timeline…</span></div>;
  const n = frames.length;
  const f = frames[i];
  return (
    <div className="timeline" role="group" aria-label="Turn-map timeline">
      <button className="btn sm" disabled={i === 0} onClick={() => { setPlaying(false); setI(0); }} title="First season">⏮</button>
      <button className="btn sm" disabled={i === 0} onClick={() => { setPlaying(false); setI(i - 1); }} title="Previous season">◀</button>
      <button className="btn sm" onClick={() => { if (i >= n) setI(0); setPlaying(!playing); }}>{playing ? "⏸ Pause" : "▶ Play"}</button>
      <button className="btn sm" disabled={i >= n} onClick={() => { setPlaying(false); setI(i + 1); }} title="Next season">▶</button>
      <input type="range" min={0} max={n} value={i} onChange={(e) => { setPlaying(false); setI(+e.target.value); }} />
      <div className="tl-label">
        {f ? <><b>End of {f.label}</b> <span className="dim">· turn {f.turn}{f.source === "legacy" ? " · old campaign: borders and hosts" : ""}</span></> : <b>Now — live map</b>}
      </div>
      <button className="btn sm" disabled={i >= n} onClick={() => { setPlaying(false); setI(n); }}>Live</button>
      <button className="btn sm ghost" onClick={onClose} aria-label="Close timeline">✕</button>
    </div>
  );
}

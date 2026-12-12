"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fac, incomeOf, loadContent, playerFactions, reachableFrom, upkeepOf, type Action, type GameState } from "@tdd/rules";
import { useCampaign } from "@/lib/useCampaign";
import { installSounds, play, setSound, soundOn } from "@/lib/sound";
import MapView, { type MapMode } from "./MapView";
import ProvincePanel from "./ProvincePanel";
import GmPanel from "./GmPanel";
import LoginDialog from "./LoginDialog";
import LogPanel from "./LogPanel";
import Workshop from "./Workshop";
import Timeline from "./Timeline";
import ZealDialog from "./ZealDialog";
import SendMoneyDialog from "./SendMoneyDialog";
import Codex from "./Codex";
import ArmyBar from "./ArmyBar";
import RealmLedger from "./RealmLedger";
import { Confirm, emblem, fmt, Toasts, useToasts } from "./ui";

export default function Game() {
  const c = useCampaign();
  const { state, you } = c;
  // The GM's units, buildings, emblems and economy numbers: fold them into the rule tables before anything reads them.
  if (state) loadContent(state.content);
  const toasts = useToasts();
  const [mode, setMode] = useState<MapMode>("political");
  const [selected, setSelected] = useState<string | null>(null);
  const [ordering, setOrdering] = useState<string | null>(null); // army id awaiting a destination
  const [teleport, setTeleport] = useState(false); // GM only: the destination is reached at once, no march order
  // Pressing the same button again (or Escape) closes the choose-a-destination mode.
  const orderRef = useRef<{ id: string | null; tp: boolean }>({ id: null, tp: false });
  orderRef.current = { id: ordering, tp: teleport };
  const startOrder = useCallback((id: string, tp = false) => {
    if (orderRef.current.id === id && orderRef.current.tp === tp) { setOrdering(null); return; }
    setTeleport(tp); setOrdering(id);
  }, []);
  useEffect(() => {
    if (!ordering) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOrdering(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ordering]);
  const activeOrder = ordering ? { id: ordering, teleport } : null;
  const [armySel, setArmySel] = useState<string | null>(null); // host picked on the map: its unit cards show
  const [panel, setPanelTab] = useState<"province" | "gm" | "log">("log");
  // The side panel slides in over the map when something opens it, and out again with ✕ (or Escape).
  const [sideOpen, setSideOpen] = useState(false);
  const setPanel = useCallback((t: "province" | "gm" | "log") => { setPanelTab(t); setSideOpen(true); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target as HTMLElement)?.closest?.("input, select, textarea, .mask")) setSideOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [login, setLogin] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [workshop, setWorkshop] = useState(false);
  const [zeal, setZeal] = useState(false);
  const [sendMoney, setSendMoney] = useState(false);
  const [timeline, setTimeline] = useState(false);
  const [codex, setCodex] = useState(false);
  // Title screen: shown once per browser tab until the visitor enters.
  const [entered, setEntered] = useState(false);
  useEffect(() => { if (sessionStorage.getItem("tdd-entered")) setEntered(true); }, []);
  const [sound, setSoundState] = useState(true);
  useEffect(() => { setSoundState(soundOn()); return installSounds(); }, []);
  const enter = () => { sessionStorage.setItem("tdd-entered", "1"); setEntered(true); };
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [find, setFind] = useState("");
  const [hit, setHit] = useState(0);
  const [brush, setBrush] = useState<string | null>(null); // GM paint brush: a realm id, "" = no one, null = off
  const [history, setHistory] = useState<{ s: GameState; label: string } | null>(null);
  const showFrame = useCallback((s: GameState | null, label?: string) => setHistory(s ? { s, label: label || "" } : null), []);
  const closeTimeline = useCallback(() => { setTimeline(false); setHistory(null); }, []);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get("login") === "failed") toasts.push("Discord login failed — try again.", "err");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tell a realm at once when another realm sends it money (the chronicle line is private to the two realms).
  const seenLog = useRef<number | null>(null);
  useEffect(() => {
    const top = c.log[0]?.id;
    if (top === undefined) return;
    if (seenLog.current !== null && you.role === "player")
      for (const e of c.log) {
        if (e.id <= seenLog.current) break;
        if (e.only === you.faction && e.txt.includes(" sent you ")) toasts.push(`💰 ${e.txt}`);
      }
    seenLog.current = Math.max(seenLog.current ?? 0, top);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.log]);

  const act = useCallback(async (a: Action, ok?: string) => {
    try { await c.act(a); if (ok) toasts.push(ok); return true; }
    catch (e) { toasts.push((e as Error).message, "err"); return false; }
  }, [c, toasts]);

  const orderingArmy = state && ordering ? state.armies.find((a) => a.id === ordering) : undefined;
  const reach = useMemo(() => {
    if (!state || !orderingArmy || history || teleport) return null;
    const r = reachableFrom(state, orderingArmy.at, state.allowance, orderingArmy.faction);
    return new Set(Object.keys(r.dist).filter((id) => id !== orderingArmy.at));
  }, [state, orderingArmy, history, teleport]);

  const onPick = useCallback((id: string | null) => {
    if (id) play("click"); // the map is a canvas, not a button: sound it here
    if (brush !== null && you.role === "gm" && !history) {
      const p = id && state?.provinces.find((x) => x.id === id);
      if (!p) return;
      if (brush && p.owner && p.owner !== brush) {
        // Land held by another realm: first click = occupied (stripes), second click = annexed (solid colour).
        if (p.occ?.by === brush) act({ type: "gm.claim", province: p.id, faction: brush, mode: "annex" }, `${p.name} annexed`);
        else act({ type: "gm.claim", province: p.id, faction: brush, mode: "occupy" }, `${p.name} occupied — click again to annex`);
      } else if (brush && p.owner === brush && p.occ) {
        act({ type: "gm.claim", province: p.id, faction: null, mode: "clear" }, `Occupation of ${p.name} lifted`);
      } else if ((p.owner || "") !== brush) act({ type: "gm.editProvince", province: p.id, patch: { owner: brush || null } });
      return;
    }
    if (history) { setSelected(id); if (id) setPanel("province"); return; }
    if (orderingArmy && teleport && you.role === "gm" && id) {
      if (id !== orderingArmy.at) act({ type: "gm.moveArmy", army: orderingArmy.id, to: id }, `${orderingArmy.name} teleported to ${state?.provinces.find((p) => p.id === id)?.name || id}`);
      setOrdering(null);
      return;
    }
    if (orderingArmy && id && reach?.has(id)) {
      act({ type: "setOrder", army: orderingArmy.id, to: id }, `${orderingArmy.name} will march to ${id}`);
      setOrdering(null);
      return;
    }
    setOrdering(null);
    setArmySel(null);
    setSelected(id);
    if (id) setPanel("province");
    else setSideOpen(false); // a click on the sea puts the panel away
  }, [orderingArmy, reach, you.role, act, history, brush, state]);

  /** A host badge was clicked: show only that host's unit cards (the side panel stays as it is; click again to close them).
   *  While painting or ordering, it counts as a click on its province. */
  const onPickArmy = useCallback((armyId: string) => {
    const a = (history?.s || state)?.armies.find((x) => x.id === armyId);
    if (!a) return;
    if (orderingArmy || (brush !== null && you.role === "gm" && !history)) { onPick(a.at); return; }
    play("click");
    setArmySel((cur) => (cur === a.id ? null : a.id));
  }, [history, state, orderingArmy, brush, you.role, onPick]);

  const matches = useMemo(() => {
    const q = find.trim().toLowerCase();
    if (!state || !q) return [];
    return state.provinces.filter((p) => p.playable && (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q) || (p.owner || "").toLowerCase().includes(q)))
      .sort((a, b) => +!a.name.toLowerCase().startsWith(q) - +!b.name.toLowerCase().startsWith(q) || a.name.localeCompare(b.name)).slice(0, 12);
  }, [find, state]);
  const goTo = (id: string) => { setSelected(id); setPanel("province"); setFocus((f) => ({ id, n: (f?.n || 0) + 1 })); setFind(""); setHit(0); };

  if (!state || !entered) {
    const who = you.role === "gm" ? "the Game Master" : you.role === "player" ? (state && fac(state, you.faction)?.name) || you.faction : null;
    return (
      <div className="splash">
        <h1 className="splash-in">Age of Men</h1>
        {state
          ? <p className="sub splash-in">{state.season} {state.year} · the {ordinal(state.turn)} season of the war</p>
          : <p>{c.status === "unavailable" ? "The campaign has not been set up yet. The GM must log in and import it." : c.status === "closed" ? "Reconnecting…" : "Connecting…"}</p>}
        <div className="row splash-in">
          {you.role === "spectator" ? (<>
            <button className="btn enter" onClick={() => { sessionStorage.setItem("tdd-entered", "1"); setLogin(true); }}>Log in to your realm</button>
            {state && <button className="btn enter alt" onClick={enter}>Watch as a visitor</button>}
          </>) : state && <button className="btn enter" onClick={enter}>Enter as {who}</button>}
        </div>
        {login && <LoginDialog onClose={() => setLogin(false)} factions={state?.factions || []} />}
        {!state && you.role === "gm" && <GmPanel c={c} act={act} toast={toasts.push} />}
        <Toasts items={toasts.items} />
      </div>
    );
  }

  const me = you.role === "player" ? fac(state, you.faction) : undefined;
  const players = playerFactions(state);
  const ready = state.ready.filter((f) => players.includes(f));
  const iAmReady = !!me && state.ready.includes(me.id);
  const income = me ? incomeOf(state, me.id).total : 0;
  const upkeep = me ? upkeepOf(state, me.id).total : 0;
  const shown = history?.s || state;
  const pickedArmy = armySel ? shown.armies.find((a) => a.id === armySel) : undefined;
  /** Mirrors the server's check (and ProvincePanel's): the GM always, a player for their own realm while orders are open. */
  const canOrder = (fid: string) => !history && (you.role === "gm" || (state.phase === "orders" && !!me && fid === me.id && !iAmReady));

  return (
    <div className="app">
      <header className="top">
        <div className="brand">Age of Men</div>
        <div className="clock">
          <b>{state.season} {state.year}</b> · turn {state.turn}
          <span className={`phase ${state.phase}`}>{state.phase === "orders" ? `Orders · ${ready.length}/${players.length} ready` : "GM review"}</span>
          {state.deadline && state.phase === "orders" && <span className="dim"> · resolves {new Date(state.deadline).toLocaleString()}</span>}
        </div>
        {me && (
          <div className="realm">
            {emblem(me.id)} <b style={{ color: me.color }}>{me.name}</b>
            <span title="Treasury">◈ {fmt(me.treasury)}</span>
            <span title="Income − upkeep per season" className={income - upkeep < 0 ? "neg" : "pos"}>{income - upkeep >= 0 ? "+" : ""}{fmt(income - upkeep)}</span>
            <button className="btn sm" title="Send castas to another realm" onClick={() => setSendMoney(true)}>💰 Send</button>
            <button className="btn sm zeal-btn" title="Spend Influence" onClick={() => setZeal(true)}>✦ {me.zeal}</button>
            {state.phase === "orders" && !iAmReady && <button className="btn primary" onClick={() => setConfirmEnd(true)}>End turn</button>}
            {state.phase === "orders" && iAmReady && <span className="badge">Orders sent — waiting for {players.length - ready.length} realm{players.length - ready.length === 1 ? "" : "s"}</span>}
            {state.phase === "review" && <span className="badge">Awaiting GM review</span>}
          </div>
        )}
        <div className="spacer" />
        <div className="search">
          <input type="search" placeholder="Find a province…" value={find} aria-label="Find a province"
            onChange={(e) => { setFind(e.target.value); setHit(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setHit((h) => Math.min(h + 1, matches.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setHit((h) => Math.max(h - 1, 0)); }
              else if (e.key === "Enter" && matches[hit]) goTo(matches[hit].id);
              else if (e.key === "Escape") setFind("");
            }} />
          {matches.length > 0 && (
            <ul>{matches.map((p, i) => (
              <li key={p.id} className={i === hit ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); play("click"); goTo(p.id); }}>
                {p.name} <span className="dim small">{p.owner || "unclaimed"}</span>
              </li>
            ))}</ul>
          )}
        </div>
        <button className={`btn sm ${sideOpen && panel === "log" ? "on" : ""}`}
          onClick={() => (sideOpen && panel === "log" ? setSideOpen(false) : setPanel("log"))}>📖 Chronicle</button>
        <button className="btn sm" onClick={() => setCodex(true)}>📜 Codex</button>
        <div className="modes">
          {(["political", "settlement", "terrain"] as MapMode[]).map((m) => (
            <button key={m} className={`btn sm ${mode === m ? "on" : ""}`} onClick={() => setMode(m)}>{m}</button>
          ))}
        </div>
        <button className={`btn sm ${timeline ? "on" : ""}`} onClick={() => (timeline ? closeTimeline() : setTimeline(true))}>⏱ Timeline</button>
        {you.role === "gm" && (
          <select className={`btn sm brush ${brush !== null ? "on" : ""}`} title="Paint brush: click a province to give it to a realm. On land another realm holds: click once to occupy (stripes), again to annex" value={brush ?? "__off"}
            onChange={(e) => { setOrdering(null); setBrush(e.target.value === "__off" ? null : e.target.value); }}>
            <option value="__off">🖌 Paint: off</option>
            <option value="">🖌 no one (unclaimed)</option>
            {state.factions.map((f) => <option key={f.id} value={f.id}>🖌 {f.name}</option>)}
          </select>
        )}
        {you.role === "gm" && <button className="btn sm" onClick={() => setWorkshop(true)}>⚒ Workshop</button>}
        <button className="btn sm ghost" title={sound ? "Mute interface sounds" : "Turn interface sounds on"} aria-pressed={sound}
          onClick={() => { setSound(!sound); setSoundState(!sound); }}>{sound ? "🔊" : "🔇"}</button>
        <span className={`dot ${c.status}`} title={`${c.status} · online: ${c.online.map((o) => o.name).join(", ")}`} />
        {you.role === "spectator" ? (
          <button className="btn" onClick={() => setLogin(true)}>Log in</button>
        ) : (
          <button className="btn sm ghost" onClick={async () => { await fetch("/auth/logout", { method: "POST" }); location.reload(); }}>
            {you.role === "gm" ? "GM · log out" : "Log out"}
          </button>
        )}
      </header>

      <main className={`body ${sideOpen ? "side-open" : ""}`}>
        <MapView state={shown} mode={mode} selected={selected} reach={reach} onPick={onPick} focus={focus}
          selectedArmy={pickedArmy?.id ?? null} onPickArmy={onPickArmy}>
          <RealmLedger state={shown} me={me?.id} onGo={goTo} />
          {pickedArmy && (
            <ArmyBar state={shown} army={pickedArmy} can={canOrder(pickedArmy.faction)} gm={you.role === "gm"} act={act}
              onOrder={startOrder} ordering={activeOrder} onClose={() => setArmySel(null)} />
          )}
        </MapView>
        {brush !== null && you.role === "gm" && !history && (
          <div className="banner">Painting: click provinces to give them to <b>{brush ? fac(state, brush)?.name || brush : "no one"}</b>{brush ? " — enemy land: 1st click occupies, 2nd annexes" : ""}
            <button className="btn sm" onClick={() => setBrush(null)}>Done</button></div>
        )}
        {history && <div className="banner history">Viewing the past: <b>{history.label}</b> <button className="btn sm" onClick={closeTimeline}>Back to live</button></div>}
        {timeline && <Timeline live={state} onShow={showFrame} onClose={closeTimeline} />}
        {orderingArmy && (
          <div className="banner">
            {teleport ? "⚡ Teleport (instant, no turn): click any province for " : "Choose where "}
            <b>{orderingArmy.name}</b> {teleport ? "" : "marches (highlighted = in reach)"}
            <button className="btn sm" onClick={() => setOrdering(null)}>Cancel</button>
          </div>
        )}
        <aside className={`side ${sideOpen ? "open" : ""}`} inert={!sideOpen}>
          <nav className="tabs">
            <button className={panel === "province" ? "on" : ""} onClick={() => setPanel("province")}>Province</button>
            <button className={panel === "log" ? "on" : ""} onClick={() => setPanel("log")}>Chronicle</button>
            {you.role === "gm" && <button className={panel === "gm" ? "on" : ""} onClick={() => setPanel("gm")}>GM</button>}
            <button className="side-close" onClick={() => setSideOpen(false)} aria-label="Close panel" title="Close (Esc)">✕</button>
          </nav>
          <div className="pane">
            {panel === "province" && (selected
              ? <ProvincePanel state={shown} you={history ? { role: "spectator" } : you} id={selected} act={act} onOrder={startOrder} ordering={activeOrder}
                  armySel={pickedArmy?.id} onSelectArmy={(id) => setArmySel((cur) => (cur === id ? null : id))} />
              : <p className="dim">Click a province on the map.</p>)}
            {panel === "log" && <LogPanel log={c.log} more={c.loadOlderLog} />}
            {panel === "gm" && you.role === "gm" && <GmPanel c={c} act={act} toast={toasts.push} />}
          </div>
        </aside>
      </main>

      {login && <LoginDialog onClose={() => setLogin(false)} factions={state.factions} />}
      {confirmEnd && me && (
        <Confirm
          title={`End ${me.name}'s turn?`}
          body={<>Your orders are sent and <b>locked</b>: you cannot change them until the season is resolved (only the GM can reopen your turn).
            {state.armies.some((a) => a.faction === me.id && a.order) ? "" : " You have not given any march orders."}</>}
          confirm="End turn"
          onCancel={() => setConfirmEnd(false)}
          onConfirm={async () => { setConfirmEnd(false); setOrdering(null); await act({ type: "endTurn" }, "Turn ended — orders sent."); }}
        />
      )}
      {sendMoney && me && <SendMoneyDialog state={state} me={me.id} act={act} onClose={() => setSendMoney(false)} />}
      {zeal && me && <ZealDialog state={state} me={me.id} act={act} onClose={() => setZeal(false)} />}
      {codex && <Codex state={state} you={you} act={act} onClose={() => setCodex(false)} />}
      {workshop && you.role === "gm" && <Workshop c={c} act={act} toast={toasts.push} onClose={() => setWorkshop(false)} />}
      <Toasts items={toasts.items} />
    </div>
  );
}

const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

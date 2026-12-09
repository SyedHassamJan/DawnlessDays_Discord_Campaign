"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ALL_ROSTERS, BARRACKS_UPGRADE_COST, BARRACKS_UPKEEP, BLD, CODEX, RATES, SETTLEMENT_REVENUE, SETTLEMENT_UPGRADE, TIER_NAMES, TRADE, UNIT_CLASSES,
  ZEAL_DEFAULTS, armyUpkeepFull, barracksUpkeep, baseBuilding, buildingUpkeep, isBaseBuilding, isBaseUnit, playerFactions, rosterNames, zealCap, zealGain,
  type Action, type BuildingDef, type BuildingLevel, type Faction, type GameState, type Unit, type ZealAct, type ZealRules,
} from "@tdd/rules";
import type { Campaign } from "@/lib/useCampaign";
import { makePassword, uploadImage } from "@/lib/media";
import { emblem, fmt, Modal } from "./ui";

type Act = (a: Action, ok?: string) => Promise<boolean>;
type Toast = (t: string, k?: "ok" | "err") => void;
interface Props { c: Campaign; act: Act; toast: Toast; onClose: () => void }

const TABS = { realms: "Realms", rosters: "Rosters & units", buildings: "Buildings", economy: "Economy", zeal: "Influence", players: "Players & passwords" } as const;
type Tab = keyof typeof TABS;

/** The GM's workshop: realms, rosters, buildings, economy and players, in one full-screen section. */
export default function Workshop({ c, act, toast, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("realms");
  const s = c.state;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".mask") && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [onClose]);
  if (!s) return null;
  return (
    <div className="workshop" role="dialog" aria-label="GM workshop">
      <header className="ws-head">
        <h2>GM Workshop</h2>
        <nav className="ws-tabs">
          {(Object.keys(TABS) as Tab[]).map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{TABS[t]}</button>)}
        </nav>
        <span className="spacer" />
        <button className="btn" onClick={onClose}>Back to the map ✕</button>
      </header>
      <div className="ws-body">
        {tab === "realms" && <RealmsTab s={s} act={act} toast={toast} />}
        {tab === "rosters" && <RostersTab s={s} act={act} toast={toast} />}
        {tab === "buildings" && <BuildingsTab s={s} act={act} />}
        {tab === "economy" && <EconomyTab s={s} act={act} />}
        {tab === "zeal" && <ZealTab s={s} act={act} />}
        {tab === "players" && <PlayersTab c={c} s={s} toast={toast} />}
      </div>
    </div>
  );
}

/* ---------------- shared bits ---------------- */
function ImagePicker({ url, max, onChange, toast, label, size = 64 }: { url?: string; max: number; onChange: (u: string | null) => void; toast: Toast; label: string; size?: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="img-pick">
      <div className="img-box" style={{ width: size, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt="" /> : <span className="dim small">none</span>}
      </div>
      <div className="stack">
        <label className={`btn sm ${busy ? "disabled" : ""}`}>
          {busy ? "Uploading…" : `Upload ${label}…`}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden disabled={busy} onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setBusy(true);
            try { onChange(await uploadImage(file, max)); } catch (err) { toast((err as Error).message, "err"); }
            setBusy(false);
          }} />
        </label>
        {url && <button className="btn xs ghost" onClick={() => onChange(null)}>Remove</button>}
      </div>
    </div>
  );
}
const rosterOf = (fid: string) => CODEX.rosterOf[fid] || fid;
const Field = ({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) => (
  <label className={`field ${wide ? "wide" : ""}`}><span>{label}</span>{children}</label>
);

/* ---------------- Realms ---------------- */
function RealmsTab({ s, act, toast }: { s: GameState; act: Act; toast: Toast }) {
  const [sel, setSel] = useState<string | "new">(s.factions[0]?.id || "new");
  const sorted = [...s.factions].sort((a, b) => Number(a.npc) - Number(b.npc) || a.name.localeCompare(b.name));
  const f = sel === "new" ? undefined : s.factions.find((x) => x.id === sel);
  return (
    <div className="ws-split">
      <div className="ws-list">
        <button className="btn primary block" onClick={() => setSel("new")}>+ New realm</button>
        {sorted.map((x) => (
          <button key={x.id} className={`ws-item ${sel === x.id ? "on" : ""}`} onClick={() => setSel(x.id)}>
            {emblem(x.id, 22)} <i className="swatch" style={{ background: x.color }} /><span>{x.name}</span>
            <span className="spacer" />
            <span className={`pill ${x.npc ? "ai" : "human"}`}>{x.npc ? "AI" : "Human"}</span>
          </button>
        ))}
      </div>
      <div className="ws-main">
        {sel === "new" || !f
          ? <RealmForm key="new" s={s} act={act} toast={toast} onDone={(id) => setSel(id)} />
          : <RealmForm key={f.id} s={s} f={f} act={act} toast={toast} onDone={() => {}} onDeleted={() => setSel("new")} />}
      </div>
    </div>
  );
}

function RealmForm({ s, f, act, toast, onDone, onDeleted }: { s: GameState; f?: Faction; act: Act; toast: Toast; onDone: (id: string) => void; onDeleted?: () => void }) {
  const [name, setName] = useState(f?.name || "");
  const [color, setColor] = useState(f?.color || "#8a6d3b");
  const [npc, setNpc] = useState(f?.npc ?? false);
  const [treasury, setTreasury] = useState(f?.treasury ?? 5000);
  const [emb, setEmb] = useState<string | null>(f ? s.content?.emblems?.[f.id] || null : null);
  const [rosterMode, setRosterMode] = useState<"own" | "existing" | "all">(
    !f ? "own" : rosterOf(f.id) === ALL_ROSTERS ? "all" : rosterOf(f.id) !== f.id ? "existing" : "own");
  const [roster, setRoster] = useState(f && rosterOf(f.id) !== ALL_ROSTERS ? rosterOf(f.id) : "");
  const rosters = rosterNames(s.factions.map((x) => x.id));
  const id = f?.id || name.trim();
  const chosenRoster = rosterMode === "own" ? id : rosterMode === "all" ? ALL_ROSTERS : roster;
  const units = rosterMode === "all" ? CODEX.units.length : CODEX.units.filter((u) => u.faction === chosenRoster).length;
  const lands = f ? s.provinces.filter((p) => p.owner === f.id).length : 0;
  const hosts = f ? s.armies.filter((a) => a.faction === f.id).length : 0;

  const save = async () => {
    if (!f) {
      const ok = await act({
        type: "gm.createFaction", id, name: name.trim(), color, npc, treasury,
        ...(rosterMode === "all" ? { roster: ALL_ROSTERS } : rosterMode === "existing" && roster ? { roster } : {}), ...(emb ? { emblem: emb } : {}),
      }, `${name.trim()} created`);
      if (ok) onDone(id);
      return;
    }
    await act({
      type: "gm.editFaction", faction: f.id,
      patch: { name: name.trim(), color, npc, treasury, roster: rosterMode === "own" ? null : rosterMode === "all" ? ALL_ROSTERS : roster || null, emblem: emb },
    }, "Saved");
  };

  return (
    <div className="ws-form">
      <h3>{f ? `Edit ${f.name}` : "Create a realm"}</h3>
      <div className="form-grid">
        <Field label="Name">
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Orocarni" />
        </Field>
        <Field label="Colour on the map"><input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></Field>
        <Field label="Treasury (castas)"><input type="number" min={0} value={treasury} onChange={(e) => setTreasury(Math.max(0, Math.round(+e.target.value)))} /></Field>
        <Field label="Who plays it" wide>
          <div className="seg">
            <button className={!npc ? "on" : ""} onClick={() => setNpc(false)}>👤 Human — a player logs in</button>
            <button className={npc ? "on" : ""} onClick={() => setNpc(true)}>⚙ AI — the GM runs it</button>
          </div>
          <span className="hint">{npc
            ? "AI realms (rebels, raiders, event armies) are hidden from the login list and never need to end a turn."
            : "Human realms appear in “Choose your realm” once you give them a password (Players & passwords)."}</span>
        </Field>
        <Field label="Emblem" wide>
          <ImagePicker url={emb || undefined} max={128} label="emblem" onChange={setEmb} toast={toast} />
        </Field>
        <Field label="Recruits from" wide>
          <div className="seg">
            <button className={rosterMode === "own" ? "on" : ""} onClick={() => setRosterMode("own")}>Its own roster</button>
            <button className={rosterMode === "existing" ? "on" : ""} onClick={() => setRosterMode("existing")}>Another realm&apos;s roster</button>
            <button className={rosterMode === "all" ? "on" : ""} onClick={() => setRosterMode("all")}>Every roster</button>
          </div>
          {rosterMode === "existing" && (
            <select value={roster} onChange={(e) => setRoster(e.target.value)}>
              <option value="">Choose a roster…</option>
              {rosters.map((r) => <option key={r} value={r}>{r} ({CODEX.units.filter((u) => u.faction === r).length} units)</option>)}
            </select>
          )}
          <span className="hint">
            {rosterMode === "all"
              ? <>Every roster: all {units} units in the game, and any you add later, count as its own. </>
              : chosenRoster ? <>Roster <b>{chosenRoster}</b>: {units} unit{units === 1 ? "" : "s"}. </> : null}
            {rosterMode === "own" && "Add its units under Rosters & units after saving."}
          </span>
        </Field>
      </div>
      <div className="row">
        <button className="btn primary" disabled={!name.trim() || (rosterMode === "existing" && !roster)} onClick={save}>{f ? "Save changes" : "Create realm"}</button>
        {f && (
          <button className="btn danger" title={lands || hosts ? "Give away its provinces and hosts first" : ""} disabled={!!(lands || hosts)}
            onClick={async () => confirm(`Delete ${f.name}? This cannot be undone except with Undo.`) && (await act({ type: "gm.deleteFaction", faction: f.id }, `${f.name} deleted`)) && onDeleted?.()}>
            Delete realm
          </button>
        )}
      </div>
      {f && <p className="hint">{lands} province(s), {hosts} host(s). Give it land with a province&apos;s GM tools (owner), and hosts with “raise host”.</p>}
    </div>
  );
}

/* ---------------- Rosters & units ---------------- */
function RostersTab({ s, act, toast }: { s: GameState; act: Act; toast: Toast }) {
  const rosters = rosterNames(s.factions.map((f) => f.id));
  const [roster, setRoster] = useState(rosters[0] || "");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Unit | "new" | null>(null);
  const content = s.content;
  const units = useMemo(
    () => CODEX.units.filter((u) => (q ? u.name.toLowerCase().includes(q.toLowerCase()) : u.faction === roster || (u.rosters || []).includes(roster)))
      .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name)),
    // CODEX changes with s.content
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roster, q, content],
  );
  const usedBy = s.factions.filter((f) => rosterOf(f.id) === roster);
  const inUse = (k: string) => s.armies.reduce((t, a) => t + (a.units?.filter((x) => x === k).length || 0), 0);
  const paid = 1 - RATES.upkeepDiscount;

  return (
    <div className="ws-split">
      <div className="ws-list">
        <input placeholder="Search all units…" value={q} onChange={(e) => setQ(e.target.value)} />
        {rosters.map((r) => (
          <button key={r} className={`ws-item ${!q && roster === r ? "on" : ""}`} onClick={() => { setRoster(r); setQ(""); }}>
            <span>{r}</span><span className="spacer" /><span className="dim small">{CODEX.units.filter((u) => u.faction === r).length}</span>
          </button>
        ))}
      </div>
      <div className="ws-main">
        <div className="row wrap">
          <h3 className="grow">{q ? `Units matching “${q}”` : `${roster} roster`}</h3>
          <button className="btn primary" onClick={() => setEditing("new")}>+ New unit</button>
        </div>
        {!q && <p className="hint">Used by: {usedBy.length ? usedBy.map((f) => f.name).join(", ") : "no realm yet"}. Shared units from other rosters are marked “shared”.</p>}
        <table className="units ws-table">
          <thead><tr><th /><th>Unit</th><th>Tier</th><th>Type</th><th>Men</th><th>Cost</th><th>Upkeep (paid)</th><th>In service</th><th /></tr></thead>
          <tbody>
            {units.map((u) => {
              const edited = !!content?.units?.[u.key];
              const base = isBaseUnit(u.key);
              const n = inUse(u.key);
              return (
                <tr key={u.key}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <td className="thumb">{u.img ? <img src={u.img} alt="" /> : null}</td>
                  <td>
                    {u.name}{u.mounted ? " 🐎" : ""}{u.missile ? " 🏹" : ""}
                    {u.faction !== roster && !q && <span className="pill">shared · {u.faction}</span>}
                    {q && <span className="pill">{u.faction}</span>}
                    {edited && <span className="pill gold">{base ? "edited" : "new"}</span>}
                    {u.general && <span className="pill human" title="Can be raised at any Barracks level">general</span>}
                    {u.recruitable === false && <span className="pill ai" title="Only the GM can raise it">GM only</span>}
                  </td>
                  <td>{u.tier}</td><td className="dim small">{UNIT_CLASSES[u.class] || u.class}</td><td>{u.men}</td>
                  <td>{fmt(u.cost)}</td><td>{fmt(u.upkeep)} <span className="dim">({fmt(u.upkeep * paid)})</span></td>
                  <td>{n || ""}</td>
                  <td className="nowrap">
                    <button className="btn xs" onClick={() => setEditing(u)}>Edit</button>
                    {base && edited && <button className="btn xs ghost" onClick={() => confirm(`Restore the original ${u.name}?`) && act({ type: "gm.resetContent", kind: "unit", key: u.key }, "Restored")}>Reset</button>}
                    <button className="btn xs danger" disabled={n > 0} title={n ? "Still serving in hosts" : "Remove from the roster"}
                      onClick={() => confirm(`Remove ${u.name} from the ${u.faction} roster?`) && act({ type: "gm.removeUnit", key: u.key }, "Removed")}>✕</button>
                  </td>
                </tr>
              );
            })}
            {!units.length && <tr><td colSpan={9} className="dim">No units yet. Add the first with “+ New unit”.</td></tr>}
          </tbody>
        </table>
        {content?.removedUnits?.length ? (
          <>
            <h4>Removed built-in units</h4>
            <div className="row wrap">{content.removedUnits.map((k) => (
              <button key={k} className="btn xs ghost" onClick={() => act({ type: "gm.resetContent", kind: "unit", key: k }, "Restored")}>↺ {k}</button>
            ))}</div>
          </>
        ) : null}
      </div>
      {editing && (
        <UnitForm unit={editing === "new" ? undefined : editing} roster={roster} rosters={rosters} act={act} toast={toast} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function UnitForm({ unit, roster, rosters, act, toast, onClose }: { unit?: Unit; roster: string; rosters: string[]; act: Act; toast: Toast; onClose: () => void }) {
  const [u, setU] = useState<Omit<Unit, "key">>(() => unit
    ? { name: unit.name, faction: unit.faction, tier: unit.tier, cost: unit.cost, upkeep: unit.upkeep, men: unit.men, class: unit.class, missile: unit.missile, mounted: unit.mounted, rosters: unit.rosters || [], img: unit.img, general: !!unit.general, recruitable: unit.recruitable !== false }
    : { name: "", faction: roster, tier: 1, cost: 500, upkeep: 250, men: 120, class: "inf_mel", missile: false, mounted: false, rosters: [], img: undefined, general: false, recruitable: true });
  const set = <K extends keyof Omit<Unit, "key">>(k: K, v: Omit<Unit, "key">[K]) => setU((x) => ({ ...x, [k]: v }));
  const num = (k: "tier" | "cost" | "upkeep" | "men", min: number, max: number) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(k, Math.max(min, Math.min(max, Math.round(+e.target.value || 0))));
  const save = async () => {
    const { img, rosters: shared, general, recruitable, ...rest } = u;
    const ok = await act({
      type: "gm.saveUnit", ...(unit ? { key: unit.key } : {}),
      unit: { ...rest, ...(img ? { img } : {}), ...(shared?.length ? { rosters: shared } : {}), ...(general ? { general: true } : {}), ...(recruitable === false ? { recruitable: false } : {}) },
    },
      unit ? `${u.name} saved` : `${u.name} added to ${u.faction}`);
    if (ok) onClose();
  };
  return (
    <Modal title={unit ? `Edit ${unit.name}` : "New unit"} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Name"><input value={u.name} maxLength={60} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
        <Field label="Roster">
          <input list="ws-rosters" value={u.faction} maxLength={40} onChange={(e) => set("faction", e.target.value)} />
          <datalist id="ws-rosters">{rosters.map((r) => <option key={r} value={r} />)}</datalist>
        </Field>
        <Field label="Tier (Barracks level needed)"><input type="number" min={1} max={5} value={u.tier} onChange={num("tier", 1, 5)} /></Field>
        <Field label="Type">
          <select value={u.class} onChange={(e) => {
            const c = e.target.value;
            // the type sets the 🏹 / 🐎 marks; artillery and commanders keep what was chosen
            const marks: Record<string, [boolean, boolean]> = { inf_mel: [false, false], inf_spr: [false, false], inf_pik: [false, false], inf_mis: [true, false], cav_shk: [false, true], cav_mis: [true, true] };
            setU((x) => ({ ...x, class: c, ...(marks[c] ? { missile: marks[c][0], mounted: marks[c][1] } : {}) }));
          }}>
            {Object.entries(UNIT_CLASSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Men per regiment"><input type="number" min={1} max={10000} value={u.men} onChange={num("men", 1, 10000)} /></Field>
        <Field label="Recruitment cost"><input type="number" min={0} value={u.cost} onChange={num("cost", 0, 1_000_000)} /></Field>
        <Field label="Upkeep per season (nominal)">
          <div className="row">
            <input type="number" min={0} step={0.5} value={u.upkeep} onChange={(e) => set("upkeep", Math.max(0, Math.min(1_000_000, Math.round((+e.target.value || 0) * 2) / 2)))} />
            <button className="btn xs ghost" title="Built-in units use half their cost" onClick={() => set("upkeep", Math.round(u.cost / 2))}>½ cost</button>
          </div>
          <span className="hint">Realms pay {Math.round((1 - RATES.upkeepDiscount) * 100)}% of this: {fmt(u.upkeep * (1 - RATES.upkeepDiscount))}.</span>
        </Field>
        <Field label="Recruitment" wide>
          <label className="row"><input type="checkbox" checked={u.recruitable !== false} onChange={(e) => set("recruitable", e.target.checked)} />
            Players may recruit it <span className="dim small">(off: only you can put it in a host)</span></label>
          <label className="row"><input type="checkbox" checked={!!u.general} onChange={(e) => set("general", e.target.checked)} />
            General: can be raised at <b>any</b> Barracks level <span className="dim small">(e.g. a Tier 4 commander from Barracks I)</span></label>
        </Field>
        <Field label="Traits">
          <div className="row">
            <label className="row"><input type="checkbox" checked={u.mounted} onChange={(e) => set("mounted", e.target.checked)} /> mounted 🐎</label>
            <label className="row"><input type="checkbox" checked={u.missile} onChange={(e) => set("missile", e.target.checked)} /> missile 🏹</label>
          </div>
        </Field>
        <Field label="Picture" wide>
          <ImagePicker url={u.img} max={320} size={96} label="picture" toast={toast} onChange={(x) => set("img", x || undefined)} />
        </Field>
        <Field label="Also recruitable by these rosters" wide>
          <div className="checks">
            {rosters.filter((r) => r !== u.faction).map((r) => (
              <label key={r}><input type="checkbox" checked={u.rosters?.includes(r) || false}
                onChange={(e) => set("rosters", e.target.checked ? [...(u.rosters || []), r] : (u.rosters || []).filter((x) => x !== r))} /> {r}</label>
            ))}
          </div>
        </Field>
      </div>
      <div className="row end">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!u.name.trim() || !u.faction.trim()} onClick={save}>{unit ? "Save unit" : "Add unit"}</button>
      </div>
    </Modal>
  );
}

/* ---------------- Buildings ---------------- */
function defOf(key: string, s: GameState): BuildingDef {
  const custom = s.content?.buildings?.[key];
  if (custom) return structuredClone(custom);
  const t = TRADE[key];
  return { n: BLD[key].n, tip: BLD[key].tip, levels: t ? t.l.map((l) => [...l] as BuildingLevel) : [[BLD[key].cost, 0]] };
}

function BuildingsTab({ s, act }: { s: GameState; act: Act }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const keys = Object.keys(BLD).sort((a, b) => BLD[a].n.localeCompare(BLD[b].n));
  const builtCount = (k: string) => s.provinces.filter((p) => p.bld.includes(k)).length;
  return (
    <div className="ws-main full">
      <div className="row wrap">
        <h3 className="grow">Buildings</h3>
        <button className="btn primary" onClick={() => setEditing("new")}>+ New building</button>
      </div>
      <p className="hint">Revenue is earned every season by the province&apos;s owner. A building with several levels can be upgraded by its owner, paying each level&apos;s cost. To let a realm build one, open a province → GM tools → “Make building available”.</p>
      <table className="units ws-table">
        <thead><tr><th>Building</th><th>Build cost</th><th>Levels: upgrade cost · <span className="pos">+revenue</span> · <span className="neg">−upkeep</span></th><th>Built in</th><th>Notes</th><th /></tr></thead>
        <tbody>
          {keys.map((k) => {
            const d = defOf(k, s);
            const edited = !!s.content?.buildings?.[k];
            const base = isBaseBuilding(k);
            return (
              <tr key={k}>
                <td><b>{d.n}</b>{edited && <span className="pill gold">{base ? "edited" : "new"}</span>}</td>
                <td>{fmt(d.levels[0][0])}</td>
                <td className="small">{k === "barracks"
                  ? "Recruits up to its level’s tier · costs under Economy"
                  : d.levels.map((l, i) => <span key={i} className="lvl">L{i + 1}{i ? ` ${fmt(l[0])}` : ""}{l[1] ? <b className="pos"> +{fmt(l[1])}</b> : ""}{l[2] ? <b className="neg"> −{fmt(l[2])}</b> : ""}</span>)}</td>
                <td>{builtCount(k) || ""}</td>
                <td className="dim small">{d.tip}</td>
                <td className="nowrap">
                  {k !== "barracks" && <button className="btn xs" onClick={() => setEditing(k)}>Edit</button>}
                  {base && edited && <button className="btn xs ghost" onClick={() => confirm(`Restore the original ${d.n}?`) && act({ type: "gm.resetContent", kind: "building", key: k }, "Restored")}>Reset</button>}
                  {!base && <button className="btn xs danger" onClick={() => confirm(`Remove ${d.n}?`) && act({ type: "gm.removeBuilding", key: k }, "Removed")}>✕</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {editing && <BuildingForm k={editing === "new" ? undefined : editing} initial={editing === "new" ? undefined : defOf(editing, s)} act={act} onClose={() => setEditing(null)} />}
    </div>
  );
}

function BuildingForm({ k, initial, act, onClose }: { k?: string; initial?: BuildingDef; act: Act; onClose: () => void }) {
  const [b, setB] = useState<BuildingDef>(initial || { n: "", tip: "", levels: [[800, 60]] });
  const setLevel = (i: number, j: 0 | 1 | 2, v: number) => setB((x) => ({
    ...x, levels: x.levels.map((l, li) => { if (li !== i) return l; const n: [number, number, number] = [l[0], l[1], l[2] || 0]; n[j] = v; return n; }),
  }));
  const orig = k ? baseBuilding(k) : undefined;
  const save = async () => {
    const ok = await act({ type: "gm.saveBuilding", ...(k ? { key: k } : {}), building: { n: b.n.trim(), tip: b.tip?.trim() || "", levels: b.levels } }, k ? "Building saved" : `${b.n} added`);
    if (ok) onClose();
  };
  return (
    <Modal title={k ? `Edit ${initial?.n}` : "New building"} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Name"><input value={b.n} maxLength={60} onChange={(e) => setB({ ...b, n: e.target.value })} autoFocus /></Field>
        <Field label="Description (shown to the GM)"><input value={b.tip || ""} maxLength={200} onChange={(e) => setB({ ...b, tip: e.target.value })} /></Field>
      </div>
      <h4>Levels</h4>
      <table className="units">
        <thead><tr><th>Level</th><th>Cost</th><th>Revenue per season</th><th>Upkeep per season</th><th /></tr></thead>
        <tbody>
          {b.levels.map((l, i) => (
            <tr key={i}>
              <td>{i === 0 ? "1 · build" : `${i + 1} · upgrade`}</td>
              <td><input className="num" type="number" min={0} value={l[0]} onChange={(e) => setLevel(i, 0, Math.max(0, Math.round(+e.target.value || 0)))} /></td>
              <td><input className="num" type="number" min={0} value={l[1]} onChange={(e) => setLevel(i, 1, Math.max(0, Math.round(+e.target.value || 0)))} /></td>
              <td><input className="num" type="number" min={0} value={l[2] || 0} onChange={(e) => setLevel(i, 2, Math.max(0, Math.round(+e.target.value || 0)))} /></td>
              <td>{i > 0 && i === b.levels.length - 1 && <button className="btn xs ghost" onClick={() => setB({ ...b, levels: b.levels.slice(0, -1) })}>✕</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {b.levels.length < 5 && (
        <button className="btn sm" onClick={() => { const last = b.levels.at(-1)!; setB({ ...b, levels: [...b.levels, [Math.round(last[0] * 1.6), Math.round(last[1] * 1.8) || 50, Math.round((last[2] || 0) * 1.5)]] }); }}>+ Add level</button>
      )}
      <p className="hint">One level with no revenue = a plain building (e.g. Port, Road). Revenue is paid to the owner every season; upkeep is charged every season (the global upkeep slider applies to it, like armies and Barracks). Upgrades are paid by the owner and finished when you approve them.{orig ? " Use Reset in the list to go back to the original numbers." : ""}</p>
      <div className="row end">
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!b.n.trim()} onClick={save}>{k ? "Save building" : "Add building"}</button>
      </div>
    </Modal>
  );
}

/* ---------------- Economy ---------------- */
function EconomyTab({ s, act }: { s: GameState; act: Act }) {
  const cur = Math.round(RATES.upkeepDiscount * 100);
  const [disc, setDisc] = useState(cur);
  useEffect(() => setDisc(cur), [cur]);
  const owned = (fid: string) => s.provinces.filter((p) => p.playable && p.owner === fid && !p.occ);
  const nominal = (fid: string) =>
    s.armies.filter((a) => a.faction === fid).reduce((t, a) => t + armyUpkeepFull(a), 0) + owned(fid).reduce((t, p) => t + barracksUpkeep(p) + buildingUpkeep(p), 0);
  const realms = s.factions.filter((f) => nominal(f.id) > 0).sort((a, b) => nominal(b.id) - nominal(a.id));

  const [tiers, setTiers] = useState(() => [0, 1, 2, 3, 4].map((t) => ({ cost: SETTLEMENT_UPGRADE[t]?.cost ?? 0, revenue: SETTLEMENT_REVENUE[t] ?? 0 })));
  const [barracks, setBarracks] = useState(() => [1, 2, 3, 4].map((l) => ({ cost: BARRACKS_UPGRADE_COST[l] ?? 0, upkeep: BARRACKS_UPKEEP[l] ?? 0 })));
  const [applyRevenue, setApplyRevenue] = useState(true);
  const content = s.content;
  useEffect(() => {
    setTiers([0, 1, 2, 3, 4].map((t) => ({ cost: SETTLEMENT_UPGRADE[t]?.cost ?? 0, revenue: SETTLEMENT_REVENUE[t] ?? 0 })));
    setBarracks([1, 2, 3, 4].map((l) => ({ cost: BARRACKS_UPGRADE_COST[l] ?? 0, upkeep: BARRACKS_UPKEEP[l] ?? 0 })));
  }, [content]);
  const n = (v: string) => Math.max(0, Math.round(+v || 0));

  const saveTables = () => act({
    type: "gm.setEconomy", applyRevenue,
    settlementCost: Object.fromEntries([1, 2, 3, 4].map((t) => [String(t), tiers[t].cost])),
    settlementRevenue: Object.fromEntries([0, 1, 2, 3, 4].map((t) => [String(t), tiers[t].revenue])),
    barracksCost: Object.fromEntries([2, 3, 4].map((l) => [String(l), barracks[l - 1].cost])),
    barracksUpkeep: Object.fromEntries([1, 2, 3, 4].map((l) => [String(l), barracks[l - 1].upkeep])),
  }, "Economy saved");

  return (
    <div className="ws-main full econ">
      <section className="card">
        <h3>Upkeep for every realm</h3>
        <div className="row wrap">
          <input type="range" min={0} max={100} step={5} value={disc} onChange={(e) => setDisc(+e.target.value)} className="grow" />
          <span className="big">{disc}% off</span>
        </div>
        <p>Realms pay <b>{100 - disc}%</b> of nominal army, Barracks and building upkeep{disc === cur ? " (current setting)" : <> — now <b>{100 - cur}%</b></>}.</p>
        <div className="row wrap">
          <button className="btn sm" onClick={() => setDisc(0)}>Normal (pay 100%)</button>
          <button className="btn sm" onClick={() => setDisc(80)}>Campaign default (pay 20%)</button>
          <span className="spacer" />
          <button className="btn primary" disabled={disc === cur} onClick={() => confirm(`Realms will pay ${100 - disc}% upkeep from the next season. Everyone sees this in the chronicle.`) && act({ type: "gm.setEconomy", upkeepDiscount: disc }, "Upkeep changed")}>Apply to all realms</button>
        </div>
        <table className="units">
          <thead><tr><th>Realm</th><th>Nominal (armies, Barracks, buildings)</th><th>Pays now</th><th>Would pay</th><th>Change</th></tr></thead>
          <tbody>
            {realms.map((f) => {
              const nom = nominal(f.id), now = Math.round(nom * (1 - cur / 100)), next = Math.round(nom * (1 - disc / 100));
              return (
                <tr key={f.id}>
                  <td>{emblem(f.id, 16)} {f.name}</td><td>{fmt(nom)}</td><td>{fmt(now)}</td><td>{fmt(next)}</td>
                  <td className={next > now ? "neg" : next < now ? "pos" : "dim"}>{next === now ? "—" : `${next > now ? "+" : ""}${fmt(next - now)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h3>Settlements</h3>
        <table className="units">
          <thead><tr><th>Tier</th><th>Upgrade cost</th><th>Revenue per season</th></tr></thead>
          <tbody>
            {tiers.map((t, i) => (
              <tr key={i}>
                <td>{i} · {TIER_NAMES[i]}</td>
                <td>{i === 0 ? <span className="dim">starting tier</span> : <input className="num" type="number" value={t.cost} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, cost: n(e.target.value) } : x)))} />}</td>
                <td><input className="num" type="number" value={t.revenue} onChange={(e) => setTiers(tiers.map((x, j) => (j === i ? { ...x, revenue: n(e.target.value) } : x)))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>Barracks</h3>
        <table className="units">
          <thead><tr><th>Level</th><th>Upgrade cost</th><th>Upkeep (nominal)</th></tr></thead>
          <tbody>
            {barracks.map((b, i) => (
              <tr key={i}>
                <td>{i + 1} · recruits tier 1–{i + 1}</td>
                <td>{i === 0 ? <span className="dim">build cost {fmt(BLD.barracks?.cost || 0)}</span> : <input className="num" type="number" value={b.cost} onChange={(e) => setBarracks(barracks.map((x, j) => (j === i ? { ...x, cost: n(e.target.value) } : x)))} />}</td>
                <td><input className="num" type="number" value={b.upkeep} onChange={(e) => setBarracks(barracks.map((x, j) => (j === i ? { ...x, upkeep: n(e.target.value) } : x)))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="row small"><input type="checkbox" checked={applyRevenue} onChange={(e) => setApplyRevenue(e.target.checked)} /> Also update provinces still at the old standard revenue (values you set by hand stay)</label>
        <div className="row end"><button className="btn primary" onClick={saveTables}>Save settlement &amp; Barracks numbers</button></div>
      </section>
    </div>
  );
}

/* ---------------- Influence ---------------- */
const ZEAL_LABELS: Record<ZealAct, string> = {
  declareWar: "Declare war", raid: "Raid", sabotage: "Sabotage a siege", bribe: "Bribe the gates", entrench: "Entrench", crusade: "Call to war",
};
function ZealTab({ s, act }: { s: GameState; act: Act }) {
  const content = s.content;
  const fromRates = (): ZealRules => structuredClone(RATES.zeal);
  const [z, setZ] = useState<ZealRules>(fromRates);
  const [zealOf, setZealOf] = useState<Record<string, number>>({});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setZ(fromRates()); setZealOf({}); }, [content]);
  const n = (v: string, min = 0, max = 99) => Math.max(min, Math.min(max, Math.round(+v || 0)));
  const realms = [...s.factions].sort((a, b) => Number(a.npc) - Number(b.npc) || a.name.localeCompare(b.name));
  const saveRules = () => act({
    type: "gm.setZeal",
    rules: { enabled: z.enabled, perSeason: z.perSeason, perChurch: z.perChurch, max: z.max, infamy: z.infamy, costs: z.costs, gold: z.gold },
  }, "Influence rules saved");
  const saveRealms = () => act({ type: "gm.setZeal", perRealm: Object.fromEntries(s.factions.map((f) => [f.id, z.perRealm[f.id] || 0])), zealOf }, "Realm Influence saved");
  const changedRealms = Object.keys(zealOf).length > 0 || JSON.stringify(Object.entries(z.perRealm).filter(([, v]) => v)) !== JSON.stringify(Object.entries(RATES.zeal.perRealm).filter(([, v]) => v));

  return (
    <div className="ws-main full econ">
      <section className="card">
        <h3>How Influence works</h3>
        <p className="hint">Every season, when you approve it, each realm gains Influence automatically: the amount per season, plus the amount per Temple it owns, plus any bonus you give it below. A realm never banks more than the limit (each Synagogue it owns lowers that by 1). Players spend Influence themselves from the <b>✦</b> button in the top bar while orders are open.</p>
        <div className="form-grid">
          <Field label="Players may spend Influence">
            <div className="seg">
              <button className={z.enabled ? "on" : ""} onClick={() => setZ({ ...z, enabled: true })}>On</button>
              <button className={!z.enabled ? "on" : ""} onClick={() => setZ({ ...z, enabled: false })}>Suspended</button>
            </div>
          </Field>
          <Field label="Gained by every realm each season"><input type="number" min={0} max={20} value={z.perSeason} onChange={(e) => setZ({ ...z, perSeason: n(e.target.value, 0, 20) })} /></Field>
          <Field label="Extra per Temple"><input type="number" min={0} max={20} value={z.perChurch} onChange={(e) => setZ({ ...z, perChurch: n(e.target.value, 0, 20) })} /></Field>
          <Field label="Most Influence a realm can bank"><input type="number" min={0} max={99} value={z.max} onChange={(e) => setZ({ ...z, max: n(e.target.value) })} /></Field>
          <Field label="Infamy (extra cost to break a truce or betray an ally)"><input type="number" min={0} max={99} value={z.infamy} onChange={(e) => setZ({ ...z, infamy: n(e.target.value) })} /></Field>
        </div>
        <table className="units">
          <thead><tr><th>Action</th><th>Influence cost</th><th>Castas</th><th className="dim">Default</th></tr></thead>
          <tbody>
            {(Object.keys(ZEAL_LABELS) as ZealAct[]).map((k) => (
              <tr key={k}>
                <td>{ZEAL_LABELS[k]}</td>
                <td><input className="num sm" type="number" min={0} max={99} value={z.costs[k]} onChange={(e) => setZ({ ...z, costs: { ...z.costs, [k]: n(e.target.value) } })} /> ✦</td>
                <td>{k === "entrench" || k === "bribe"
                  ? <input className="num" type="number" min={0} value={z.gold[k]} onChange={(e) => setZ({ ...z, gold: { ...z.gold, [k]: n(e.target.value, 0, 1_000_000) } })} />
                  : <span className="dim">—</span>}</td>
                <td className="dim small">{ZEAL_DEFAULTS.costs[k]}✦{k === "entrench" || k === "bribe" ? ` + ${fmt(ZEAL_DEFAULTS.gold[k])}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row end">
          <button className="btn ghost" onClick={() => setZ({ ...structuredClone(ZEAL_DEFAULTS), perRealm: z.perRealm })}>Campaign defaults</button>
          <button className="btn primary" onClick={saveRules}>Save Influence rules</button>
        </div>
      </section>

      <section className="card">
        <h3>Influence of each realm</h3>
        <p className="hint">Set a realm&apos;s Influence now, or give it a lasting bonus (or penalty) per season, e.g. +1 for a temple order, −1 for a realm in turmoil. “Next season” shows what it will gain automatically.</p>
        <table className="units">
          <thead><tr><th>Realm</th><th>Influence now</th><th>Limit</th><th>Bonus per season</th><th>Next season</th></tr></thead>
          <tbody>
            {realms.map((f) => {
              const bonus = z.perRealm[f.id] || 0;
              const gain = zealGain(s, f.id) - (RATES.zeal.perRealm[f.id] || 0) + bonus;
              return (
                <tr key={f.id}>
                  <td>{emblem(f.id, 16)} <i className="swatch" style={{ background: f.color }} />{f.name}{f.npc && <span className="pill ai">AI</span>}</td>
                  <td><input className="num sm" type="number" min={0} max={zealCap(s, f.id)} value={zealOf[f.id] ?? f.zeal}
                    onChange={(e) => setZealOf({ ...zealOf, [f.id]: n(e.target.value, 0, zealCap(s, f.id)) })} /> ✦</td>
                  <td className="dim">{zealCap(s, f.id)}</td>
                  <td><input className="num sm" type="number" min={-99} max={99} value={bonus}
                    onChange={(e) => setZ({ ...z, perRealm: { ...z.perRealm, [f.id]: n(e.target.value, -99, 99) } })} /></td>
                  <td className={gain > 0 ? "pos" : gain < 0 ? "neg" : "dim"}>{gain > 0 ? "+" : ""}{gain}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="row end"><button className="btn primary" disabled={!changedRealms} onClick={saveRealms}>Save realm Influence</button></div>
      </section>
    </div>
  );
}

/* ---------------- Players & passwords ---------------- */
interface PwRow { faction: string; updated_at: string; last_login: string | null }

function PlayersTab({ c, s, toast }: { c: Campaign; s: GameState; toast: Toast }) {
  const [rows, setRows] = useState<PwRow[]>([]);
  const [shown, setShown] = useState<{ realm: string; password: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    fetch("/api/admin/passwords").then((r) => r.json()).then((j: { passwords?: PwRow[] }) => setRows(j.passwords || [])).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const humans = s.factions.filter((f) => !f.npc).sort((a, b) => a.name.localeCompare(b.name));
  const active = new Set(playerFactions(s));
  const onlineBy = (fid: string) => c.online.filter((o) => o.role === "player" && o.faction === fid);
  const onlineRealms = humans.filter((f) => onlineBy(f.id).length).length;
  const spectators = c.online.filter((o) => o.role === "spectator").reduce((t, o) => t + o.n, 0);
  const gms = c.online.filter((o) => o.role === "gm");
  const pw = (fid: string) => rows.find((r) => r.faction === fid);

  const setPassword = async (faction: string, password: string | null) => {
    const r = await fetch("/api/admin/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ faction, password }) });
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${r.status}`);
  };
  const generate = async (fids: string[]) => {
    setBusy(true);
    const out: { realm: string; password: string }[] = [];
    try {
      for (const fid of fids) {
        const password = makePassword();
        await setPassword(fid, password);
        out.push({ realm: fid === "__gm__" ? "Game Master" : s.factions.find((f) => f.id === fid)?.name || fid, password });
      }
      toast(`${out.length} password${out.length === 1 ? "" : "s"} set`);
    } catch (e) { toast((e as Error).message, "err"); }
    setShown((x) => [...out, ...x.filter((y) => !out.some((o) => o.realm === y.realm))]);
    setBusy(false);
    load();
  };
  const custom = async (fid: string) => {
    const p = prompt("New password (at least 8 characters):");
    if (!p) return;
    try { await setPassword(fid, p); toast("Password set"); load(); } catch (e) { toast((e as Error).message, "err"); }
  };
  const remove = async (fid: string) => {
    if (!confirm("Remove this password? Anyone logged in with it is logged out, and the realm leaves the login list.")) return;
    try { await setPassword(fid, null); toast("Password removed"); load(); } catch (e) { toast((e as Error).message, "err"); }
  };
  const text = shown.map((x) => `${x.realm}: ${x.password}`).join("\n");
  const missing = humans.filter((f) => !pw(f.id)).map((f) => f.id);

  return (
    <div className="ws-main full">
      <div className="stats">
        <div><b className="pos">{onlineRealms}</b><span>realms online</span></div>
        <div><b>{humans.length - onlineRealms}</b><span>realms offline</span></div>
        <div><b>{humans.length}</b><span>human realms</span></div>
        <div><b>{spectators}</b><span>watching (not logged in)</span></div>
        <div><b>{s.ready.filter((f) => active.has(f)).length}/{active.size}</b><span>ended their turn</span></div>
      </div>
      {gms.length > 0 && <p className="hint">GM online: {gms.map((g) => `${g.name}${g.n > 1 ? ` (${g.n} tabs)` : ""}`).join(", ")}</p>}

      {shown.length > 0 && (
        <div className="card secret">
          <div className="row"><b>New passwords — copy them now, they are not shown again</b><span className="spacer" />
            <button className="btn sm" onClick={() => navigator.clipboard.writeText(text).then(() => toast("Copied"))}>Copy all</button>
            <button className="btn sm ghost" onClick={() => setShown([])}>Hide</button>
          </div>
          <pre>{text}</pre>
          <p className="hint">Send each player only their own line, by private message.</p>
        </div>
      )}

      <div className="row wrap">
        <button className="btn primary" disabled={busy || !missing.length} onClick={() => confirm(`Create passwords for ${missing.length} realm(s) that have none?`) && generate(missing)}>
          Generate passwords for {missing.length} realm{missing.length === 1 ? "" : "s"} without one
        </button>
        <button className="btn" disabled={busy} onClick={() => confirm("Give EVERY human realm a new password? Everyone logged in with a realm password is logged out.") && generate(humans.map((f) => f.id))}>Regenerate all</button>
      </div>

      <table className="units ws-table">
        <thead><tr><th>Realm</th><th>Status</th><th>This season</th><th>Password</th><th>Last login</th><th /></tr></thead>
        <tbody>
          {humans.map((f) => {
            const on = onlineBy(f.id);
            const p = pw(f.id);
            return (
              <tr key={f.id}>
                <td>{emblem(f.id, 18)} <i className="swatch" style={{ background: f.color }} />{f.name}</td>
                <td>{on.length ? <span className="pos">● online{on[0].n > 1 ? ` (${on[0].n} tabs)` : ""}</span> : <span className="dim">○ offline</span>}</td>
                <td>{!active.has(f.id) ? <span className="dim">no land or hosts</span> : s.ready.includes(f.id) ? <span className="pos">turn ended</span> : s.phase === "orders" ? "giving orders" : "—"}</td>
                <td>{p ? <span>set <span className="dim small">{p.updated_at.slice(0, 10)}</span></span> : <span className="neg">none — cannot log in</span>}</td>
                <td className="small">{p?.last_login ? `${p.last_login} UTC` : <span className="dim">never</span>}</td>
                <td className="nowrap">
                  <button className="btn xs" disabled={busy} onClick={() => generate([f.id])}>{p ? "New password" : "Generate"}</button>
                  <button className="btn xs ghost" onClick={() => custom(f.id)}>Set…</button>
                  {p && <button className="btn xs danger" onClick={() => remove(f.id)}>Remove</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint">AI realms are not listed: nobody logs in as them. Switch a realm between Human and AI under Realms.</p>

      <h3>Game Master password</h3>
      <div className="row">
        <span>{pw("__gm__") ? <>set {pw("__gm__")!.updated_at.slice(0, 10)} · last login {pw("__gm__")!.last_login || "—"}</> : "not set"}</span>
        <button className="btn sm" onClick={() => custom("__gm__")}>Change…</button>
        <button className="btn sm ghost" disabled={busy} onClick={() => confirm("Generate a new GM password? You will need it next time you log in.") && generate(["__gm__"])}>Generate</button>
      </div>
    </div>
  );
}

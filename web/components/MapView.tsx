"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { GameState } from "@tdd/rules";
import { emblemSrc } from "./ui";

/** Emblem pictures for the capital medallions, loaded once; `onReady` redraws when one arrives. */
const emblemCache = new Map<string, HTMLImageElement | null>();
function emblemImage(fid: string, onReady: () => void) {
  const src = emblemSrc(fid);
  if (emblemCache.has(src)) return emblemCache.get(src) || null;
  emblemCache.set(src, null);
  const im = new Image();
  im.onload = () => { emblemCache.set(src, im); onReady(); };
  im.src = src;
  return null;
}

/** A realm's capital: its emblem in a gold ring with a star above (as on the old map). `r` = ring radius in map pixels. */
function drawCapital(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, im: HTMLImageElement | null, color: string) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r * 1.12, 0, Math.PI * 2); ctx.fillStyle = "#0A0E12"; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  if (im) { ctx.save(); ctx.clip(); ctx.drawImage(im, x - r, y - r, r * 2, r * 2); ctx.restore(); }
  else { ctx.fillStyle = color; ctx.fill(); }
  ctx.beginPath(); ctx.arc(x, y, r * 1.06, 0, Math.PI * 2); ctx.lineWidth = r * 0.16; ctx.strokeStyle = "#C9A03C"; ctx.stroke();
  const sr = r * 0.45, sy = y - r * 1.12 - sr * 0.9;
  ctx.beginPath();
  for (let k = 0; k < 10; k++) { const rr = k % 2 ? sr * 0.45 : sr, an = -Math.PI / 2 + (k * Math.PI) / 5; ctx.lineTo(x + Math.cos(an) * rr, sy + Math.sin(an) * rr); }
  ctx.closePath(); ctx.fillStyle = "#F0C45A"; ctx.fill(); ctx.lineWidth = r * 0.08; ctx.strokeStyle = "rgba(0,0,0,.8)"; ctx.stroke();
  ctx.restore();
}

export type MapMode = "political" | "settlement" | "terrain";

interface Props {
  state: GameState;
  mode: MapMode;
  selected: string | null;
  /** Provinces the selected host can reach this season. */
  reach: Set<string> | null;
  onPick: (provinceId: string | null) => void;
  /** Draw settlement icons (village → grand city) on each province. */
  icons?: boolean;
  /** Centre the map on this province; change n to centre again. */
  focus?: { id: string; n: number } | null;
  /** The host whose badge is highlighted. */
  selectedArmy?: string | null;
  /** A host badge was clicked. */
  onPickArmy?: (armyId: string) => void;
  /** Overlays drawn over the map (ledger, unit cards). */
  children?: ReactNode;
}

/** Where each host badge was drawn last, in map pixels, for clicks. */
interface BadgeHit { id: string; x: number; y: number; w: number; h: number }

interface Base {
  W: number; H: number;
  provOf: Int16Array;          // province index per pixel, -1 = sea / outside
  pix: Int32Array[];           // pixel indices per province
  isBorder: Uint8Array;
  terrain: ImageData;          // resampled to W×H
  shade: Uint8Array;           // relief factor source, W×H
}

const rgb = (h: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || "");
  return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : [238, 238, 238];
};
const TIER_COL = [[52, 62, 70], [104, 118, 128], [160, 148, 102], [219, 182, 88], [238, 205, 110]];
const TERRAIN_COL: Record<string, number[]> = { mountain: [150, 120, 92], hills: [172, 164, 104], plains: [112, 140, 92] };
const SCENERY = [54, 58, 56];
const SEA_TINT = [40, 110, 190];

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((ok, fail) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => fail(new Error("Could not load " + src));
    i.src = src;
  });
}
function pixels(img: HTMLImageElement, W: number, H: number) {
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, W, H);
  return x.getImageData(0, 0, W, H);
}

async function buildBase(s: GameState): Promise<Base> {
  const [map, terr, shade] = await Promise.all([loadImage("/map/map.png"), loadImage("/map/terrain.jpg"), loadImage("/map/shade.jpg")]);
  const W = map.naturalWidth, H = map.naturalHeight, n = W * H;
  const src = pixels(map, W, H).data;
  const idOf = new Map<number, number>();
  s.provinces.forEach((p, i) => idOf.set(parseInt(p.hex.slice(1), 16), i));
  const provOf = new Int16Array(n).fill(-1);
  const cnt = new Int32Array(s.provinces.length);
  for (let q = 0; q < n; q++) {
    const i = q << 2, v = idOf.get((src[i] << 16) | (src[i + 1] << 8) | src[i + 2]);
    if (v !== undefined) { provOf[q] = v; cnt[v]++; }
  }
  const pix = Array.from(cnt, (c) => new Int32Array(c));
  const fill = new Int32Array(s.provinces.length);
  for (let q = 0; q < n; q++) { const v = provOf[q]; if (v >= 0) pix[v][fill[v]++] = q; }
  const isBorder = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = y * W + x, a = provOf[q];
    if (a < 0) continue;
    if (x + 1 < W && provOf[q + 1] >= 0 && provOf[q + 1] !== a) isBorder[q] = isBorder[q + 1] = 1;
    if (y + 1 < H && provOf[q + W] >= 0 && provOf[q + W] !== a) isBorder[q] = isBorder[q + W] = 1;
  }
  const sh = pixels(shade, W, H).data, shadeA = new Uint8Array(n);
  for (let q = 0; q < n; q++) shadeA[q] = sh[q << 2];
  return { W, H, provOf, pix, isBorder, terrain: pixels(terr, W, H), shade: shadeA };
}

/** Political / settlement / terrain colouring over the relief-shaded terrain. */
function paint(base: Base, s: GameState, mode: MapMode, out: HTMLCanvasElement) {
  const { W, H, provOf, isBorder, terrain, shade } = base, n = W * H;
  const colors = new Map(s.factions.map((f) => [f.id, rgb(f.color)]));
  const cols = s.provinces.map((p) => p.sea ? SEA_TINT : !p.playable ? SCENERY
    : mode === "settlement" ? TIER_COL[p.tier] || TIER_COL[4]
    : mode === "terrain" ? TERRAIN_COL[p.terrain] || TERRAIN_COL.plains
    : (p.owner && colors.get(p.owner)) || [238, 238, 238]);
  const isSea = s.provinces.map((p) => !!p.sea);
  const occ = s.provinces.map((p) => (mode === "political" && p.occ ? colors.get(p.occ.by) : undefined));
  const owner = s.provinces.map((p) => (p.playable ? p.owner : "__scenery"));
  const img = new ImageData(W, H), a = img.data, t = terrain.data;
  for (let q = 0; q < n; q++) {
    const i = q << 2, v = provOf[q], sf = 0.42 + 1.16 * (shade[q] / 255);
    if (v < 0) {
      a[i] = t[i] * sf; a[i + 1] = t[i + 1] * sf; a[i + 2] = t[i + 2] * sf; a[i + 3] = 255;
      continue;
    }
    let c = cols[v];
    const o = occ[v];
    if (o && ((((q % W) + ((q / W) | 0)) >> 4) & 1)) c = o;
    // Blend the realm colour with the terrain so the land still reads through (open water barely tinted).
    const k = isSea[v] ? 0.2 : 0.72;
    a[i] = (c[0] * k + t[i] * (1 - k)) * sf;
    a[i + 1] = (c[1] * k + t[i + 1] * (1 - k)) * sf;
    a[i + 2] = (c[2] * k + t[i + 2] * (1 - k)) * sf;
    a[i + 3] = 255;
    if (isBorder[q] && isSea[v]) {
      // Sea zone edges: a pale line, since the water is too dark for the usual shadow.
      a[i] = a[i] * 0.45 + 150 * 0.55; a[i + 1] = a[i + 1] * 0.45 + 200 * 0.55; a[i + 2] = a[i + 2] * 0.45 + 255 * 0.55;
    } else if (isBorder[q]) {
      const x = q % W;
      const realmEdge = mode === "political" && (
        (x + 1 < W && provOf[q + 1] >= 0 && owner[provOf[q + 1]] !== owner[v]) ||
        (x > 0 && provOf[q - 1] >= 0 && owner[provOf[q - 1]] !== owner[v]) ||
        (q + W < n && provOf[q + W] >= 0 && owner[provOf[q + W]] !== owner[v]) ||
        (q - W >= 0 && provOf[q - W] >= 0 && owner[provOf[q - W]] !== owner[v]));
      if (realmEdge) { a[i] = 12; a[i + 1] = 13; a[i + 2] = 16; }
      else { a[i] *= 0.62; a[i + 1] *= 0.62; a[i + 2] *= 0.62; }
    }
  }
  out.width = W; out.height = H;
  out.getContext("2d")!.putImageData(img, 0, 0);
}

/** Small settlement icon: village, town, small fort, large fort, grand city. `u` = one icon unit in map pixels. */
function drawSettlement(ctx: CanvasRenderingContext2D, x: number, y: number, tier: number, u: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = u * 0.28;
  ctx.strokeStyle = "rgba(12,13,16,.9)";
  ctx.fillStyle = tier >= 4 ? "#f0c45a" : tier >= 2 ? "#e9dfc6" : "#cfc6b0";
  const tower = (cx: number, w: number, h: number) => {
    // a tower with two merlons, standing on y = 0
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, 0); ctx.lineTo(cx - w / 2, -h); ctx.lineTo(cx - w / 6, -h); ctx.lineTo(cx - w / 6, -h + w / 3);
    ctx.lineTo(cx + w / 6, -h + w / 3); ctx.lineTo(cx + w / 6, -h); ctx.lineTo(cx + w / 2, -h); ctx.lineTo(cx + w / 2, 0); ctx.closePath();
    ctx.fill(); ctx.stroke();
  };
  ctx.translate(0, u * 1.1);
  if (tier <= 0) { ctx.beginPath(); ctx.arc(0, -u * 0.7, u * 0.55, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  else if (tier === 1) {
    ctx.beginPath(); ctx.moveTo(-u, 0); ctx.lineTo(-u, -u * 1.1); ctx.lineTo(0, -u * 2); ctx.lineTo(u, -u * 1.1); ctx.lineTo(u, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else if (tier === 2) tower(0, u * 1.5, u * 2.2);
  else {
    ctx.beginPath(); ctx.rect(-u * 1.5, -u * 1.3, u * 3, u * 1.3); ctx.fill(); ctx.stroke();
    tower(-u * 1.5, u * 1.2, u * 2.3); tower(u * 1.5, u * 1.2, u * 2.3);
    if (tier >= 4) tower(0, u * 1.3, u * 2.9);
  }
  ctx.restore();
}

function paintSelection(base: Base, s: GameState, selected: string | null, reach: Set<string> | null, out: HTMLCanvasElement) {
  const { W, H, pix } = base;
  out.width = W; out.height = H;
  const ctx = out.getContext("2d")!;
  if (!selected && !reach) return;
  const img = ctx.createImageData(W, H), a = img.data;
  s.provinces.forEach((p, i) => {
    const sel = p.id === selected, r = reach?.has(p.id);
    if (!sel && !r) return;
    const [cr, cg, cb, ca] = sel ? [255, 236, 170, 150] : [130, 255, 190, 135];
    for (const q of pix[i]) { const k = q << 2; a[k] = cr; a[k + 1] = cg; a[k + 2] = cb; a[k + 3] = ca; }
  });
  ctx.putImageData(img, 0, 0);
}

export default function MapView({ state, mode, selected, reach, onPick, icons = true, focus, selectedArmy, onPickArmy, children }: Props) {
  const badges = useRef<BadgeHit[]>([]);
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const mapCan = useRef<HTMLCanvasElement | null>(null);
  const selCan = useRef<HTMLCanvasElement | null>(null);
  const [base, setBase] = useState<Base | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const view = useRef({ x: 0, y: 0, z: 0.3 });
  const [frame, setFrame] = useState(0);
  const redraw = () => setFrame((f) => f + 1);

  // Build the pixel → province index once (province colours never change).
  useEffect(() => {
    let live = true;
    buildBase(state).then((b) => {
      if (!live) return;
      mapCan.current = document.createElement("canvas");
      selCan.current = document.createElement("canvas");
      setBase(b);
      const el = wrap.current!;
      const z = Math.min(el.clientWidth / b.W, el.clientHeight / b.H);
      view.current = { x: (b.W - el.clientWidth / z) / 2, y: (b.H - el.clientHeight / z) / 2, z };
    }).catch((e) => setErr(String(e.message || e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Repaint colours only when ownership, occupation, realm colours or mode change.
  const paintKey = useMemo(
    () => mode + "|" + state.provinces.map((p) => `${p.owner}:${p.occ?.by || ""}:${p.tier}`).join(",") + "|" + state.factions.map((f) => f.color).join(","),
    [state.provinces, state.factions, mode],
  );
  useEffect(() => { if (base && mapCan.current) { paint(base, state, mode, mapCan.current); redraw(); } },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, paintKey]);
  useEffect(() => { if (base && selCan.current) { paintSelection(base, state, selected, reach, selCan.current); redraw(); } },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, selected, reach]);

  // Draw.
  useEffect(() => {
    const c = cv.current, el = wrap.current;
    if (!c || !el || !base || !mapCan.current) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== el.clientWidth * dpr || c.height !== el.clientHeight * dpr) {
      c.width = el.clientWidth * dpr; c.height = el.clientHeight * dpr;
    }
    const ctx = c.getContext("2d")!;
    const { x, y, z } = view.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = state.map.sea || "#162838";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(z * dpr, 0, 0, z * dpr, -x * z * dpr, -y * z * dpr);
    ctx.imageSmoothingEnabled = z < 1;
    ctx.drawImage(mapCan.current, 0, 0);
    if (selCan.current) ctx.drawImage(selCan.current, 0, 0);

    const P = new Map(state.provinces.map((p) => [p.id, p]));
    const col = new Map(state.factions.map((f) => [f.id, f.color]));
    // Order arrows (only your own are visible to you).
    ctx.lineCap = "round";
    for (const a of state.armies) {
      if (!a.order) continue;
      let from = P.get(a.at)!;
      ctx.strokeStyle = "rgba(255,240,200,.9)";
      ctx.lineWidth = 5 / z;
      ctx.setLineDash([12 / z, 8 / z]);
      ctx.beginPath();
      ctx.moveTo(from.cx, from.cy);
      for (const id of a.order.path) { const q = P.get(id)!; ctx.lineTo(q.cx, q.cy); from = q; }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(255,240,200,.95)";
      ctx.beginPath(); ctx.arc(from.cx, from.cy, 7 / z, 0, Math.PI * 2); ctx.fill();
    }
    // Hosts: one badge per host, side by side under the province centre (rows of 4).
    const perProv = new Map<string, typeof state.armies>();
    for (const a of state.armies) perProv.set(a.at, [...(perProv.get(a.at) || []), a]);
    const r = Math.max(9, 13 / z);
    const bw = r * 2.8, bh = r * 1.6, gap = r * 0.35, PER_ROW = 4;
    ctx.font = `bold ${Math.max(9, 11 / z)}px system-ui, sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const hits: BadgeHit[] = [];
    for (const [at, list] of perProv) {
      const p = P.get(at);
      if (!p) continue;
      list.forEach((a, k) => {
        const row = Math.floor(k / PER_ROW), inRow = Math.min(PER_ROW, list.length - row * PER_ROW), col0 = k % PER_ROW;
        const gx = p.cx + (col0 - (inRow - 1) / 2) * (bw + gap), gy = p.cy + r * 1.6 + row * (bh + gap);
        const on = a.id === selectedArmy;
        ctx.fillStyle = col.get(a.faction) || "#999";
        ctx.strokeStyle = on ? "#F0C45A" : "#0c0d10"; ctx.lineWidth = (on ? 4.5 : 2.5) / z;
        ctx.beginPath(); ctx.roundRect(gx - bw / 2, gy - bh / 2, bw, bh, r * 0.4); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.lineWidth = 2 / z;
        const label = a.men >= 1000 ? (a.men / 1000).toFixed(1) + "k" : String(a.men);
        ctx.strokeText(label, gx, gy); ctx.fillText(label, gx, gy);
        hits.push({ id: a.id, x: gx - bw / 2, y: gy - bh / 2, w: bw, h: bh });
      });
    }
    badges.current = hits;
    // Reachable destinations for the host being ordered.
    if (reach) {
      ctx.fillStyle = "rgba(130,255,190,.95)"; ctx.strokeStyle = "#0c0d10"; ctx.lineWidth = 2 / z;
      for (const id of reach) {
        const p = P.get(id);
        if (!p) continue;
        ctx.beginPath(); ctx.arc(p.cx, p.cy - 18 / z, 6 / z, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    // Contested provinces.
    for (const c2 of state.contested) {
      const p = P.get(c2.at);
      if (!p) continue;
      ctx.strokeStyle = "#ff5a3c"; ctx.lineWidth = 4 / z;
      ctx.beginPath(); ctx.arc(p.cx, p.cy, 26 / z, 0, Math.PI * 2); ctx.stroke();
    }
    // Capitals held by their own realm (an enemy who occupies or takes the province removes the medallion).
    const capitals = state.factions.flatMap((f) => {
      const p = f.capital ? P.get(f.capital) : undefined;
      return p && p.owner === f.id && !p.occ ? [{ f, p }] : [];
    });
    const capitalIds = new Set(capitals.map((c) => c.p.id));
    // Settlement icons: always in the settlement view, otherwise once zoomed in a little. A capital shows its emblem instead.
    const iconsShown = icons && (mode === "settlement" || z > 0.3);
    if (iconsShown) {
      const u = Math.max(3, Math.min(9, 5 / z));
      for (const p of state.provinces) if (p.playable && !p.sea && !capitalIds.has(p.id)) drawSettlement(ctx, p.cx, p.cy - 30 / z, p.tier, u);
    }
    for (const { f, p } of capitals) {
      // Size in screen pixels, smaller when zoomed out so it stays inside the province.
      const r = Math.max(8, Math.min(20, 18 * Math.sqrt(z))) / z;
      // Where the town icon would be when icons show; otherwise on the province centre, just above the host badges.
      const y = iconsShown ? p.cy - 30 / z - r * 0.2 : p.cy - r * 0.6;
      drawCapital(ctx, p.cx, y, r, emblemImage(f.id, redraw), f.color);
    }
    // Labels when zoomed in.
    if (z > 0.45) {
      ctx.font = `${13 / z}px "IM Fell English", Georgia, serif`;
      ctx.lineWidth = 3 / z; ctx.strokeStyle = "rgba(0,0,0,.65)"; ctx.fillStyle = "#f3ead6";
      for (const p of state.provinces) {
        if (!p.playable) continue;
        ctx.strokeText(p.name, p.cx, p.cy - 10 / z);
        ctx.fillText(p.name, p.cx, p.cy - 10 / z);
      }
    }
  }, [frame, base, state, reach, icons, mode, selectedArmy]);

  // The map-label font arrives after the first paint: draw again once it has loaded.
  useEffect(() => {
    document.fonts?.load('13px "IM Fell English"').then(() => redraw()).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Centre on a province (province search).
  useEffect(() => {
    const el = wrap.current;
    if (!focus || !base || !el) return;
    const p = state.provinces.find((x) => x.id === focus.id);
    if (!p) return;
    const v = view.current;
    v.z = Math.max(v.z, 0.9);
    v.x = p.cx - el.clientWidth / v.z / 2;
    v.y = p.cy - el.clientHeight / v.z / 2;
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, base]);

  // Pan / zoom / pick.
  useEffect(() => {
    const c = cv.current;
    if (!c || !base) return;
    // Pointers currently down (mouse, pen or fingers). One = pan / tap, two = pinch-zoom.
    const pts = new Map<number, { x: number; y: number }>();
    let down: { sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null;
    let pinch: { d: number; z: number; wx: number; wy: number } | null = null;
    const clamp = () => {
      const v = view.current, el = wrap.current!;
      const zMin = Math.min(el.clientWidth / base.W, el.clientHeight / base.H) * 0.8;
      v.z = Math.max(zMin, Math.min(4, v.z));
      v.x = Math.max(-el.clientWidth / v.z / 2, Math.min(base.W - el.clientWidth / v.z / 2, v.x));
      v.y = Math.max(-el.clientHeight / v.z / 2, Math.min(base.H - el.clientHeight / v.z / 2, v.y));
    };
    /** The host badge under a screen point, if any (last drawn wins, as it is on top). */
    const badgeAt = (clientX: number, clientY: number) => {
      const rect = c.getBoundingClientRect(), v = view.current;
      const mx = v.x + (clientX - rect.left) / v.z, my = v.y + (clientY - rect.top) / v.z;
      const list = badges.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const b = list[i];
        if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) return b.id;
      }
      return null;
    };
    const two = () => { const [a, b] = [...pts.values()]; return { a, b, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
    const onDown = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const { d, mx, my } = two(), rect = c.getBoundingClientRect(), v = view.current;
        pinch = { d, z: v.z, wx: v.x + (mx - rect.left) / v.z, wy: v.y + (my - rect.top) / v.z };
        down = null; // a pinch is never a tap
      } else if (pts.size === 1) down = { sx: e.clientX, sy: e.clientY, vx: view.current.x, vy: view.current.y, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) {
        // Hovering (no button down): a hand over host badges.
        if (e.pointerType === "mouse" && onPickArmy) c.style.cursor = badgeAt(e.clientX, e.clientY) ? "pointer" : "";
        return;
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        const { d, mx, my } = two(), rect = c.getBoundingClientRect(), v = view.current;
        v.z = pinch.z * (d / pinch.d);
        clamp();
        v.x = pinch.wx - (mx - rect.left) / v.z;
        v.y = pinch.wy - (my - rect.top) / v.z;
        clamp(); redraw();
        return;
      }
      if (!down) return;
      const dx = e.clientX - down.sx, dy = e.clientY - down.sy;
      if (Math.abs(dx) + Math.abs(dy) > 6) down.moved = true;
      if (!down.moved) return;
      view.current.x = down.vx - dx / view.current.z;
      view.current.y = down.vy - dy / view.current.z;
      clamp(); redraw();
    };
    const onUp = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pinch) {
        if (pts.size < 2) pinch = null;
        // keep panning with the finger that stays down
        const rest = [...pts.values()][0];
        down = rest ? { sx: rest.x, sy: rest.y, vx: view.current.x, vy: view.current.y, moved: true } : null;
        return;
      }
      if (down && !down.moved) {
        const hit = onPickArmy ? badgeAt(e.clientX, e.clientY) : null;
        if (hit) { down = null; onPickArmy!(hit); return; }
        const rect = c.getBoundingClientRect(), v = view.current;
        const mx = Math.floor(v.x + (e.clientX - rect.left) / v.z), my = Math.floor(v.y + (e.clientY - rect.top) / v.z);
        const idx = mx >= 0 && my >= 0 && mx < base.W && my < base.H ? base.provOf[my * base.W + mx] : -1;
        const p = idx >= 0 ? state.provinces[idx] : null;
        onPick(p && p.playable ? p.id : null);
      }
      down = null;
    };
    const onCancel = (e: PointerEvent) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) down = null; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect(), v = view.current;
      const mx = v.x + (e.clientX - rect.left) / v.z, my = v.y + (e.clientY - rect.top) / v.z;
      v.z *= Math.exp(-e.deltaY * 0.0015);
      clamp();
      v.x = mx - (e.clientX - rect.left) / v.z;
      v.y = my - (e.clientY - rect.top) / v.z;
      clamp(); redraw();
    };
    const onResize = () => redraw();
    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointercancel", onCancel);
    c.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", onResize);
    return () => {
      c.removeEventListener("pointerdown", onDown);
      c.removeEventListener("pointermove", onMove);
      c.removeEventListener("pointerup", onUp);
      c.removeEventListener("pointercancel", onCancel);
      c.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", onResize);
    };
  }, [base, state.provinces, onPick, onPickArmy]);

  return (
    <div ref={wrap} className="map">
      <canvas ref={cv} style={{ width: "100%", height: "100%", display: "block", touchAction: "none" }} />
      {!base && <div className="map-loading">{err || "Unrolling the map…"}</div>}
      {children}
    </div>
  );
}

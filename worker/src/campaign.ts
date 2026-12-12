import { DurableObject } from "cloudflare:workers";
import {
  applyAction, canSeeLog, validateAction, dateLabel, diffState, ensureSeas, resolveOrders, viewPatch, viewState,
  type Actor, type ClientMessage, type GameState, type LogEntry, type LogLine, type OnlineUser, type ServerMessage,
} from "@tdd/rules";
import type { Env } from "./index";

const UNDO_DEPTH = 30;
const LOG_PAGE = 200;
/** Largest message a client may send. Real actions are well under 2 KB. */
const MAX_MESSAGE = 16 * 1024;
/** Per-connection rate limit: a burst of 30 messages, refilling at 8 per second. */
const BURST = 30, REFILL_PER_SEC = 8;
/** A client that keeps flooding past the limit this many times is disconnected. */
const MAX_STRIKES = 50;

interface Attachment { actor: Actor; label: string }

/**
 * One instance per campaign. Holds the state in memory, keeps every player's socket open,
 * checks each action with the shared rules, saves, and broadcasts per-viewer patches.
 * Storage (SQLite): kv(state), log rows, undo snapshots.
 */
export class Campaign extends DurableObject<Env> {
  private state: GameState | null = null;
  private sql: SqlStorage;
  private buckets = new WeakMap<WebSocket, { tokens: number; at: number; strikes: number }>();

  /** Token bucket per socket. Resets if the object hibernates, which only makes it more lenient. */
  private allow(ws: WebSocket) {
    const now = Date.now();
    const b = this.buckets.get(ws) || { tokens: BURST, at: now, strikes: 0 };
    b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * REFILL_PER_SEC);
    b.at = now;
    this.buckets.set(ws, b);
    if (b.tokens >= 1) { b.tokens -= 1; return true; }
    if (++b.strikes > MAX_STRIKES) ws.close(1008, "Too many messages");
    return false;
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER, d TEXT, txt TEXT, kind TEXT, only TEXT)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS undo (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, state TEXT)`);
      const row = this.sql.exec<{ v: string }>(`SELECT v FROM kv WHERE k = 'state'`).toArray()[0];
      this.state = row ? JSON.parse(row.v) : null;
      // Campaigns started before the western seas existed get Ocean 1–4 added once.
      if (this.state && ensureSeas(this.state)) this.save();
    });
  }

  /* ---------------- HTTP (called by the Worker only) ---------------- */
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const actor = JSON.parse(req.headers.get("X-Actor") || '{"role":"spectator"}') as Actor;
    const label = req.headers.get("X-Actor-Label") || actor.role;

    if (url.pathname === "/ws") {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
      if (!this.state) return new Response("Campaign not imported yet", { status: 503 });
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server, [actor.role === "player" ? `f:${actor.faction}` : actor.role]);
      server.serializeAttachment({ actor, label } satisfies Attachment);
      this.send(server, { t: "state", state: viewState(this.state, actor), you: actor, log: this.readLog(actor), online: this.online() });
      this.broadcastOnline();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (actor.role !== "gm") return new Response("GM only", { status: 403 });

    if (url.pathname === "/import" && req.method === "POST") {
      const body = (await req.json()) as { state: GameState; log?: Omit<LogEntry, "id">[] };
      if (!looksLikeState(body?.state)) return new Response("Not a campaign state", { status: 400 });
      if (body.log !== undefined && !Array.isArray(body.log)) return new Response("log must be a list", { status: 400 });
      if (this.state) this.pushUndo("before import");
      this.state = body.state;
      ensureSeas(this.state);
      this.save();
      if (body.log) {
        this.sql.exec(`DELETE FROM log`);
        // Legacy log is newest-first; store oldest-first so ids grow with time.
        for (const e of body.log.slice().reverse())
          this.sql.exec(`INSERT INTO log (t, d, txt, kind, only) VALUES (?, ?, ?, ?, ?)`,
            Number(e?.t) || 0, String(e?.d ?? "").slice(0, 80), String(e?.txt ?? "").slice(0, 2000), String(e?.kind ?? "").slice(0, 10), e?.only ? String(e.only).slice(0, 80) : null);
      }
      this.appendLog([{ txt: `The GM imported a campaign state (${dateLabel(this.state)}).`, kind: "turn" }]);
      this.resyncAll();
      await this.syncAlarm();
      return Response.json({ ok: true, turn: this.state.turn });
    }
    if (url.pathname === "/export") {
      if (!this.state) return new Response("Empty", { status: 404 });
      const log = this.sql.exec(`SELECT t, d, txt, kind, only FROM log ORDER BY id DESC`).toArray();
      return Response.json({ state: this.state, log });
    }
    if (url.pathname === "/restore" && req.method === "POST") {
      if (this.state) this.pushUndo("before restore");
      const restored = (await req.json()) as GameState;
      if (!looksLikeState(restored)) return new Response("Not a campaign state", { status: 400 });
      this.state = restored;
      ensureSeas(this.state);
      this.save();
      this.appendLog([{ txt: `The GM restored a saved snapshot (${dateLabel(this.state)}).`, kind: "turn" }]);
      this.resyncAll();
      await this.syncAlarm();
      return Response.json({ ok: true });
    }
    return new Response("Not found", { status: 404 });
  }

  /* ---------------- WebSocket (hibernation API) ---------------- */
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (!this.allow(ws)) return this.send(ws, { t: "error", message: "Slow down — too many requests." });
    const size = typeof raw === "string" ? raw.length : raw.byteLength;
    if (size > MAX_MESSAGE) return this.send(ws, { t: "error", message: "Message too large." });
    try {
      await this.handle(ws, raw);
    } catch (e) {
      // A bug must never take the campaign down for everyone: report it and keep the socket.
      console.error("message failed", e);
      this.send(ws, { t: "error", message: "Server error — the action was not applied." });
    }
  }

  private async handle(ws: WebSocket, raw: string | ArrayBuffer) {
    const { actor, label } = ws.deserializeAttachment() as Attachment;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: "error", message: "Bad message" });
    }
    if (!msg || typeof msg !== "object") return this.send(ws, { t: "error", message: "Bad message" });
    const id = Number.isSafeInteger((msg as { id?: unknown }).id) ? (msg as { id: number }).id : 0;
    if (!this.state) return this.send(ws, { t: "error", id, message: "Campaign not loaded" });

    switch (msg.t) {
      case "ping":
        return this.send(ws, { t: "pong" });
      case "logPage": {
        const before = Number.isSafeInteger(msg.before) ? msg.before : undefined;
        return this.send(ws, { t: "logPage", id, entries: this.readLog(actor, before) });
      }
      case "undo": {
        if (actor.role !== "gm") return this.send(ws, { t: "error", id, message: "Only the GM can undo." });
        const row = this.sql.exec<{ id: number; label: string; state: string }>(`SELECT id, label, state FROM undo ORDER BY id DESC LIMIT 1`).toArray()[0];
        if (!row) return this.send(ws, { t: "error", id, message: "Nothing to undo." });
        this.sql.exec(`DELETE FROM undo WHERE id = ?`, row.id);
        this.state = JSON.parse(row.state);
        ensureSeas(this.state!);
        this.save();
        this.appendLog([{ txt: `The GM undid: ${row.label}`, kind: "" }]);
        this.resyncAll();
        await this.syncAlarm();
        return this.send(ws, { t: "ack", id });
      }
      case "action": {
        const v = validateAction(msg.action);
        if (!v.ok) return this.send(ws, { t: "error", id, message: v.error });
        const before = this.state;
        const next = structuredClone(before);
        const res = applyAction(next, actor, v.action);
        if (!res.ok) return this.send(ws, { t: "error", id, message: res.error || "Refused" });
        if (actor.role === "gm") this.pushUndo(v.action.type);
        this.state = next;
        this.save();
        this.broadcastPatch(before, next);
        this.appendLog(res.log);
        this.audit(label, v.action);
        if (before.deadline !== next.deadline || before.phase !== next.phase) await this.syncAlarm();
        if (before.phase === "review" && next.phase === "orders") this.snapshot(before);
        return this.send(ws, { t: "ack", id });
      }
      default:
        return this.send(ws, { t: "error", id, message: "Unknown message" });
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code, "bye"); } catch { /* already closed */ }
    this.broadcastOnline(ws);
  }
  async webSocketError(ws: WebSocket) {
    this.broadcastOnline(ws);
  }

  /** Orders deadline: resolve whatever has been given. */
  async alarm() {
    const s = this.state;
    if (!s || s.phase !== "orders" || !s.deadline || Date.parse(s.deadline) > Date.now()) return this.syncAlarm();
    const next = structuredClone(s);
    const log: LogLine[] = [{ txt: `The deadline has passed — orders resolve without ${s.factions.filter((f) => !f.npc && !s.ready.includes(f.id)).length} realm(s).`, kind: "turn" }];
    resolveOrders(next, (txt, kind = "", only) => log.push(only ? { txt, kind, only } : { txt, kind }));
    this.state = next;
    this.save();
    this.broadcastPatch(s, next);
    this.appendLog(log);
  }

  /* ---------------- helpers ---------------- */
  private async syncAlarm() {
    const d = this.state?.phase === "orders" && this.state.deadline ? Date.parse(this.state.deadline) : null;
    if (d) await this.ctx.storage.setAlarm(Math.max(d, Date.now() + 1000));
    else await this.ctx.storage.deleteAlarm();
  }

  private save() {
    this.sql.exec(`INSERT INTO kv (k, v) VALUES ('state', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, JSON.stringify(this.state));
  }

  private pushUndo(label: string) {
    this.sql.exec(`INSERT INTO undo (label, state) VALUES (?, ?)`, label, JSON.stringify(this.state));
    this.sql.exec(`DELETE FROM undo WHERE id NOT IN (SELECT id FROM undo ORDER BY id DESC LIMIT ?)`, UNDO_DEPTH);
  }

  /** One gzip snapshot per finished season: to R2 when a SNAPSHOTS bucket is bound, otherwise inside D1. */
  private snapshot(s: GameState) {
    const label = `Turn ${s.turn} · ${dateLabel(s)}`;
    const body = new Blob([JSON.stringify(s)]).stream().pipeThrough(new CompressionStream("gzip"));
    this.ctx.waitUntil(
      new Response(body).arrayBuffer().then(async (buf) => {
        if (this.env.SNAPSHOTS) {
          const key = `snapshots/turn-${s.turn}-${Date.now()}.json.gz`;
          await this.env.SNAPSHOTS.put(key, buf, { httpMetadata: { contentType: "application/json", contentEncoding: "gzip" } });
          await this.env.DB.prepare(`INSERT INTO snapshots (turn, label, r2_key) VALUES (?, ?, ?)`).bind(s.turn, label, key).run();
        } else {
          await this.env.DB.prepare(`INSERT INTO snapshots (turn, label, data) VALUES (?, ?, ?)`).bind(s.turn, label, buf).run();
        }
      }).catch((e) => console.error("snapshot failed", e)),
    );
  }

  private audit(actor: string, action: unknown) {
    this.ctx.waitUntil(
      this.env.DB.prepare(`INSERT INTO audit (actor, action) VALUES (?, ?)`).bind(actor, JSON.stringify(action)).run()
        .then(() => undefined).catch((e) => console.error("audit failed", e)),
    );
  }

  private readLog(actor: Actor, before?: number): LogEntry[] {
    const rows = this.sql.exec<{ id: number; t: number; d: string; txt: string; kind: string; only: string | null }>(
      `SELECT id, t, d, txt, kind, only FROM log WHERE id < ? ORDER BY id DESC LIMIT ?`, before ?? Number.MAX_SAFE_INTEGER, LOG_PAGE * 2,
    ).toArray();
    return rows
      .map((r) => ({ id: r.id, t: r.t, d: r.d, txt: r.txt, kind: r.kind as LogEntry["kind"], ...(r.only ? { only: r.only } : {}) }))
      .filter((e) => canSeeLog(actor, e))
      .slice(0, LOG_PAGE);
  }

  private appendLog(lines: LogLine[]) {
    if (!lines.length || !this.state) return;
    const d = dateLabel(this.state), t = this.state.turn;
    const entries: LogEntry[] = lines.map((l) => {
      const row = this.sql.exec<{ id: number }>(`INSERT INTO log (t, d, txt, kind, only) VALUES (?, ?, ?, ?, ?) RETURNING id`, t, d, l.txt, l.kind, l.only || null).one();
      return { id: row.id, t, d, ...l };
    });
    for (const ws of this.ctx.getWebSockets()) {
      const { actor } = ws.deserializeAttachment() as Attachment;
      const mine = entries.filter((e) => canSeeLog(actor, e));
      if (mine.length) this.send(ws, { t: "log", entries: mine });
    }
  }

  private broadcastPatch(a: GameState, b: GameState) {
    const patch = diffState(a, b);
    if (!patch) return;
    for (const ws of this.ctx.getWebSockets()) {
      const { actor } = ws.deserializeAttachment() as Attachment;
      this.send(ws, { t: "patch", patch: viewPatch(patch, actor) });
    }
  }

  private resyncAll() {
    if (!this.state) return;
    for (const ws of this.ctx.getWebSockets()) {
      const { actor } = ws.deserializeAttachment() as Attachment;
      this.send(ws, { t: "state", state: viewState(this.state, actor), you: actor, log: this.readLog(actor), online: this.online() });
    }
  }

  /** Who is connected: one entry per login (several tabs count once, with n = tabs). */
  private online(except?: WebSocket): OnlineUser[] {
    const by = new Map<string, OnlineUser>();
    for (const w of this.ctx.getWebSockets()) {
      if (w === except) continue;
      const { actor, label } = w.deserializeAttachment() as Attachment;
      const faction = actor.role === "player" ? actor.faction : null;
      const k = `${actor.role}|${faction}|${actor.role === "spectator" ? "" : label}`;
      const u = by.get(k);
      if (u) u.n++;
      else by.set(k, { name: actor.role === "spectator" ? "spectator" : label, role: actor.role, faction, n: 1 });
    }
    return [...by.values()];
  }
  private broadcastOnline(except?: WebSocket) {
    const online = this.online(except);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, { t: "online", online });
  }

  private send(ws: WebSocket, m: ServerMessage) {
    try { ws.send(JSON.stringify(m)); } catch { /* socket closed */ }
  }
}

/** Minimal structural check for GM imports/restores (the GM is trusted; this catches wrong files). */
function looksLikeState(s: unknown): s is GameState {
  const x = s as GameState;
  return !!x && typeof x === "object" && Array.isArray(x.factions) && Array.isArray(x.provinces) && Array.isArray(x.armies)
    && Number.isInteger(x.turn) && (x.phase === "orders" || x.phase === "review") && Array.isArray(x.ready) && Array.isArray(x.wars);
}

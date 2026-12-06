import { DurableObject } from "cloudflare:workers";
import {
  applyAction, canSeeLog, dateLabel, diffState, resolveOrders, viewPatch, viewState,
  type Actor, type ClientMessage, type GameState, type LogEntry, type LogLine, type ServerMessage,
} from "@tdd/rules";
import type { Env } from "./index";

const UNDO_DEPTH = 30;
const LOG_PAGE = 200;

interface Attachment { actor: Actor; label: string }

/**
 * One instance per campaign. Holds the state in memory, keeps every player's socket open,
 * checks each action with the shared rules, saves, and broadcasts per-viewer patches.
 * Storage (SQLite): kv(state), log rows, undo snapshots.
 */
export class Campaign extends DurableObject<Env> {
  private state: GameState | null = null;
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER, d TEXT, txt TEXT, kind TEXT, only TEXT)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS undo (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, state TEXT)`);
      const row = this.sql.exec<{ v: string }>(`SELECT v FROM kv WHERE k = 'state'`).toArray()[0];
      this.state = row ? JSON.parse(row.v) : null;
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
      if (!body.state?.provinces || !body.state?.factions) return new Response("Not a campaign state", { status: 400 });
      if (this.state) this.pushUndo("before import");
      this.state = body.state;
      this.save();
      if (body.log) {
        this.sql.exec(`DELETE FROM log`);
        // Legacy log is newest-first; store oldest-first so ids grow with time.
        for (const e of body.log.slice().reverse())
          this.sql.exec(`INSERT INTO log (t, d, txt, kind, only) VALUES (?, ?, ?, ?, ?)`, e.t, e.d, e.txt, e.kind || "", e.only || null);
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
      this.state = (await req.json()) as GameState;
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
    const { actor, label } = ws.deserializeAttachment() as Attachment;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: "error", message: "Bad message" });
    }
    if (!this.state) return this.send(ws, { t: "error", message: "Campaign not loaded" });

    switch (msg.t) {
      case "ping":
        return this.send(ws, { t: "pong" });
      case "logPage":
        return this.send(ws, { t: "logPage", id: msg.id, entries: this.readLog(actor, msg.before) });
      case "undo": {
        if (actor.role !== "gm") return this.send(ws, { t: "error", id: msg.id, message: "Only the GM can undo." });
        const row = this.sql.exec<{ id: number; label: string; state: string }>(`SELECT id, label, state FROM undo ORDER BY id DESC LIMIT 1`).toArray()[0];
        if (!row) return this.send(ws, { t: "error", id: msg.id, message: "Nothing to undo." });
        this.sql.exec(`DELETE FROM undo WHERE id = ?`, row.id);
        this.state = JSON.parse(row.state);
        this.save();
        this.appendLog([{ txt: `The GM undid: ${row.label}`, kind: "" }]);
        this.resyncAll();
        await this.syncAlarm();
        return this.send(ws, { t: "ack", id: msg.id });
      }
      case "action": {
        const before = this.state;
        const next = structuredClone(before);
        const res = applyAction(next, actor, msg.action);
        if (!res.ok) return this.send(ws, { t: "error", id: msg.id, message: res.error || "Refused" });
        if (actor.role === "gm") this.pushUndo(msg.action.type);
        this.state = next;
        this.save();
        this.broadcastPatch(before, next);
        this.appendLog(res.log);
        this.audit(label, msg.action);
        if (before.deadline !== next.deadline || before.phase !== next.phase) await this.syncAlarm();
        if (before.phase === "review" && next.phase === "orders") this.snapshot(before);
        return this.send(ws, { t: "ack", id: msg.id });
      }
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
    this.sql.exec(`DELETE FROM undo WHERE id NOT IN (SELECT id FROM undo ORDER BY id DESC LIMIT ${UNDO_DEPTH})`);
  }

  private snapshot(s: GameState) {
    const label = `Turn ${s.turn} · ${dateLabel(s)}`;
    const body = new Blob([JSON.stringify(s)]).stream().pipeThrough(new CompressionStream("gzip"));
    this.ctx.waitUntil(
      new Response(body).arrayBuffer()
        .then((buf) => this.env.DB.prepare(`INSERT INTO snapshots (turn, label, data) VALUES (?, ?, ?)`).bind(s.turn, label, buf).run())
        .catch((e) => console.error("snapshot failed", e)),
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

  private online(except?: WebSocket) {
    return [...new Set(this.ctx.getWebSockets().filter((w) => w !== except).map((w) => (w.deserializeAttachment() as Attachment).label))];
  }
  private broadcastOnline(except?: WebSocket) {
    const online = this.online(except);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, { t: "online", online });
  }

  private send(ws: WebSocket, m: ServerMessage) {
    try { ws.send(JSON.stringify(m)); } catch { /* socket closed */ }
  }
}

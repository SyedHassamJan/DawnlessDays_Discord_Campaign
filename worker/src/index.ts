import { actorOf, cookie, hashPassword, passwordVersion, readSession, sessionCookie, signSession, verifyPassword, type Session } from "./auth";
export { Campaign } from "./campaign";

export interface Env {
  ASSETS: Fetcher;
  CAMPAIGN: DurableObjectNamespace;
  DB: D1Database;
  SESSION_SECRET: string;
  DISCORD_CLIENT_ID: string;
  DISCORD_CLIENT_SECRET: string;
  GM_DISCORD_IDS: string;
  /** Optional R2 bucket for season snapshots. Without it, snapshots are stored in D1. */
  SNAPSHOTS?: R2Bucket;
}

const CAMPAIGN_ID = "tdd";
const GM_KEY = "__gm__";
const MAX_FAILURES = 10; // per IP per 15 minutes

const KB = 1024;
const MAX_BODY = 16 * KB;            // login and admin requests
const MAX_IMPORT = 20 * KB * KB;     // GM campaign import
const MAX_MEDIA = 512 * KB;          // one uploaded picture (the GM page shrinks them well below this)

const json = (data: unknown, status = 200, headers: HeadersInit = {}) => Response.json(data, { status, headers });

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
/** Read a JSON body with a size cap. Bad or oversized bodies become 400/413 instead of exceptions. */
async function readJson<T>(req: Request, max = MAX_BODY): Promise<T> {
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > max) throw new HttpError(413, "Request too large");
  const text = await req.text();
  if (text.length > max) throw new HttpError(413, "Request too large");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "Body must be JSON");
  }
}
const isId = (v: unknown, max = 80): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);

/** Browser hardening for every response. */
const SECURITY_HEADERS: Record<string, string> = {
  // Only our own scripts, styles, images and our own server may be used; no framing, no plugins.
  // ('unsafe-inline' is needed for the inline bootstrap scripts of the Next.js static export.)
  "Content-Security-Policy": [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
    "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Strict-Transport-Security": "max-age=31536000",
  "Cross-Origin-Opener-Policy": "same-origin",
};
function secure(res: Response): Response {
  if (res.status === 101 || res.webSocket) return res; // WebSocket upgrades must pass through untouched
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if (out.headers.get("Content-Type")?.includes("application/json")) out.headers.set("Cache-Control", "no-store");
  return out;
}
const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { Location: to, ...headers } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      const origin = req.headers.get("Origin");
      // Cross-site requests may not change anything (CSRF).
      if (req.method !== "GET" && req.method !== "HEAD" && origin && origin !== url.origin) return secure(json({ error: "Bad origin" }, 403));
      // Only our own pages may open the game socket (cross-site WebSocket hijacking). Browsers always send Origin here.
      if (path === "/ws" && origin !== url.origin) return secure(json({ error: "Bad origin" }, 403));
      if (path.startsWith("/auth/")) return secure(await authRoute(req, env, url));
      if (path.startsWith("/media/") && (req.method === "GET" || req.method === "HEAD")) return secure(await mediaRoute(env, path));
      if (path === "/ws" || path.startsWith("/api/")) return secure(await apiRoute(req, env, url));
      return secure(await env.ASSETS.fetch(req));
    } catch (e) {
      if (e instanceof HttpError) return secure(json({ error: e.message }, e.status));
      console.error(e);
      return secure(json({ error: "Server error" }, 500));
    }
  },
} satisfies ExportedHandler<Env>;

/** The session, refreshed from D1 for Discord users so GM reassignments apply on the next connect. */
async function currentSession(req: Request, env: Env): Promise<Session | null> {
  const s = await readSession(env.SESSION_SECRET, req);
  if (!s) return null;
  if (s.sub.startsWith("password:")) {
    // Changing or removing a realm's password ends every session made with the old one.
    const row = await env.DB.prepare(`SELECT hash FROM faction_passwords WHERE faction = ?`).bind(s.sub.slice(9)).first<{ hash: string }>();
    return row && s.pv === passwordVersion(row.hash) ? s : null;
  }
  if (!s.sub.startsWith("discord:")) return null;
  const id = s.sub.slice(8);
  const row = await env.DB.prepare(`SELECT faction, role FROM users WHERE discord_id = ?`).bind(id).first<{ faction: string | null; role: string }>();
  const gm = isGmDiscord(env, id) || row?.role === "gm";
  return { ...s, role: gm ? "gm" : "player", faction: row?.faction ?? null };
}
const isGmDiscord = (env: Env, id: string) => (env.GM_DISCORD_IDS || "").split(",").map((x) => x.trim()).includes(id);

function campaignStub(env: Env) {
  return env.CAMPAIGN.get(env.CAMPAIGN.idFromName(CAMPAIGN_ID));
}
function toCampaign(env: Env, req: Request, path: string, s: Session | null, init?: RequestInit) {
  const headers = new Headers(init?.headers || req.headers);
  headers.set("X-Actor", JSON.stringify(actorOf(s)));
  headers.set("X-Actor-Label", s ? s.name : "spectator");
  return campaignStub(env).fetch(new Request(new URL(path, req.url), { method: req.method, body: init?.body ?? req.body, headers }));
}

/* ---------------- /auth ---------------- */
async function authRoute(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;

  if (path === "/auth/discord/login") {
    if (!env.DISCORD_CLIENT_ID) return json({ error: "Discord login is not configured" }, 404);
    const state = crypto.randomUUID();
    const q = new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID, response_type: "code", scope: "identify", state,
      redirect_uri: `${url.origin}/auth/discord/callback`,
    });
    return redirect(`https://discord.com/oauth2/authorize?${q}`, {
      "Set-Cookie": `tdd_oauth=${state}; Path=/auth/discord; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    });
  }

  if (path === "/auth/discord/callback") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state || state !== cookie(req, "tdd_oauth")) return redirect("/?login=failed");
    const tok = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: "authorization_code",
        code, redirect_uri: `${url.origin}/auth/discord/callback`,
      }),
    });
    if (!tok.ok) return redirect("/?login=failed");
    const { access_token } = (await tok.json()) as { access_token: string };
    const me = await fetch("https://discord.com/api/users/@me", { headers: { Authorization: `Bearer ${access_token}` } });
    if (!me.ok) return redirect("/?login=failed");
    const u = (await me.json()) as { id: string; username: string; global_name?: string };
    const name = u.global_name || u.username;
    await env.DB.prepare(
      `INSERT INTO users (discord_id, username) VALUES (?, ?)
       ON CONFLICT(discord_id) DO UPDATE SET username = excluded.username, last_login = datetime('now')`,
    ).bind(u.id, name).run();
    const row = await env.DB.prepare(`SELECT faction, role FROM users WHERE discord_id = ?`).bind(u.id).first<{ faction: string | null; role: string }>();
    const gm = isGmDiscord(env, u.id) || row?.role === "gm";
    const token = await signSession(env.SESSION_SECRET, { sub: `discord:${u.id}`, name, role: gm ? "gm" : "player", faction: row?.faction ?? null });
    return redirect("/", { "Set-Cookie": sessionCookie(token) });
  }

  if (path === "/auth/password" && req.method === "POST") {
    const ip = req.headers.get("CF-Connecting-IP") || "local";
    const since = Math.floor(Date.now() / 1000) - 15 * 60;
    const fails = await env.DB.prepare(`SELECT COUNT(*) AS n FROM login_failures WHERE ip = ? AND at > ?`).bind(ip, since).first<{ n: number }>();
    if ((fails?.n || 0) >= MAX_FAILURES) return json({ error: "Too many attempts. Wait 15 minutes." }, 429);
    const { faction, password } = await readJson<{ faction?: unknown; password?: unknown }>(req);
    if (!isId(faction) || typeof password !== "string" || !password || password.length > 200) return json({ error: "Choose a realm and enter its password." }, 400);
    const row = await env.DB.prepare(`SELECT hash FROM faction_passwords WHERE faction = ?`).bind(faction).first<{ hash: string }>();
    if (!row || !(await verifyPassword(password, row.hash))) {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO login_failures (ip, at) VALUES (?, ?)`).bind(ip, Math.floor(Date.now() / 1000)),
        env.DB.prepare(`DELETE FROM login_failures WHERE at < ?`).bind(since),
      ]);
      return json({ error: "Wrong password." }, 401);
    }
    const gm = faction === GM_KEY;
    await env.DB.prepare(`UPDATE faction_passwords SET last_login = datetime('now') WHERE faction = ?`).bind(faction).run();
    const token = await signSession(env.SESSION_SECRET, {
      sub: `password:${faction}`, name: gm ? "GM" : faction, role: gm ? "gm" : "player", faction: gm ? null : faction, pv: passwordVersion(row.hash),
    });
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(token) });
  }

  if (path === "/auth/logout" && req.method === "POST") return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });

  return json({ error: "Not found" }, 404);
}

/* ---------------- /api and /ws ---------------- */
async function apiRoute(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const s = await currentSession(req, env);

  if (path === "/ws") return toCampaign(env, req, "/ws", s);

  if (path === "/api/me") return json({ session: s && { name: s.name, role: s.role, faction: s.faction, via: s.sub.split(":")[0] } });

  if (path === "/api/login-options") {
    const rows = await env.DB.prepare(`SELECT faction FROM faction_passwords WHERE faction != ?`).bind(GM_KEY).all<{ faction: string }>();
    return json({ discord: !!env.DISCORD_CLIENT_ID, factions: rows.results.map((r) => r.faction) });
  }

  /* --- turn-map timeline: finished seasons are public, like the live map --- */
  if (path === "/api/timeline" && req.method === "GET") {
    const rows = await env.DB.prepare(`SELECT id, turn, label FROM snapshots ORDER BY turn, id`).all<{ id: number; turn: number; label: string }>();
    // One frame per season: the latest snapshot of each turn (a re-approved season after an undo replaces the older one).
    const byTurn = new Map<number, { id: number; turn: number; label: string }>();
    for (const r of rows.results) byTurn.set(r.turn, r);
    return json({ seasons: [...byTurn.values()] });
  }
  const frame = path.match(/^\/api\/timeline\/(\d{1,9})$/);
  if (frame && req.method === "GET") {
    const text = await readSnapshot(env, Number(frame[1]));
    if (text instanceof Response) return text;
    const state = JSON.parse(text) as { armies?: { order?: unknown }[] };
    for (const a of state.armies || []) a.order = null; // march orders are never shown to other realms
    return new Response(JSON.stringify(state), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } });
  }

  /* --- GM only below --- */
  if (s?.role !== "gm") return json({ error: "GM only" }, 403);

  if (path === "/api/admin/users" && req.method === "GET") {
    const rows = await env.DB.prepare(`SELECT discord_id, username, faction, role, last_login FROM users ORDER BY username`).all();
    return json({ users: rows.results });
  }
  if (path === "/api/admin/users" && req.method === "POST") {
    const { discordId, faction, role } = await readJson<{ discordId?: unknown; faction?: unknown; role?: unknown }>(req);
    if (!isId(discordId, 32) || !(faction === null || faction === undefined || faction === "" || isId(faction)) || !(role === undefined || role === "player" || role === "gm"))
      return json({ error: "Invalid request" }, 400);
    const r = await env.DB.prepare(`UPDATE users SET faction = ?, role = ? WHERE discord_id = ?`).bind(faction || null, role || "player", discordId).run();
    if (!r.meta.changes) return json({ error: "That Discord user has not logged in yet." }, 404);
    return json({ ok: true });
  }
  if (path === "/api/admin/passwords" && req.method === "GET") {
    // Which realms have a password, and when it was last used. Never the hashes.
    const rows = await env.DB.prepare(`SELECT faction, updated_at, last_login FROM faction_passwords ORDER BY faction`).all();
    return json({ passwords: rows.results });
  }
  if (path === "/api/admin/media" && req.method === "POST") {
    const declared = Number(req.headers.get("Content-Length") || 0);
    if (declared > MAX_MEDIA) return json({ error: "Picture too large (512 KB at most)" }, 413);
    const buf = new Uint8Array(await req.arrayBuffer());
    if (!buf.length) return json({ error: "Empty upload" }, 400);
    if (buf.length > MAX_MEDIA) return json({ error: "Picture too large (512 KB at most)" }, 413);
    // The type comes from the file's own bytes, never from the browser: only PNG, JPEG and WebP are kept (no SVG/HTML).
    const type = imageType(buf);
    if (!type) return json({ error: "Only PNG, JPEG or WebP pictures" }, 415);
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await env.DB.prepare(`INSERT INTO media (id, type, data, size, by) VALUES (?, ?, ?, ?, ?)`).bind(id, type, buf, buf.length, s.name).run();
    return json({ ok: true, url: `/media/${id}` });
  }
  if (path === "/api/admin/password" && req.method === "POST") {
    const { faction, password } = await readJson<{ faction?: unknown; password?: unknown }>(req);
    if (!isId(faction)) return json({ error: "faction required" }, 400);
    if (password !== null && password !== undefined && password !== "" && (typeof password !== "string" || password.length > 200)) return json({ error: "Invalid password" }, 400);
    if (!password) {
      await env.DB.prepare(`DELETE FROM faction_passwords WHERE faction = ?`).bind(faction).run();
      return json({ ok: true, removed: true });
    }
    if (password.length < 8) return json({ error: "Use at least 8 characters." }, 400);
    await env.DB.prepare(
      `INSERT INTO faction_passwords (faction, hash) VALUES (?, ?) ON CONFLICT(faction) DO UPDATE SET hash = excluded.hash, updated_at = datetime('now')`,
    ).bind(faction, await hashPassword(password)).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/import" && req.method === "POST") {
    const body = JSON.stringify(await readJson<unknown>(req, MAX_IMPORT));
    return toCampaign(env, req, "/import", s, { method: "POST", body, headers: { "Content-Type": "application/json" } });
  }
  if (path === "/api/admin/export") return toCampaign(env, req, "/export", s);
  if (path === "/api/admin/snapshots" && req.method === "GET") {
    const rows = await env.DB.prepare(`SELECT id, turn, label, created_at FROM snapshots ORDER BY id DESC LIMIT 200`).all();
    return json({ snapshots: rows.results });
  }
  if (path === "/api/admin/restore" && req.method === "POST") {
    const { id } = await readJson<{ id?: unknown }>(req);
    if (!Number.isSafeInteger(id)) return json({ error: "Invalid snapshot id" }, 400);
    const text = await readSnapshot(env, id as number);
    if (text instanceof Response) return text;
    return toCampaign(env, req, "/restore", s, { method: "POST", body: text, headers: { "Content-Type": "application/json" } });
  }
  return json({ error: "Not found" }, 404);
}

/* ---------------- uploaded pictures ---------------- */
function imageType(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, j) => b[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}
async function mediaRoute(env: Env, path: string): Promise<Response> {
  const id = path.slice("/media/".length);
  if (!/^[a-f0-9]{32}$/.test(id)) return new Response("Not found", { status: 404 });
  const row = await env.DB.prepare(`SELECT type, data FROM media WHERE id = ?`).bind(id).first<{ type: string; data: number[] | ArrayBuffer }>();
  if (!row) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(row.data), {
    headers: { "Content-Type": row.type, "Cache-Control": "public, max-age=31536000, immutable", "Content-Disposition": "inline" },
  });
}

/** The state JSON of a season snapshot (from D1 or R2), or an error response. */
async function readSnapshot(env: Env, id: number): Promise<string | Response> {
  // D1 hands BLOBs back as an array of byte values: turn them into bytes before un-gzipping.
  const row = await env.DB.prepare(`SELECT data, r2_key FROM snapshots WHERE id = ?`).bind(id).first<{ data: number[] | ArrayBuffer | null; r2_key: string | null }>();
  if (!row) return json({ error: "No such snapshot" }, 404);
  let gz: ReadableStream | null = null;
  if (row.r2_key) {
    if (!env.SNAPSHOTS) return json({ error: "This snapshot is in R2, but no SNAPSHOTS bucket is bound" }, 500);
    const obj = await env.SNAPSHOTS.get(row.r2_key);
    if (!obj) return json({ error: "Snapshot file missing from R2" }, 404);
    gz = obj.body;
  } else if (row.data) gz = new Blob([new Uint8Array(row.data)]).stream();
  if (!gz) return json({ error: "Snapshot is empty" }, 404);
  return new Response(gz.pipeThrough(new DecompressionStream("gzip"))).text();
}

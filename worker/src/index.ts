import { actorOf, cookie, hashPassword, readSession, sessionCookie, signSession, verifyPassword, type Session } from "./auth";
export { Campaign } from "./campaign";

export interface Env {
  ASSETS: Fetcher;
  CAMPAIGN: DurableObjectNamespace;
  DB: D1Database;
  SESSION_SECRET: string;
  DISCORD_CLIENT_ID: string;
  DISCORD_CLIENT_SECRET: string;
  GM_DISCORD_IDS: string;
}

const CAMPAIGN_ID = "tdd";
const GM_KEY = "__gm__";
const MAX_FAILURES = 10; // per IP per 15 minutes

const json = (data: unknown, status = 200, headers: HeadersInit = {}) => Response.json(data, { status, headers });
const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { Location: to, ...headers } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      // Cross-site requests may not change anything.
      if (req.method !== "GET" && req.method !== "HEAD") {
        const origin = req.headers.get("Origin");
        if (origin && origin !== url.origin) return json({ error: "Bad origin" }, 403);
      }
      if (path.startsWith("/auth/")) return await authRoute(req, env, url);
      if (path === "/ws" || path.startsWith("/api/")) return await apiRoute(req, env, url);
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.error(e);
      return json({ error: "Server error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

/** The session, refreshed from D1 for Discord users so GM reassignments apply on the next connect. */
async function currentSession(req: Request, env: Env): Promise<Session | null> {
  const s = await readSession(env.SESSION_SECRET, req);
  if (!s || !s.sub.startsWith("discord:")) return s;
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
    const { faction, password } = (await req.json()) as { faction?: string; password?: string };
    if (!faction || !password) return json({ error: "Choose a realm and enter its password." }, 400);
    const row = await env.DB.prepare(`SELECT hash FROM faction_passwords WHERE faction = ?`).bind(faction).first<{ hash: string }>();
    if (!row || !(await verifyPassword(password, row.hash))) {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO login_failures (ip, at) VALUES (?, ?)`).bind(ip, Math.floor(Date.now() / 1000)),
        env.DB.prepare(`DELETE FROM login_failures WHERE at < ?`).bind(since),
      ]);
      return json({ error: "Wrong password." }, 401);
    }
    const gm = faction === GM_KEY;
    const token = await signSession(env.SESSION_SECRET, { sub: `password:${faction}`, name: gm ? "GM" : faction, role: gm ? "gm" : "player", faction: gm ? null : faction });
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

  /* --- GM only below --- */
  if (s?.role !== "gm") return json({ error: "GM only" }, 403);

  if (path === "/api/admin/users" && req.method === "GET") {
    const rows = await env.DB.prepare(`SELECT discord_id, username, faction, role, last_login FROM users ORDER BY username`).all();
    return json({ users: rows.results });
  }
  if (path === "/api/admin/users" && req.method === "POST") {
    const { discordId, faction, role } = (await req.json()) as { discordId: string; faction: string | null; role?: "player" | "gm" };
    const r = await env.DB.prepare(`UPDATE users SET faction = ?, role = ? WHERE discord_id = ?`).bind(faction || null, role || "player", discordId).run();
    if (!r.meta.changes) return json({ error: "That Discord user has not logged in yet." }, 404);
    return json({ ok: true });
  }
  if (path === "/api/admin/password" && req.method === "POST") {
    const { faction, password } = (await req.json()) as { faction: string; password: string | null };
    if (!faction) return json({ error: "faction required" }, 400);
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
  if (path === "/api/admin/import" && req.method === "POST") return toCampaign(env, req, "/import", s);
  if (path === "/api/admin/export") return toCampaign(env, req, "/export", s);
  if (path === "/api/admin/snapshots" && req.method === "GET") {
    const rows = await env.DB.prepare(`SELECT id, turn, label, created_at FROM snapshots ORDER BY id DESC LIMIT 200`).all();
    return json({ snapshots: rows.results });
  }
  if (path === "/api/admin/restore" && req.method === "POST") {
    const { id } = (await req.json()) as { id: number };
    const row = await env.DB.prepare(`SELECT data FROM snapshots WHERE id = ?`).bind(id).first<{ data: ArrayBuffer }>();
    if (!row) return json({ error: "No such snapshot" }, 404);
    const text = await new Response(new Blob([row.data]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return toCampaign(env, req, "/restore", s, { method: "POST", body: text, headers: { "Content-Type": "application/json" } });
  }
  return json({ error: "Not found" }, 404);
}

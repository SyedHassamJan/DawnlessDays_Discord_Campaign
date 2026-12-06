#!/usr/bin/env node
// Attack the running server the way a curious player with DevTools (or curl) would, and check it holds.
//   GM_PASSWORD=... MORDOR_PASSWORD=... node scripts/security-e2e.mjs [http://localhost:8787]
// Run against a local dev server only: it briefly changes Mordor's password and puts it back.
const base = process.argv[2] || "http://localhost:8787";
const env = (k) => process.env[k] || (console.error(`Set ${k}`), process.exit(1));
const wsUrl = base.replace(/^http/, "ws") + "/ws";
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const post = (path, body, headers = {}) => fetch(base + path, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
async function login(faction, password) {
  const r = await post("/auth/password", { faction, password });
  return r.ok ? r.headers.get("set-cookie").split(";")[0] : null;
}
/** Open a socket; resolves with { ws, first message } or { error } if the server refuses it. */
function connect(headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl, { headers });
    const msgs = [];
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    ws.onerror = () => resolve({ error: true });
    ws.onopen = async () => { for (let i = 0; i < 50 && !msgs.length; i++) await sleep(50); resolve({ ws, msgs }); };
  });
}
const reply = async (c, payload, id) => {
  c.ws.send(typeof payload === "string" ? payload : JSON.stringify(payload));
  for (let i = 0; i < 60; i++) {
    const m = c.msgs.find((x) => (x.t === "error" || x.t === "ack") && (id === undefined || x.id === id));
    if (m) { c.msgs.splice(c.msgs.indexOf(m), 1); return m; }
    await sleep(50);
  }
  return null;
};

/* ---- HTTP ---- */
const page = await fetch(base + "/");
check(/frame-ancestors 'none'/.test(page.headers.get("content-security-policy") || "") && page.headers.get("x-frame-options") === "DENY", "pages carry CSP / anti-framing headers");

for (const faction of ["' OR '1'='1", "Gondor'; DROP TABLE faction_passwords; --", "__gm__' --"]) {
  const r = await post("/auth/password", { faction, password: "' OR '1'='1" });
  check(r.status === 401 || r.status === 400, `SQL injection login refused (${r.status}): ${faction}`);
}
check((await login("__gm__", env("GM_PASSWORD"))) !== null, "tables survived: GM can still log in");
check((await post("/auth/password", "x".repeat(100_000))).status === 413, "oversized body refused");
check((await post("/auth/password", "{not json")).status === 400, "malformed JSON refused cleanly");
check((await post("/auth/password", { faction: "Gondor", password: "x" }, { Origin: "https://evil.example" })).status === 403, "cross-site POST refused (CSRF)");
check((await fetch(base + "/api/admin/export", { headers: { Cookie: "tdd_session=forged.signature" } })).status === 403, "forged session cookie gets no GM access");

const mordorCookie = await login("Mordor", env("MORDOR_PASSWORD"));
check((await fetch(base + "/api/admin/export", { headers: { Cookie: mordorCookie } })).status === 403, "a player cannot use GM endpoints");

/* ---- WebSocket ---- */
check((await connect({ Origin: "https://evil.example", Cookie: mordorCookie })).error, "socket from another website refused");
check((await connect({ Cookie: mordorCookie })).error, "socket without an Origin refused");
const tampered = mordorCookie.replace(/.$/, (c) => (c === "A" ? "B" : "A"));
const fake = await connect({ Origin: base, Cookie: tampered });
check(fake.msgs?.[0]?.you?.role === "spectator", "tampered cookie is treated as a spectator");
fake.ws?.close();

const m = await connect({ Origin: base, Cookie: mordorCookie });
check(m.msgs[0]?.you?.faction === "Mordor", "Mordor connects");
const enemy = m.msgs[0].state.armies.find((a) => a.faction !== "Mordor");
const cases = [
  ["not JSON", "{{{"],
  ["unknown message", { t: "hack", id: 1 }],
  ["GM action as player", { t: "action", id: 2, action: { type: "gm.editFaction", faction: "Mordor", patch: { treasury: 9e8 } } }],
  ["prototype pollution", '{"t":"action","id":3,"action":{"type":"endTurn","__proto__":{"role":"gm"}}}'],
  ["wrong types", { t: "action", id: 4, action: { type: "disband", army: { $gt: "" }, index: "0" } }],
  ["someone else's host", { t: "action", id: 5, action: { type: "disband", army: enemy.id, index: 0 } }],
  ["GM undo as player", { t: "undo", id: 6 }],
  ["huge message", { t: "action", id: 7, action: { type: "gm.note", txt: "x".repeat(40_000) } }],
];
for (const [what, payload] of cases) {
  const r = await reply(m, payload);
  check(r?.t === "error", `${what} → refused${r?.message ? ` (${r.message.slice(0, 60)})` : ""}`);
}
const t0 = m.msgs.length;
m.ws.send(JSON.stringify({ t: "ping" }));
await sleep(300);
check(m.msgs.slice(t0).some((x) => x.t === "pong") || m.msgs.some((x) => x.t === "pong"), "socket still works after the junk");

for (let i = 0; i < 150; i++) m.ws.send(JSON.stringify({ t: "ping" }));
await sleep(800);
check(m.msgs.some((x) => x.t === "error" && /Slow down/.test(x.message)), "flooding is rate-limited");
m.ws.close();

/* ---- password change ends old sessions ---- */
const gmCookie = await login("__gm__", env("GM_PASSWORD"));
const tmp = "temporary-pw-" + Date.now();
check((await post("/api/admin/password", { faction: "Mordor", password: tmp }, { Cookie: gmCookie })).ok, "GM changes Mordor's password");
const stale = await connect({ Origin: base, Cookie: mordorCookie });
check(stale.msgs?.[0]?.you?.role === "spectator", "old Mordor session no longer works");
stale.ws?.close();
check((await post("/api/admin/password", { faction: "Mordor", password: env("MORDOR_PASSWORD") }, { Cookie: gmCookie })).ok, "password restored");

console.log(failures ? `\n${failures} check(s) failed` : "\nall security checks passed");
process.exit(failures ? 1 : 0);

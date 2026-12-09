#!/usr/bin/env node
// GM workshop against a running server: picture uploads, new realm + roster, economy, presence, password list.
//   GM_PASSWORD=... GONDOR_PASSWORD=... node scripts/workshop-e2e.mjs [http://localhost:8787]
// Changes the campaign: run it against a local dev server, then re-seed.
const base = process.argv[2] || "http://localhost:8787";
const env = (k) => process.env[k] || (console.error(`Set ${k}`), process.exit(1));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(faction, password) {
  const r = await fetch(`${base}/auth/password`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ faction, password }) });
  if (!r.ok) throw new Error(`login ${faction}: ${r.status}`);
  return r.headers.get("set-cookie").split(";")[0];
}
function client(cookie) {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws", { headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}) } });
  const c = { ws, state: null, online: [], msgs: [], seq: 1 };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    c.msgs.push(m);
    if (m.t === "state") { c.state = m.state; c.online = m.online; }
    if (m.t === "online") c.online = m.online;
    if (m.t === "patch") {
      Object.assign(c.state, m.patch.set || {});
      for (const k of ["factions", "provinces", "armies"]) for (const x of m.patch[k] || []) {
        const i = c.state[k].findIndex((y) => y.id === x.id);
        if (i >= 0) c.state[k][i] = x; else c.state[k].push(x);
      }
    }
  };
  c.open = new Promise((ok) => { ws.onopen = ok; }).then(async () => { while (!c.state) await sleep(20); });
  c.send = async (action) => {
    const id = c.seq++;
    ws.send(JSON.stringify({ t: "action", id, action }));
    for (let i = 0; i < 100; i++) {
      const m = c.msgs.find((x) => (x.t === "ack" || x.t === "error") && x.id === id);
      if (m) return m;
      await sleep(30);
    }
    return { t: "timeout" };
  };
  return c;
}
const upload = (cookie, bytes, type = "image/png", origin = base) =>
  fetch(`${base}/api/admin/media`, { method: "POST", headers: { "Content-Type": type, Origin: origin, ...(cookie ? { Cookie: cookie } : {}) }, body: bytes });

// A real 1×1 PNG.
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

const gmCookie = await login("__gm__", env("GM_PASSWORD"));
const gondorCookie = await login("Gondor", env("GONDOR_PASSWORD"));

/* ---- pictures ---- */
const up = await upload(gmCookie, PNG);
const { url } = await up.json();
check(up.ok && /^\/media\/[a-f0-9]{32}$/.test(url), `GM uploads a PNG → ${url}`);
const got = await fetch(base + url);
check(got.ok && got.headers.get("content-type") === "image/png" && got.headers.get("x-content-type-options") === "nosniff", "picture is served as image/png with nosniff");
check((await got.arrayBuffer()).byteLength === PNG.length, "picture bytes round-trip");
check((await upload(gondorCookie, PNG)).status === 403, "a player cannot upload");
check((await upload(null, PNG)).status === 403, "a visitor cannot upload");
check((await upload(gmCookie, new TextEncoder().encode("<svg onload=alert(1)>"), "image/png")).status === 415, "SVG/HTML disguised as PNG refused");
check((await upload(gmCookie, new Uint8Array(600 * 1024), "image/png")).status === 413, "oversized picture refused");
check((await upload(gmCookie, PNG, "image/png", "https://evil.example")).status === 403, "cross-site upload refused");
check((await fetch(`${base}/media/ffffffffffffffffffffffffffffffff`)).status === 404, "unknown picture → 404");

/* ---- realm, roster, economy over the socket ---- */
const gm = client(gmCookie), gondor = client(gondorCookie), watcher = client(null);
await Promise.all([gm.open, gondor.open, watcher.open]);
await sleep(300);
check(gm.online.some((o) => o.role === "player" && o.faction === "Gondor") && gm.online.some((o) => o.role === "gm"), "GM sees Gondor and the GM online");
check(gm.online.some((o) => o.role === "spectator" && o.n >= 1), "spectators are counted");

check((await gm.send({ type: "gm.createFaction", id: "Orocarni Test", color: "#336699", npc: false, treasury: 3000, emblem: url })).t === "ack", "GM creates a human realm with an emblem");
check((await gm.send({ type: "gm.saveUnit", unit: { name: "Ash Guard", faction: "Orocarni Test", tier: 1, cost: 500, upkeep: 250, men: 120, class: "inf_mel", missile: false, mounted: false, img: url } })).t === "ack", "GM adds a unit with a picture");
check((await gondor.send({ type: "gm.saveUnit", unit: { name: "Hack", faction: "Gondor", tier: 1, cost: 1, upkeep: 0, men: 999, class: "inf_mel", missile: false, mounted: false } })).t === "error", "a player cannot add units");
check((await gm.send({ type: "gm.createFaction", id: "Bandits Test", npc: true, roster: "Dunlendings" })).t === "ack", "GM creates an AI realm on an existing roster");
check((await gm.send({ type: "gm.setEconomy", upkeepDiscount: 50 })).t === "ack", "GM sets upkeep to pay 50 %");
await sleep(300);
const c = watcher.state.content || {};
check(watcher.state.factions.some((f) => f.id === "Orocarni Test" && !f.npc) && c.emblems?.["Orocarni Test"] === url, "spectators receive the new realm and its emblem live");
check(Object.values(c.units || {}).some((u) => u.name === "Ash Guard" && u.img === url), "spectators receive the new unit live");
check(c.economy?.upkeepDiscount === 0.5 && c.rosterOf?.["Bandits Test"] === "Dunlendings", "economy and roster choice synced");

/* ---- passwords ---- */
const pw = await (await fetch(`${base}/api/admin/passwords`, { headers: { Cookie: gmCookie } })).json();
check(Array.isArray(pw.passwords) && pw.passwords.some((r) => r.faction === "Gondor" && r.last_login) && !JSON.stringify(pw).includes("pbkdf2"), "password list shows realms and last login, never hashes");
check((await fetch(`${base}/api/admin/passwords`, { headers: { Cookie: gondorCookie } })).status === 403, "players cannot read the password list");

/* ---- Influence ---- */
check((await gm.send({ type: "gm.setZeal", rules: { perSeason: 2 }, zealOf: { Gondor: 10 } })).t === "ack", "GM sets Influence rules and Gondor's Influence");
const host = gondor.state.armies.find((a) => a.faction === "Gondor" && !a.fort);
check((await gondor.send({ type: "zeal", act: "entrench", army: host.id })).t === "ack", "Gondor spends Influence to entrench");
await sleep(300);
check(watcher.state.armies.find((a) => a.id === host.id).fort === true && gondor.state.factions.find((f) => f.id === "Gondor").zeal === 7, "everyone sees the fort; Gondor's Influence drops by 3");
check((await watcher.send({ type: "zeal", act: "crusade" })).t === "error", "spectators cannot spend Influence");

/* ---- generals, GM-only units, painting ---- */
const gp = gondor.state.provinces.find((p) => p.owner === "Gondor" && !p.occ);
check((await gm.send({ type: "gm.editProvince", province: gp.id, patch: { bld: [...new Set([...gp.bld, "barracks"])], bldLevel: { ...gp.bldLevel, barracks: 1 } } })).t === "ack", `GM sets ${gp.id} to Barracks I`);
check((await gm.send({ type: "gm.saveUnit", unit: { name: "Test Marshal", faction: "Gondor", tier: 4, cost: 100, upkeep: 50, men: 40, class: "com", missile: false, mounted: true, general: true } })).t === "ack", "GM adds a tier-4 general");
check((await gm.send({ type: "gm.saveUnit", unit: { name: "Test Oliphaunt", faction: "Gondor", tier: 1, cost: 100, upkeep: 50, men: 40, class: "inf_mel", missile: false, mounted: false, recruitable: false } })).t === "ack", "GM adds a GM-only unit");
await sleep(300);
const keyOf = (n) => Object.entries(gondor.state.content.units).find(([, u]) => u.name === n)?.[0];
const marshal = keyOf("Test Marshal"), oli = keyOf("Test Oliphaunt");
check((await gondor.send({ type: "recruit", at: gp.id, units: [marshal] })).t === "ack", "Gondor raises the tier-4 general at Barracks I");
const no = await gondor.send({ type: "recruit", at: gp.id, units: [oli] });
check(no.t === "error" && /only the GM/.test(no.msg || no.error || JSON.stringify(no)), "Gondor cannot recruit the GM-only unit");
check((await gm.send({ type: "gm.createArmy", faction: "Gondor", at: gp.id, units: [oli, marshal] })).t === "ack", "the GM raises a host with the GM-only unit");
const free = gm.state.provinces.find((p) => p.playable && !p.owner);
check((await gm.send({ type: "gm.editProvince", province: free.id, patch: { owner: "Gondor" } })).t === "ack", `GM paints ${free.id} for Gondor`);
check((await gm.send({ type: "gm.editProvince", province: free.id, patch: { owner: null } })).t === "ack", "…and paints it back to no one");
await sleep(300);
check(watcher.state.provinces.find((p) => p.id === free.id).owner === null, "spectators see the painted owner live");

/* ---- timeline ---- */
await gm.send({ type: "gm.resolveOrders" });
check((await gm.send({ type: "gm.approveTurn" })).t === "ack", "GM approves the season (snapshot for the timeline)");
await sleep(1500);
const tl = await (await fetch(`${base}/api/timeline`)).json();
const last = tl.seasons?.at(-1);
check(!!last && last.turn === gm.state.turn - 1, `timeline lists the finished season (${last?.label})`);
const frame = await fetch(`${base}/api/timeline/${last?.id}`);
const fs = await frame.json();
check(frame.ok && fs.turn === last.turn && fs.armies.every((a) => a.order === null), "anyone can load it; march orders are stripped");
check((await fetch(`${base}/api/timeline/999999`)).status === 404, "unknown season → 404");
const restore = await fetch(`${base}/api/admin/restore`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, Cookie: gmCookie }, body: JSON.stringify({ id: last?.id }) });
check(restore.ok, `GM restores that season snapshot (${restore.status})`);
check((await fetch(`${base}/timeline/legacy.json`)).ok, "legacy seasons (turns 1–10) are served");

for (const x of [gm, gondor, watcher]) x.ws.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall workshop checks passed");
process.exit(failures ? 1 : 0);

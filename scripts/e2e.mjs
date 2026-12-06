#!/usr/bin/env node
// End-to-end check against a running server (wrangler dev), as three live clients: GM, Gondor, Mordor.
//   GM_PASSWORD=... GONDOR_PASSWORD=... MORDOR_PASSWORD=... node scripts/e2e.mjs [http://localhost:8787]
// Mutates the campaign: run it against a local dev server, then re-seed.
const base = process.argv[2] || "http://localhost:8787";
const env = (k) => process.env[k] || (console.error(`Set ${k}`), process.exit(1));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failures++; };

async function login(faction, password) {
  const r = await fetch(`${base}/auth/password`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ faction, password }) });
  if (!r.ok) throw new Error(`login ${faction}: ${r.status}`);
  return r.headers.get("set-cookie").split(";")[0];
}

function client(name, cookie) {
  // Browsers always send Origin on WebSockets; the server refuses sockets from other sites.
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws", { headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}) } });
  const c = { name, ws, state: null, you: null, msgs: [], seq: 1, waiters: [] };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    c.msgs.push(m);
    if (m.t === "state") { c.state = m.state; c.you = m.you; }
    if (m.t === "patch") {
      const p = m.patch, s = c.state;
      Object.assign(s, p.set || {});
      for (const k of ["factions", "provinces", "armies"]) for (const x of p[k] || []) {
        const i = s[k].findIndex((y) => y.id === x.id);
        if (i >= 0) s[k][i] = x; else s[k].push(x);
      }
      if (p.removedArmies) s.armies = s.armies.filter((a) => !p.removedArmies.includes(a.id));
    }
    for (const w of c.waiters.slice()) if (w.test(m)) { c.waiters.splice(c.waiters.indexOf(w), 1); w.done(m); }
  };
  c.next = (test, ms = 5000) => new Promise((done, fail) => {
    const w = { test, done };
    c.waiters.push(w);
    setTimeout(() => fail(new Error(`${name}: timed out`)), ms);
  });
  c.open = new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error(`${name}: socket error`)); }).then(() => c.next((m) => m.t === "state"));
  c.send = (action) => {
    const id = c.seq++;
    ws.send(JSON.stringify({ t: "action", id, action }));
    return c.next((m) => (m.t === "ack" || m.t === "error") && m.id === id);
  };
  c.undo = () => { const id = c.seq++; ws.send(JSON.stringify({ t: "undo", id })); return c.next((m) => (m.t === "ack" || m.t === "error") && m.id === id); };
  return c;
}

const gm = client("gm", await login("__gm__", env("GM_PASSWORD")));
const gondor = client("gondor", await login("Gondor", env("GONDOR_PASSWORD")));
const mordor = client("mordor", await login("Mordor", env("MORDOR_PASSWORD")));
const watcher = client("spectator", null);
await Promise.all([gm.open, gondor.open, mordor.open, watcher.open]);

check(gm.you.role === "gm" && gondor.you.faction === "Gondor" && watcher.you.role === "spectator", "sessions map to GM / realm / spectator");
check(gondor.state.phase === "orders", `campaign is in the orders phase (turn ${gondor.state.turn})`);

const turn0 = gm.state.turn;
const host = gondor.state.armies.find((a) => a.faction === "Gondor");
const enemyHost = gondor.state.armies.find((a) => a.faction === "Mordor");
let target = null;
for (const id of gondor.state.provinces.find((p) => p.id === host.at).adj) {
  const r = await gondor.send({ type: "setOrder", army: host.id, to: id });
  if (r.t === "ack") { target = id; break; }
}
check(!!target, `Gondor orders ${host.name} ${host.at} → ${target}`);
await new Promise((r) => setTimeout(r, 300));
check(gm.state.armies.find((a) => a.id === host.id).order?.to === target, "GM sees the order live");
check(mordor.state.armies.find((a) => a.id === host.id).order === null, "Mordor does not see Gondor's order");
check(watcher.state.armies.find((a) => a.id === host.id).order === null, "spectator does not see the order");

const stolen = await gondor.send({ type: "setOrder", army: enemyHost.id, to: enemyHost.at });
check(stolen.t === "error", `Gondor cannot command a Mordor host (${stolen.message})`);
const spect = await watcher.send({ type: "endTurn" });
check(spect.t === "error", "spectator cannot act");
const notGm = await gondor.send({ type: "gm.approveTurn" });
check(notGm.t === "error", "player cannot use GM actions");

check((await gondor.send({ type: "endTurn" })).t === "ack", "Gondor ends its turn");
const locked = await gondor.send({ type: "clearOrder", army: host.id });
check(locked.t === "error" && /ended your turn/.test(locked.message), "Gondor is locked after ending its turn");
await new Promise((r) => setTimeout(r, 200));
check(mordor.state.ready.includes("Gondor"), "Mordor sees Gondor is ready");
check(mordor.state.armies.find((a) => a.id === host.id).at === host.at, "nothing has moved yet");

for (const f of gm.state.factions) if (!f.npc && !gm.state.ready.includes(f.id) && f.id !== "Mordor") await gm.send({ type: "gm.forceReady", faction: f.id });
check(gm.state.phase === "orders", "still waiting for the last realm");
await mordor.send({ type: "endTurn" });
await new Promise((r) => setTimeout(r, 300));
check(mordor.state.phase === "review", "last realm ready → orders resolve at once");
check(mordor.state.armies.find((a) => a.id === host.id).at === target, `Gondor's host is now at ${target} for everyone`);

check((await gm.send({ type: "gm.approveTurn" })).t === "ack", "GM approves the season");
await new Promise((r) => setTimeout(r, 300));
check(gondor.state.turn === turn0 + 1 && gondor.state.phase === "orders" && gondor.state.ready.length === 0, `turn ${turn0 + 1} opens with orders reset`);
check(gondor.msgs.some((m) => m.t === "log" && m.entries.some((e) => /opens/.test(e.txt))), "chronicle lines arrive live");

check((await gm.undo()).t === "ack", "GM undo");
await new Promise((r) => setTimeout(r, 300));
check(gondor.state.turn === turn0 && gondor.state.phase === "review", "undo restores the review phase for everyone");

for (const c of [gm, gondor, mordor, watcher]) c.ws.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);

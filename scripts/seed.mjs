#!/usr/bin/env node
// Log in as GM and import data/initial-state.json (+ the legacy chronicle) into a running server.
//   GM_PASSWORD=... node scripts/seed.mjs [http://localhost:8787]
import fs from "node:fs";

const base = process.argv[2] || "http://localhost:8787";
const pw = process.env.GM_PASSWORD;
if (!pw) {
  console.error("Set GM_PASSWORD");
  process.exit(1);
}
const login = await fetch(`${base}/auth/password`, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: base },
  body: JSON.stringify({ faction: "__gm__", password: pw }),
});
if (!login.ok) {
  console.error("GM login failed:", login.status, await login.text());
  process.exit(1);
}
const cookie = login.headers.get("set-cookie").split(";")[0];
const state = JSON.parse(fs.readFileSync(new URL("../data/initial-state.json", import.meta.url)));
const log = JSON.parse(fs.readFileSync(new URL("../data/log.json", import.meta.url)));
const r = await fetch(`${base}/api/admin/import`, {
  method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: base },
  body: JSON.stringify({ state, log }),
});
console.log(r.status, await r.text());

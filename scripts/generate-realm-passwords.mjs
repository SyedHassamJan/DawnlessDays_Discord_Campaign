#!/usr/bin/env node
// Give every human realm of the live campaign that has no password yet a new random one.
//   node scripts/generate-realm-passwords.mjs https://<your-worker-host> <passwords.txt> <hashes.sql>
// Writes the readable passwords to <passwords.txt> (keep it out of git; send each player only theirs)
// and the hashed SQL to <hashes.sql>. Then:  cd worker && npx wrangler d1 execute tdd --remote --file <hashes.sql>
// (The GM can do the same from ⚒ Workshop → Players & passwords.)
import { webcrypto as crypto } from "node:crypto";
import fs from "node:fs";

const [base, outTxt, outSql] = process.argv.slice(2);
if (!base || !outTxt || !outSql) {
  console.error("usage: node scripts/generate-realm-passwords.mjs <site> <passwords.txt> <hashes.sql>");
  process.exit(1);
}
// Same words and format as web/lib/media.ts
const WORDS = [
  "amber", "anvil", "arrow", "ash", "banner", "beacon", "birch", "blade", "bramble", "bridge", "candle", "cedar", "cinder", "cliff",
  "comet", "copper", "crown", "dawn", "drake", "dune", "eagle", "ember", "falcon", "fern", "flint", "forge", "frost", "gale",
  "garnet", "glade", "granite", "harbor", "hawk", "hearth", "helm", "heron", "hollow", "iron", "ivory", "jade", "lantern", "larch",
  "marble", "meadow", "mist", "moss", "oak", "onyx", "otter", "pine", "quarry", "raven", "reed", "ridge", "river", "rowan",
  "saber", "shield", "silver", "slate", "spear", "spruce", "stone", "storm", "summit", "thistle", "thorn", "tide", "torch", "tower",
  "valley", "willow", "wolf", "wren",
];
const makePassword = () => {
  const r = crypto.getRandomValues(new Uint32Array(4));
  return `${WORDS[r[0] % WORDS.length]}-${WORDS[r[1] % WORDS.length]}-${WORDS[r[2] % WORDS.length]}-${100 + (r[3] % 900)}`;
};
async function hash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256));
  return `pbkdf2$100000$${Buffer.from(salt).toString("base64")}$${Buffer.from(bits).toString("base64")}`;
}

// The realms, as any visitor sees them.
const state = await new Promise((ok, fail) => {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/ws", { headers: { Origin: base } });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === "state") { ws.close(); ok(m.state); } };
  ws.onerror = () => fail(new Error("Could not connect"));
});
const { factions: has } = await (await fetch(`${base}/api/login-options`)).json();
const todo = state.factions.filter((f) => !f.npc && !has.includes(f.id)).sort((a, b) => a.name.localeCompare(b.name));

const lines = [], sql = [];
for (const f of todo) {
  const pw = makePassword();
  lines.push(`${f.name}: ${pw}`);
  sql.push(`INSERT INTO faction_passwords (faction, hash) VALUES ('${f.id.replace(/'/g, "''")}', '${await hash(pw)}') ON CONFLICT(faction) DO UPDATE SET hash = excluded.hash, updated_at = datetime('now');`);
}
fs.writeFileSync(outTxt, `Realm passwords for ${base} — generated ${new Date().toISOString().slice(0, 10)}\nSend each player ONLY their own line, by private message.\n\n${lines.join("\n")}\n`);
fs.writeFileSync(outSql, sql.join("\n") + "\n");
console.log(`${todo.length} realm(s) without a password; ${has.length} already had one. Wrote ${outTxt} and ${outSql}.`);

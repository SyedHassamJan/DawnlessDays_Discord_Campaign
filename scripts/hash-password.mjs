#!/usr/bin/env node
// Print the SQL that sets a realm (or GM) password. Same PBKDF2 format as worker/src/auth.ts.
//   node scripts/hash-password.mjs __gm__ "the gm password"
// then run the printed SQL with:  npx wrangler d1 execute tdd --remote --command "<sql>"   (from worker/)
// Once the GM can log in, set realm passwords from the GM panel instead.
import { webcrypto as crypto } from "node:crypto";

const [faction, password] = process.argv.slice(2);
if (!faction || !password) {
  console.error('usage: node scripts/hash-password.mjs <faction|__gm__> "<password>"');
  process.exit(1);
}
const ITER = 100_000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITER }, key, 256));
const hash = `pbkdf2$${ITER}$${Buffer.from(salt).toString("base64")}$${Buffer.from(bits).toString("base64")}`;
console.log(`INSERT INTO faction_passwords (faction, hash) VALUES ('${faction.replace(/'/g, "''")}', '${hash}') ON CONFLICT(faction) DO UPDATE SET hash = excluded.hash;`);

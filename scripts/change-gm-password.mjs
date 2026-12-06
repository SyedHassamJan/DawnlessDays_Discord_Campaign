#!/usr/bin/env node
// Change the Game Master password of the live campaign (or the local one with --local).
// Asks for the new password twice without showing it, stores only its PBKDF2 hash in D1, and logs out
// every session made with the old password. Needs `npx wrangler login` once on this computer.
//   node scripts/change-gm-password.mjs [--local]      (or double-click change-gm-password.bat)
import { webcrypto as crypto } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const local = process.argv.includes("--local");

/** Piped (non-terminal) input: one shared queue of lines, so several questions can be answered from one stream. */
const lines = [], waiting = [];
if (!process.stdin.isTTY) {
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) lines.push(buf.slice(0, i).replace(/\r$/, ""));
    while (lines.length && waiting.length) waiting.shift()(lines.shift());
  });
  process.stdin.on("end", () => { while (waiting.length) waiting.shift()(""); });
}

/** Read a line from the terminal without echoing it. */
function ask(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      const done = (x) => { process.stdout.write("\n"); resolve(x); };
      return lines.length ? done(lines.shift()) : waiting.push(done);
    }
    let pw = "";
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding("utf8");
    const onKey = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") { stdin.setRawMode(false); stdin.pause(); stdin.off("data", onKey); process.stdout.write("\n"); return resolve(pw); }
        if (c === "\u0003") { process.stdout.write("\nCancelled.\n"); process.exit(1); }
        if (c === "\u0008" || c === "\u007f") { if (pw) { pw = pw.slice(0, -1); process.stdout.write("\b \b"); } continue; }
        if (c >= " ") { pw += c; process.stdout.write("*"); }
      }
    };
    stdin.on("data", onKey);
  });
}

console.log(`Change the Game Master password — ${local ? "LOCAL dev database" : "LIVE campaign (Cloudflare D1 'tdd')"}\n`);
const pw = await ask("New GM password (at least 10 characters): ");
if (pw.length < 10) { console.error("Too short — use at least 10 characters. Nothing changed."); process.exit(1); }
if (pw.length > 200) { console.error("Too long (200 at most). Nothing changed."); process.exit(1); }
if ((await ask("Type it again: ")) !== pw) { console.error("The two passwords differ. Nothing changed."); process.exit(1); }

const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256));
const hash = `pbkdf2$100000$${Buffer.from(salt).toString("base64")}$${Buffer.from(bits).toString("base64")}`;

// The hash goes through a temporary file, never the command line, and the file is deleted straight after.
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tdd-")), "gm.sql");
fs.writeFileSync(tmp, `INSERT INTO faction_passwords (faction, hash) VALUES ('__gm__', '${hash}') ON CONFLICT(faction) DO UPDATE SET hash = excluded.hash, updated_at = datetime('now');\n`);
console.log("Saving…");
const r = spawnSync("npx", ["wrangler", "d1", "execute", "tdd", local ? "--local" : "--remote", "--file", tmp], {
  cwd: path.join(root, "worker"), encoding: "utf8", shell: process.platform === "win32",
});
fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
if (r.status !== 0) {
  console.error("Could not save the password:\n" + (r.stderr || r.stdout || "").trim());
  console.error("\nIf it says you are not logged in, run:  cd worker  then  npx wrangler login");
  process.exit(1);
}
console.log("Done. The GM password is changed; anyone logged in as GM with the old one is logged out.");

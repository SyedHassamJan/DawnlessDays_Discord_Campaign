#!/usr/bin/env node
// Copy the old map's hand-checked unit portraits into the site and link them to the built-in units.
//   node scripts/import-unit-icons.mjs [path/to/reconquista-main/assets/codex_icons.js]
// Reads the file as text only (never runs it): each `"key":"data:image/webp;base64,…"` becomes
// web/public/units/<key>.webp, and CODEX_ICON_MAP {unitKey: iconKey} sets `img` on rules/data/codex.json.
// A picture the GM uploads in the Workshop replaces these.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = process.argv[2] || path.join(root, "..", "reconquista-main", "assets", "codex_icons.js");
const text = fs.readFileSync(src, "utf8");

const block = (name) => {
  const i = text.indexOf(`${name}={`);
  if (i < 0) throw new Error(`${name} not found in ${src}`);
  return text.slice(i, text.indexOf("};", i));
};
const KEY = /^[a-z0-9_]{1,80}$/;
const icons = {};
for (const m of block("CODEX_ICONS").matchAll(/"([^"]+)":"data:image\/webp;base64,([A-Za-z0-9+/=]+)"/g)) {
  if (!KEY.test(m[1])) continue;
  const bytes = Buffer.from(m[2], "base64");
  // must really be WebP: "RIFF" .... "WEBP"
  if (bytes.length > 64 * 1024 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") continue;
  icons[m[1]] = bytes;
}
const map = {};
for (const m of block("CODEX_ICON_MAP").matchAll(/"([^"]+)":"([^"]+)"/g)) if (icons[m[2]]) map[m[1]] = m[2];

const out = path.join(root, "web", "public", "units");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const used = new Set();
const codexPath = path.join(root, "rules", "data", "codex.json");
const codex = JSON.parse(fs.readFileSync(codexPath, "utf8"));
for (const u of codex.units) {
  const k = map[u.key];
  if (k) { u.img = `/units/${k}.webp`; used.add(k); } else delete u.img;
}
for (const k of used) fs.writeFileSync(path.join(out, `${k}.webp`), icons[k]);
fs.writeFileSync(codexPath, JSON.stringify(codex) + "\n");
const kb = [...used].reduce((t, k) => t + icons[k].length, 0) / 1024;
console.log(`${Object.keys(icons).length} portraits read; ${codex.units.filter((u) => u.img).length}/${codex.units.length} units linked; ${used.size} files (${kb.toFixed(0)} KB) in web/public/units`);

// UI smoke check: opens the site as a VISITOR (no login, changes nothing in the campaign) and checks the
// things that have broken before. Safe to run against the live site.
//
//   node scripts/ui-check.mjs                                   # local: http://127.0.0.1:8787
//   node scripts/ui-check.mjs https://tdd-live.crokator0012.workers.dev
//
// Needs the dev dependency playwright-core (npm install) and a Chromium-type browser: it uses Playwright's own
// Chromium if one is installed, otherwise Microsoft Edge or Google Chrome. Screenshots go to scripts/.ui-check/.
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const url = (process.argv[2] || "http://127.0.0.1:8787").replace(/\/?$/, "/");
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), ".ui-check");
fs.mkdirSync(outDir, { recursive: true });

async function launch() {
  const pw = path.join(process.env.LOCALAPPDATA || "", "ms-playwright");
  const own = fs.existsSync(pw) && fs.readdirSync(pw).filter((d) => d.startsWith("chromium-")).sort().pop();
  const exe = own && path.join(pw, own, "chrome-win", "chrome.exe");
  const args = ["--autoplay-policy=user-gesture-required"];
  if (exe && fs.existsSync(exe)) return chromium.launch({ executablePath: exe, args });
  for (const channel of ["msedge", "chrome"]) {
    try { return await chromium.launch({ channel, args }); } catch { /* try the next */ }
  }
  throw new Error("No Chromium, Edge or Chrome found. Run: npx playwright-core install chromium");
}

let failed = 0;
const check = (ok, label, detail = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`); };

const browser = await launch();

async function open(viewport) {
  const pg = await browser.newPage({ viewport });
  const errors = [];
  pg.on("pageerror", (e) => errors.push(String(e)));
  pg.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  // Count sounds actually started.
  await pg.addInitScript(() => {
    window.__sounds = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { window.__sounds++; return start.apply(this, a); };
  });
  await pg.goto(url, { timeout: 60_000 });
  await pg.getByText("Watch as a visitor").click({ timeout: 60_000 });
  await pg.locator(".map canvas").waitFor();
  await pg.waitForTimeout(2500); // map images
  return { pg, errors };
}
const pageSize = (pg) => pg.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight }));
const shifted = (pg) => pg.evaluate(() => document.querySelector(".body").scrollLeft + document.querySelector(".body").scrollTop);
const sounds = (pg) => pg.evaluate(() => window.__sounds);

/** Find a host badge near the map centre (the cursor turns into a hand over one). */
async function findBadge(pg) {
  const box = await pg.locator(".map canvas").boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  for (let dy = 5; dy < 60; dy += 3) for (let dx = -90; dx <= 90; dx += 6) {
    await pg.mouse.move(cx + dx, cy + dy);
    if (await pg.locator(".map canvas").evaluate((c) => c.style.cursor) === "pointer") return [cx + dx, cy + dy];
  }
  return null;
}

// 1. The page never scrolls: the closed side panel must not widen it (bug fixed 2026-12-07).
for (const vp of [{ width: 1920, height: 900 }, { width: 1366, height: 768 }, { width: 420, height: 860 }]) {
  const { pg } = await open(vp);
  const closed = await pageSize(pg);
  await pg.getByRole("button", { name: "📖 Chronicle" }).click();
  await pg.waitForTimeout(500);
  const opened = await pageSize(pg);
  const fits = (s) => s.sw === s.cw && s.sh === s.ch;
  check(fits(closed) && fits(opened), `page fits the screen at ${vp.width}×${vp.height}`, fits(closed) && fits(opened) ? "" : `closed ${JSON.stringify(closed)} open ${JSON.stringify(opened)}`);
  await pg.close();
}

// 2. Main flow on a desktop screen.
const { pg, errors } = await open({ width: 1500, height: 860 });
check((await pg.locator("aside.side.open").count()) === 0, "side panel starts closed");
check((await pg.locator(".ledger").count()) === 1, "realms ledger is shown");

let n = await sounds(pg);
await pg.getByRole("button", { name: "settlement", exact: true }).click();
await pg.waitForTimeout(500);
check((await sounds(pg)) === n + 1, "a button click plays one sound");
await pg.getByRole("button", { name: "political", exact: true }).click();

// Open Isengard (4 hosts), then close the panel: it keeps Isengard inside, which used to trigger the sideways shift.
n = await sounds(pg);
await pg.getByPlaceholder("Find a province…").fill("Isengard");
await pg.locator(".search li").first().dispatchEvent("mousedown");
await pg.waitForTimeout(600);
check((await pg.locator("aside.side.open").count()) === 1, "search result opens the province panel");
check((await sounds(pg)) > n, "picking a search result plays a sound");
await pg.getByLabel("Close panel").click();
await pg.waitForTimeout(500);
check((await pg.locator("aside.side.open").count()) === 0, "✕ closes the side panel");

const badge = await findBadge(pg);
check(!!badge, "a host badge is clickable on the map");
if (badge) {
  n = await sounds(pg);
  await pg.mouse.click(...badge);
  await pg.waitForTimeout(600);
  check((await pg.locator(".armybar").count()) === 1, "badge click opens the unit strip");
  check((await pg.locator("aside.side.open").count()) === 0, "badge click does NOT open the side panel");
  check((await shifted(pg)) === 0, "badge click does not shift the map sideways");
  check((await sounds(pg)) === n + 1, "badge click plays one sound");
  const cards = await pg.locator(".ucard").count();
  check(cards === 20, "unit strip has 20 slots", `${cards}`);
  await pg.locator(".ucard:not(.empty)").first().hover();
  await pg.waitForTimeout(200);
  check((await pg.locator(".utip").count()) === 1, "hovering a unit card shows its info box");
  await pg.screenshot({ path: path.join(outDir, "unit-strip.png") });
  await pg.mouse.click(...badge);
  await pg.waitForTimeout(300);
  check((await pg.locator(".armybar").count()) === 0, "clicking the badge again closes the unit strip");
}
await pg.screenshot({ path: path.join(outDir, "map.png") });
check(errors.length === 0, "no errors in the browser console", errors.slice(0, 3).join(" | "));
await browser.close();

console.log(`\n${failed ? `${failed} check(s) FAILED` : "All checks passed"}. Screenshots: ${outDir}`);
process.exit(failed ? 1 : 0);

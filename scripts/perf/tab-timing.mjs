// Times a click on each sidebar tab until the new page's content is on screen.
import { chromium } from "../../apps/web/node_modules/playwright-core/index.mjs";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const label = process.argv[2] || "run";
const b = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
await p.goto(`${BASE}/sign-in`);
await p.fill('input[name="email"]', "demo@trackr.test");
await p.fill('input[name="password"]', process.env.DEMO_PASSWORD);
await p.click('button[type="submit"]');
await p.waitForURL((u) => !u.pathname.startsWith("/sign-in"), { timeout: 20000 });
await p.waitForLoadState("networkidle");
const tabs = [
  ["/properties", "table.tbl"], ["/debt", "h1"], ["/bank", "h1"], ["/development", "h1"],
  ["/insights", "h1"], ["/collections", "h1"], ["/", "#risk"], ["/settings", "h1"],
];
const results = {};
for (let round = 0; round < 4; round++) {
  for (const [href, sel] of tabs) {
    await p.waitForTimeout(300);
    const t0 = Date.now();
    await p.click(`nav[aria-label="Main"] a[href="${href}"]`);
    // "Feedback": anything on screen reacts (link marked current or a loading state).
    await p.waitForFunction((h) => document.querySelector(`nav[aria-label="Main"] a[href="${h}"]`)?.getAttribute("aria-current") === "page" || document.querySelector(".route-loading"), href, { timeout: 15000, polling: 16 });
    const fb = Date.now() - t0;
    await p.waitForURL((u) => u.pathname === href, { timeout: 15000 });
    await p.waitForFunction(([h, s]) => location.pathname === h && document.querySelector(`main ${s}`) && !document.querySelector(".route-loading"), [href, sel], { timeout: 15000, polling: 16 });
    const done = Date.now() - t0;
    (results[href] ??= []).push([fb, done]);
  }
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const rows = Object.entries(results).map(([h, v]) => ({ tab: h, firstClickMs: v[0][1], warmMedianMs: med(v.slice(1).map((x) => x[1])), feedbackMedianMs: med(v.map((x) => x[0])) }));
console.log(JSON.stringify({ label, rows }, null, 1));
await b.close();

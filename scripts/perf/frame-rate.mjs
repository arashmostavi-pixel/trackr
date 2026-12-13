// Records every animation frame during tab switches (loading placeholder fade + shimmer) and
// while scrolling a long page, and reports the frame rate in the worst 250 ms window.
import { chromium } from "../../apps/web/node_modules/playwright-core/index.mjs";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const b = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.goto(`${BASE}/sign-in`);
await p.fill('input[name="email"]', "demo@trackr.test");
await p.fill('input[name="password"]', process.env.DEMO_PASSWORD);
await p.click('button[type="submit"]');
await p.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
await p.waitForLoadState("networkidle");
const record = () => p.evaluate(() => { window.__f = []; const tick = (t) => { window.__f.push(t); if (window.__f.length < 2000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
const report = (label) => p.evaluate((label) => {
  const f = window.__f; const span = f[f.length - 1] - f[0];
  let worst = Infinity, worstGap = 0;
  for (let i = 1; i < f.length; i++) worstGap = Math.max(worstGap, f[i] - f[i - 1]);
  for (let s = f[0]; s + 250 <= f[f.length - 1]; s += 50) { const n = f.filter((t) => t >= s && t < s + 250).length; worst = Math.min(worst, n * 4); }
  return `${label}: avg ${Math.round((f.length - 1) / (span / 1000))} fps, worst 250 ms window ${worst === Infinity ? "n/a" : worst} fps, longest frame ${Math.round(worstGap)} ms`;
}, label);
const out = [];
for (const href of ["/properties", "/", "/debt", "/collections"]) {
  await record();
  await p.click(`nav[aria-label="Main"] a[href="${href}"]`);
  await p.waitForTimeout(1500);
  out.push(await report(`switch to ${href}`));
}
await p.goto(`${BASE}/`); await p.waitForLoadState("networkidle");
await record();
for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 400); await p.waitForTimeout(80); }
await p.waitForTimeout(300);
out.push(await report("scroll Portfolio page"));
console.log(out.join("\n"));
await b.close();

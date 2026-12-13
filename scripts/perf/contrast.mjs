// Contrast of the key text/background pairs, measured from the live stylesheet in both themes.
import { chromium } from "../../apps/web/node_modules/playwright-core/index.mjs";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const pairs = [
  ["--ink", "--bg"], ["--ink-2", "--bg"], ["--ink-3", "--bg"], ["--ink-3", "--panel-2"], ["--ink-3", "--canvas"],
  ["--nav-ink", "--canvas"], ["--nav-dim", "--canvas"], ["--nav-on-ink", "--nav-on"], ["--on-accent", "--accent"], ["--accent", "--bg"],
  ["--good", "--bg"], ["--warn", "--bg"], ["--bad", "--bg"], ["--good-ink", "--good-soft"], ["--warn-ink", "--warn-soft"], ["--bad-ink", "--bad-soft"],
  ["--accent-ink", "--accent-soft"], ["--tip-ink", "--tip-bg"], ["--u-let-ink", "--u-let"], ["--u-exp-ink", "--u-exp"], ["--u-arr-ink", "--u-arr"], ["--u-under-ink", "--u-under"], ["--u-vacant-ink", "--u-vacant"],
];
const b = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });
for (const theme of ["light", "dark"]) {
  const p = await (await b.newContext({ colorScheme: theme })).newPage();
  await p.goto(`${BASE}/sign-in`);
  const rows = await p.evaluate((pairs) => {
    const c = document.createElement("canvas"); c.width = c.height = 1; const x = c.getContext("2d", { willReadFrequently: true });
    const rgb = (t) => { x.clearRect(0, 0, 1, 1); x.fillStyle = "#fff"; x.fillRect(0, 0, 1, 1); x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(t).trim(); x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    return pairs.map(([fg, bg]) => { const a = lum(rgb(fg)), z = lum(rgb(bg)); const r = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05); return [fg, bg, r.toFixed(2)]; });
  }, pairs);
  console.log(`-- ${theme}`);
  for (const [fg, bg, r] of rows) console.log(`${Number(r) < 4.5 ? "LOW " : "ok  "}${r.padStart(6)}  ${fg} on ${bg}`);
}
await b.close();

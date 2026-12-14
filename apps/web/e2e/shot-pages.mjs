import { chromium } from "playwright-core";
const BASE = "http://localhost:3000";
const out = process.argv[2] ?? "/tmp/shots";
const b = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? "chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("response", (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`));
await page.goto(`${BASE}/sign-in`);
await page.fill("input[name=email]", "demo@trackr.test"); await page.fill("input[name=password]", process.env.DEMO_PASSWORD);
await page.click("button[type=submit]"); await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
const tall = async () => { const h = await page.evaluate(() => Math.max(...[...document.querySelectorAll("*")].map((e) => e.scrollHeight))); await page.setViewportSize({ width: 1440, height: Math.min(h + 40, 9000) }); };
for (const [name, url] of process.argv.slice(3).map((x) => x.split("="))) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${BASE}${url}`); await page.waitForSelector("h1"); await tall();
  await page.screenshot({ path: `${out}/${name}.png` });
}
console.log("errors", JSON.stringify(errors));
await b.close();

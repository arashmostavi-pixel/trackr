// Screenshots of the Risks tab for a visual check. Not part of the test suite.
import { chromium } from "playwright-core";
const BASE = process.env.BASE ?? "http://localhost:3000";
const out = process.argv[2] ?? "/tmp/shots";
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? "chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB" });
await ctx.addCookies([{ name: "trackr_locale", value: process.env.LOC ?? "en", url: BASE }]);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
await page.goto(`${BASE}/sign-in`);
await page.fill('input[name="email"]', "demo@trackr.test");
await page.fill('input[name="password"]', process.env.DEMO_PASSWORD);
await page.click('button[type="submit"]');
await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"), { timeout: 15000 });
/** The app scrolls inside its panel: grow the window to the panel's height so the whole page is captured. */
async function tall() {
  await page.setViewportSize({ width: 1440, height: 900 });
  const h = await page.evaluate(() => Math.max(...[...document.querySelectorAll("*")].map((e) => e.scrollHeight)));
  await page.setViewportSize({ width: 1440, height: Math.min(h + 40, 16000) });
  await page.waitForTimeout(300);
}
const t0 = Date.now();
await page.goto(`${BASE}/risk`);
await page.waitForSelector("h1");
console.log("risk page ms", Date.now() - t0);
await tall();
await page.screenshot({ path: `${out}/risk-full.png`, fullPage: false });
const first = await page.locator(".risk-heat tbody a").first().getAttribute("href");
const t1 = Date.now();
await page.goto(`${BASE}${first}`);
await page.waitForSelector("h1");
console.log("property page ms", Date.now() - t1);
await tall();
await page.screenshot({ path: `${out}/risk-prop.png`, fullPage: false });
const unit = await page.locator("#units tbody a").first().getAttribute("href");
await page.goto(`${BASE}${unit}`);
await page.waitForSelector("h1");
await tall();
await page.screenshot({ path: `${out}/risk-unit.png`, fullPage: false });
await page.goto(`${BASE}/risk/settings`);
await page.waitForSelector("h1");
await tall();
await page.screenshot({ path: `${out}/risk-settings.png`, fullPage: false });
console.log("errors", JSON.stringify(errors));
await browser.close();

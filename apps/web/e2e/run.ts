/**
 * End-to-end check in a real browser against a running app and a seeded database.
 *   pnpm db:migrate && pnpm db:seed && pnpm demo:user && pnpm --filter @trackr/web build && start, then `pnpm e2e`
 * Covers: sign-in, two-factor, dashboard, drill-down, insights, import, manual data entry,
 * share links, read-only role and isolation between organizations.
 */
import { createServer } from "node:http";
import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, databaseUrl, schema, withOrg } from "@trackr/db";
import { sql } from "drizzle-orm";
import { DEMO_ORG_ID } from "@trackr/db/seed";
import { hashPassword } from "better-auth/crypto";
import ExcelJS from "exceljs";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { issueInvoice } from "@trackr/domain/efactura-jobs";
import { startFakeBank } from "./fake-bank";
import { startFakeAnaf } from "./fake-anaf";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.DEMO_PASSWORD ?? "";
const SHOTS = process.env.E2E_SHOTS ?? join(tmpdir(), "trackr-shots");
const step = (name: string) => console.log(`  ✓ ${name}`);

function totp(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get("secret")!;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto(`${BASE}/sign-in`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
}

/**
 * Signs in and waits to leave the sign-in page. The app rate-limits sign-in attempts per
 * address, and this test signs in many times in a row, so a refused attempt is retried.
 */
async function signInOk(page: Page, email: string, password: string) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await signIn(page, email, password);
    try {
      await page.waitForURL((u) => !u.pathname.startsWith("/sign-in"), { timeout: 8000 });
      return;
    } catch {
      await page.waitForTimeout(12_000);
    }
  }
  throw new Error(`could not sign in as ${email}`);
}

async function newContext(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", ignoreHTTPSErrors: true });
  await ctx.addCookies([{ name: "trackr_locale", value: "en", url: BASE }]);
  return ctx;
}

/** A second user with their own empty organization, and a read-only viewer of the demo organization. */
async function createUsers() {
  const app = createDb(databaseUrl("app"));
  const auth = createDb(databaseUrl("auth"));
  const tag = randomUUID().slice(0, 8);
  const other = { id: randomUUID(), email: `other-${tag}@example.test`, orgId: randomUUID() };
  const viewer = { id: randomUUID(), email: `viewer-${tag}@example.test` };
  const hash = await hashPassword(PASSWORD);
  try {
    for (const u of [other, viewer]) {
      await auth.db.insert(schema.appUser).values({ id: u.id, email: u.email, name: u.email.split("@")[0]!, emailVerified: true });
      await auth.db.insert(schema.authAccount).values({ userId: u.id, providerId: "credential", accountId: u.id, password: hash });
    }
    await withOrg(app.db, { orgId: other.orgId, userId: other.id }, async (tx) => {
      await tx.insert(schema.organization).values({ id: other.orgId, name: `Other Org ${tag}`, defaultLocale: "en" });
      await tx.insert(schema.membership).values({ orgId: other.orgId, userId: other.id, role: "owner" });
    });
    await withOrg(app.db, { orgId: DEMO_ORG_ID }, (tx) => tx.insert(schema.membership).values({ orgId: DEMO_ORG_ID, userId: viewer.id, role: "viewer" }));
  } finally {
    await app.pool.end();
    await auth.pool.end();
  }
  return { other, viewer };
}

async function rentRollFile(): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRows([
    ["Valuta", "EUR"],
    [],
    ["Nr crt", "Obiectiv", "Nume chirias", "CUI", "Suprafata inchiriata (mp)", "Valoare lunara chirie (fara TVA)", "Valoare lunara mentenanta (fara TVA)", "Chirie/mp", "Total chirie+mentenanta", "Perioada contractuala", "Comentarii"],
    [1, "E2E", "Alfa Farm SRL", "RO90000014", "108MP", "2300 EUR", null, 21.3, 2300, "28.06.2025-27.06.2031", null],
    [2, "E2E", "Beta Retail SA", 90000022, "926.52 MP.", "10000 EUR", 400, 10.79, 10400, "01.11.2021-31.10.2035", null],
    [3, "E2E", "Gama Soft SRL", "RO90000030", "540 MP.", "2882 EUR", null, 4.97, 2882, "30.01.2007-312.12.20231", null],
    [4, "E2E", "Ion Exemplu", "1800101123456", 23, 76, 37, "3,3", 113, "31.12.2027", null],
    [5, "E2E", "Beta Retail SA", 90000022, 142, 540, 156, 3.8, 696, "31.12.2027", null],
    [6, "E2E", "Liber", null, "75 MP", null, null, null, null, null, null],
    [null, null, null, null, "Total", "Total", "Total", "Total", "Total"],
  ]);
  const path = join(tmpdir(), `e2e-rent-roll-${Date.now()}.xlsx`);
  writeFileSync(path, Buffer.from(await wb.xlsx.writeBuffer()));
  return path;
}

/**
 * Pages now show a loading placeholder the moment a link is clicked, so the address changes
 * before the content arrives. Every waitForURL in this test also waits for the placeholder to go.
 */
function settled<P extends import("playwright-core").Page>(p: P): P {
  const original = p.waitForURL.bind(p) as (url: unknown, opts?: unknown) => Promise<void>;
  p.waitForURL = (async (url: unknown, opts?: unknown) => {
    await original(url, opts);
    await p.waitForFunction(() => !document.querySelector(".route-loading"), undefined, { timeout: 20_000 });
  }) as P["waitForURL"];
  return p;
}

/**
 * A stand-in for the AI service: the first call asks for the portfolio_summary tool, the second
 * answers with the value that tool returned, so the test can check the number came from Nerva.
 */
function startFakeAi(): { close: () => void; calls: { tools: number; key: string | undefined; system: string; stream: boolean }[] } | null {
  const url = process.env.ANTHROPIC_BASE_URL;
  if (!url || !/localhost:3999/.test(url)) return null;
  const calls: { tools: number; key: string | undefined; system: string; stream: boolean }[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as { tools?: unknown[]; system?: string; stream?: boolean; messages?: { role: string; content: unknown }[] };
      calls.push({ tools: body.tools?.length ?? 0, key: req.headers["x-api-key"] as string | undefined, system: body.system ?? "", stream: body.stream === true });
      const last = body.messages?.at(-1);
      const result = Array.isArray(last?.content) ? (last!.content as { type: string; content?: string }[]).find((c) => c.type === "tool_result") : undefined;
      res.setHeader("content-type", "text/event-stream");
      const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev("message_start", { message: { id: "m1", role: "assistant", content: [] } });
      if (!result) {
        ev("content_block_start", { index: 0, content_block: { type: "tool_use", id: "t1", name: "portfolio_summary", input: {} } });
        ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: "{}" } });
        ev("content_block_stop", { index: 0 });
        ev("message_delta", { delta: { stop_reason: "tool_use" } });
      } else {
        const value = (JSON.parse(result.content ?? "{}") as { value?: number }).value;
        ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "The portfolio is worth " } });
        ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: `**${value} EUR**.\n\n<<follow-ups>>\n- How much debt is there?\n- Which property is largest?` } });
        ev("content_block_stop", { index: 0 });
        ev("message_delta", { delta: { stop_reason: "end_turn" } });
      }
      ev("message_stop", {});
      res.end();
    });
  });
  server.listen(3999);
  return { close: () => server.close(), calls };
}

async function main() {
  if (PASSWORD.length < 12) throw new Error("DEMO_PASSWORD is not set");
  const fakeAi = startFakeAi();
  const fakeAnaf = /localhost:3998/.test(process.env.ANAF_API_URL ?? "") ? startFakeAnaf(3998) : null;
  const fakeBank = /localhost:3997/.test(process.env.ENABLEBANKING_API_URL ?? "") ? startFakeBank(3997, process.env.ENABLEBANKING_KEY_FILE!) : null;
  mkdirSync(SHOTS, { recursive: true });
  const users = await createUsers();
  const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? "chrome", args: ["--no-sandbox"] });
  const errors: string[] = [];
  let fileUrl = "";
  try {
    const ctx = await newContext(browser);
    const page = settled(await ctx.newPage());
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/favicon|Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));

    console.log("sign-in");
    await page.goto(`${BASE}/`);
    await page.waitForURL(/\/sign-in/);
    step("an unauthenticated visitor is sent to the sign-in page");
    {
      // With the animation on: typing at once finishes it, a wrong password says so, a right one opens the app.
      const actx = await newContext(browser);
      await actx.addInitScript(() => localStorage.setItem("trackr.intro", "force"));
      const a = await actx.newPage();
      await a.goto(`${BASE}/sign-in`);
      assert.match((await a.getAttribute(".as", "data-phase")) ?? "", /splash|in/);
      await a.keyboard.type("x");
      await a.waitForSelector('.as[data-phase="rest"]', { timeout: 1500 });
      await a.fill('input[name="email"]', "nobody@example.test");
      await a.fill('input[name="password"]', "not-the-password");
      await a.click("button.as-eye");
      assert.equal(await a.getAttribute('input[name="password"]', "type"), "text");
      await a.click("button[type=submit]");
      await a.waitForSelector("text=The email or password is not right.");
      await actx.close();
      step("the sign-in animation ends at the first key, and a wrong password is explained");
    }
    await signIn(page, "demo@trackr.test", "definitely-the-wrong-password");
    await page.waitForSelector('[role="alert"]');
    step("a wrong password is refused");
    await signInOk(page, "demo@trackr.test", PASSWORD);
    await page.waitForSelector("h1:has-text('Portfolio overview')");
    step("the demo user signs in");

    console.log("portfolio overview");
    await page.waitForFunction(() => document.querySelectorAll(".card svg").length >= 1, null, { timeout: 20_000 }).catch(() => {});
    assert.ok((await page.locator(".card svg").count()) >= 1, "the income chart");
    assert.equal(await page.locator(".kpi").count(), 0, "the overview stops at the headline figures");
    await page.goto(`${BASE}/analysis/figures`);
    assert.ok((await page.locator(".kpi").count()) >= 15, "KPI tiles");
    assert.equal(await page.locator(".kpi .val", { hasText: "NaN" }).count(), 0, "no NaN");
    await page.waitForFunction(() => document.querySelectorAll(".card svg").length >= 3, null, { timeout: 20_000 }).catch(() => {});
    assert.ok((await page.locator(".card svg").count()) >= 3, "charts rendered");
    const tip = await page.locator(".kpi .tip").first().getAttribute("data-tip");
    assert.ok(tip && tip.length > 30, "metric definition tooltip");
    await page.goto(`${BASE}/`);
    assert.ok((await page.locator(".todo li").count()) >= 3, "to-do list");
    assert.ok((await page.locator(".brief-text dd").count()) >= 4, "briefing sentences");
    assert.ok((await page.locator(".headline .hl").count()) >= 5, "headline figures");
    await page.screenshot({ path: join(SHOTS, "overview.png"), fullPage: true });
    step("KPIs, charts, definitions and top insights render");
    await page.selectOption("#compare", "qoq");
    // a full page load (a GET form): wait for it from before the click
    await Promise.all([page.waitForURL(/compare=qoq/), page.click('form.titleblock button[type="submit"]')]);
    assert.ok((await page.locator(".hl .chip").count()) > 3, "comparison chips");
    step("the period comparison switches to quarter on quarter");
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("a.btn:has-text('Excel')")]);
    assert.match(download.suggestedFilename(), /^nerva-portfolio-.*\.xlsx$/);
    step("the Excel export downloads");

    console.log("property drill-down");
    await page.click("table.tbl a.link:has-text('Aviatorilor')");
    await page.waitForSelector(".stack .u");
    assert.equal(await page.locator(".stack .u:not(:has-text('E2E'))").count(), 24, "stacking plan units");
    await page.locator(".stack .u.let").first().click();
    await page.waitForSelector("#unit");
    assert.ok(await page.locator("#unit").innerText().then((s) => /Tenant/.test(s) && /Lease/.test(s)), "unit and lease detail");
    await page.screenshot({ path: join(SHOTS, "property.png"), fullPage: true });

    console.log("map, property overview, photos and heatmaps");
    const propertyUrl = page.url().split("?")[0]!;
    assert.ok(await page.locator(".hero .facts").innerText().then((t) => /Sector 1/.test(t) && /2009/.test(t)), "overview facts: address and year built");
    await page.waitForSelector(".hero-map .map[data-ready]", { timeout: 20_000 });
    assert.equal(await page.locator(".hero-map .map-pin").count(), 1, "the property is pinned on its own map");
    const png = join(tmpdir(), `trackr-photo-${randomUUID()}.png`);
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    await page.setInputFiles('form:has(input[name="kind"][value="photo"]) input[type="file"]', png);
    await page.waitForTimeout(500);
    await page.click('form:has(input[name="kind"][value="photo"]) button[type="submit"]');
    await page.waitForSelector(".hero-photo img");
    assert.ok((await page.locator(".gallery figure").count()) >= 1, "the photo is in the gallery");
    const photoSrc = await page.locator(".hero-photo img").getAttribute("src");
    const photoRes = await page.request.get(`${BASE}${photoSrc}`);
    assert.equal(photoRes.status(), 200, "the cover photo is served");
    step("a photo uploads and becomes the cover");

    await page.goto(`${propertyUrl}/edit`);
    await page.fill('input[name="coordinates"]', "not a place");
    await page.click('form:has(input[name="coordinates"]) button[type="submit"]');
    await page.waitForSelector(".notice.err");
    await page.fill('input[name="coordinates"]', "https://www.google.com/maps/place/X/@44.46,26.08,17z/data=!3d44.4671!4d26.0872");
    await page.click('form:has(input[name="coordinates"]) button[type="submit"]');
    await page.waitForURL((u) => !u.pathname.endsWith("/edit"));
    await page.goto(`${propertyUrl}/edit`);
    assert.equal(await page.inputValue('input[name="coordinates"]'), "44.4671, 26.0872", "a pasted Google Maps link becomes the position");
    step("a pasted map link sets the position; nonsense is refused");

    await page.goto(`${BASE}/properties`);
    await page.waitForSelector(".map-sheet .map[data-ready]", { timeout: 20_000 });
    assert.ok((await page.locator(".map-sheet .map .map-pin").count()) >= 8, "every placed property has a pin");
    await page.locator(".map-sheet .map .map-pin").first().click();
    await page.waitForSelector(".map-card a.link");
    assert.ok((await page.locator(".prop-cell img").count()) >= 1, "the list shows the cover photo");
    await page.screenshot({ path: join(SHOTS, "map.png"), fullPage: true });
    step("the map shows a pin per property and a card on click");

    await page.goto(`${BASE}/`);
    await page.waitForSelector("#risk + section table.heat");
    assert.equal(await page.locator("#risk + section table.heat thead th").count(), 8, "risk heatmap: property + seven signs");
    assert.ok((await page.locator("#risk + section td.hm.bad, #risk + section td.hm.warn, #risk + section td.hm.good").count()) >= 20, "risk cells are graded");
    assert.ok((await page.locator("#expiries td.hm").count()) >= 30, "lease-ending heatmap cells");
    step("both heatmaps render with graded cells");

    console.log("search and table tools");
    await page.keyboard.press("Control+k");
    await page.waitForSelector("dialog.search[open]");
    await page.keyboard.type("aviat");
    await page.waitForSelector("#search-results li.on .sr-label:has-text('Aviatorilor')");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/properties\/[0-9a-f-]{36}/);
    step("Ctrl+K search finds a property and opens it");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("liquidity");
    await page.waitForSelector("#search-results li.on .sr-label:has-text('Liquidity')");
    await page.keyboard.press("Escape");
    step("search also finds pages inside Analysis");
    await page.goto(`${BASE}/properties`);
    await page.fill(".filters input[type=text]", "militari");
    assert.equal(await page.locator("a.prop-cell").count(), 1, "the filter narrows the list");
    await page.click("button:has-text('Clear filters')");
    await page.click("th button.th-sort:has-text('Value')");
    assert.equal(await page.locator("th[aria-sort='descending']").count(), 1, "a click on a heading sorts by it");
    const firstRow = await page.locator("table.tbl tbody tr").first().innerText();
    assert.match(firstRow, /Aviatorilor/, "the most valuable property comes first");
    step("the property list filters and sorts");
    step("portfolio → property → floor → unit → lease drill-down works");

    console.log("insights");
    await page.goto(`${BASE}/insights`);
    const items = ".group .g-items li";
    const before = await page.locator(items).count();
    assert.ok(before > 10, "findings listed");
    assert.ok((await page.locator(".group .g-v").allInnerTexts()).filter((x) => /\d/.test(x)).length > 3, "groups have impact figures");
    assert.ok((await page.locator(".bands a").count()) === 4, "deadline bands");
    await page.locator(items).first().locator("button:has-text('Dismiss')").click();
    await page.waitForURL(/\/insights/);
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel as string).length === (n as number) - 1, [items, before] as const);
    await page.click("a:has-text('Show dismissed')");
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length >= 1, items);
    await page.screenshot({ path: join(SHOTS, "insights.png"), fullPage: false });
    step("a finding can be dismissed and stays dismissed");
    await page.goto(`${BASE}/insights?band=now`);
    assert.ok((await page.locator(".band-sec").count()) === 1, "one band shown when filtered");
    await page.goto(`${BASE}/insights/rules`);
    const underRented = page.locator("form.card", { hasText: "below market rent" });
    await underRented.locator('input[name="p_thresholdPct"]').fill("5");
    await underRented.locator('button[type="submit"]').click();
    await page.waitForURL(/saved=1/);
    await page.goto(`${BASE}/insights`);
    assert.ok((await page.locator(items).count()) > before - 1, "a stricter threshold finds more");
    step("rule thresholds are configurable per organization");

    console.log("monthly report");
    await page.goto(`${BASE}/reports`);
    await page.waitForSelector(".rep-cover h1");
    assert.ok((await page.locator(".rep-sec").count()) >= 5, "report sections");
    assert.equal(await page.locator(".paper", { hasText: /\bNaN\b/ }).count(), 0, "no NaN in the report");
    const firstMonth = await page.locator(".rep-cover h1 span").innerText();
    const options = await page.locator("#month option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
    await page.selectOption("#month", options[2]!);
    await page.click('form.titleblock button[type="submit"]');
    await page.waitForURL(new RegExp(`month=${options[2]}`));
    assert.notEqual(await page.locator(".rep-cover h1 span").innerText(), firstMonth, "another month");
    assert.ok((await page.locator(".rep-t tfoot").count()) >= 2, "totals rows");
    step("the monthly report opens for this and earlier months");

    console.log("import");
    const file = await rentRollFile();
    const building = `E2E Import ${randomUUID().slice(0, 6)}`;
    for (const round of [1, 2]) {
      await page.goto(`${BASE}/import`);
      await page.setInputFiles('input[name="file"]', file);
      if (round === 1) await page.fill('input[name="newProperty"]', building);
      else await page.selectOption('select[name="propertyId"]', { label: building });
      await page.click('button:has-text("Upload and map columns")');
      await page.waitForURL(/\/import\/[0-9a-f-]{36}/);
      assert.equal(await page.locator('select[name="map_rent"]').inputValue(), "5", "rent column guessed");
      assert.equal(await page.locator(".kpi .val").first().innerText(), "5", "5 valid rows");
      assert.ok((await page.locator("text=cannot be read").count()) >= 1, "the unreadable date is reported");
      await page.click('button:has-text("Apply import")');
      await page.waitForURL(/done=1/);
      const notice = await page.locator(".notice.ok").innerText();
      if (round === 1) assert.match(notice, /4 new, 0 updated, 0 unchanged(; \d tenants created)?; 5 units created; 1 vacant units/);
      else assert.match(notice, /0 new, 0 updated, 4 unchanged; 1 vacant units\./);
    }
    step("a rent roll imports, and importing it again changes nothing");
    await page.locator(".notice.ok a.link").last().click();
    await page.waitForSelector(".stack .u");
    assert.equal(await page.locator(".stack .u").count(), 5);
    assert.equal(await page.locator(".stack .u.vacant").count(), 1);
    const body = await page.locator("body").innerText();
    assert.ok(!body.includes("1800101123456"), "the personal ID number is nowhere on the page");
    step("the imported property shows 4 let units and 1 vacant; the personal ID was not stored");
    const [errorsCsv] = await Promise.all([page.waitForEvent("download"), page.goBack().then(() => page.click("a:has-text('Download error report')"))]);
    assert.match(errorsCsv.suggestedFilename(), /^import-errors-.*\.csv$/);
    step("the error report downloads");

    console.log("other imports");
    const tpl = await page.request.get(`${BASE}/api/import/template/valuations`);
    assert.equal(tpl.status(), 200);
    assert.match(tpl.headers()["content-type"] ?? "", /spreadsheetml/);
    const book = new ExcelJS.Workbook();
    const sheetV = book.addWorksheet("Evaluări");
    sheetV.addRows([["Proprietate", "Data evaluării", "Valoare"], [building, "30.11.2026", 3_000_000]]);
    const bookE = new ExcelJS.Workbook();
    bookE.addWorksheet("Cheltuieli").addRows([
      ["Proprietate", "Furnizor", "Număr factură", "Data facturii", "Categorie", "Valoare fără TVA", "TVA"],
      [building, "Energie E2E SA", "E-1", "10.11.2026", "Utilități", 1500, 315],
      [building, "Paza E2E SRL", "P-1", "12.11.2026", "Pază", 900, 189],
    ]);
    for (const [key, wb, expected] of [["valuations", book, /1 new/], ["expenses", bookE, /2 new, 0 updated, 0 unchanged/]] as const) {
      const path = join(tmpdir(), `e2e-${key}-${Date.now()}.xlsx`);
      writeFileSync(path, Buffer.from(await wb.xlsx.writeBuffer()));
      await page.goto(`${BASE}/import?template=${key}`);
      await page.setInputFiles('input[name="file"]', path);
      await page.click('button:has-text("Upload and map columns")');
      await page.waitForURL(/\/import\/[0-9a-f-]{36}/);
      await page.click('button:has-text("Apply import")');
      await page.waitForURL(/done=1/);
      assert.match(await page.locator(".notice.ok").innerText(), expected);
    }
    await page.goto(`${BASE}/properties`);
    await page.click(`a.prop-cell:has-text('${building}')`);
    await page.waitForURL(/\/properties\/[0-9a-f-]{36}/);
    await page.waitForSelector(".kpi");
    assert.match(await page.locator(".kpi").first().innerText(), /€3(\.00?)?m/i);
    step("valuations and expenses import from their templates and show on the property");

    await page.goto(`${BASE}/settings`);
    assert.equal(await page.locator("#orgVat").inputValue(), "21");
    step("the default VAT rate is shown in Settings");

    console.log("manual data entry");
    await page.goto(`${BASE}/data/tenant/new`);
    await page.fill('input[name="name"]', "E2E Manual Tenant SRL");
    await page.click('button:has-text("Save")');
    await page.waitForURL(/\/data\/tenant\?saved=1/);
    await page.click("tr:has-text('E2E Manual Tenant SRL') a:has-text('Edit')");
    await page.fill('input[name="sectorCode"]', "J");
    await page.click('button:has-text("Save")');
    await page.waitForURL(/saved=1/);
    await page.click("tr:has-text('E2E Manual Tenant SRL') a:has-text('Edit')");
    page.once("dialog", (d) => d.accept());
    await page.click('button:has-text("Delete")');
    await page.waitForURL(/deleted=1/);
    assert.equal(await page.locator("tr:has-text('E2E Manual Tenant SRL')").count(), 0);
    step("a record can be created, edited and deleted by hand");

    console.log("collections");
    const later0 = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10);
    await page.goto(`${BASE}/collections`);
    assert.ok((await page.locator(".debtor").count()) > 3, "late tenants listed");
    const debtor = page.locator(".debtor").nth(1);
    const debtorId = (await debtor.getAttribute("id"))!;
    await debtor.locator("summary").click();
    const boxes = await debtor.locator('input[name="chargeId"]').count();
    assert.ok(boxes >= 2, "the tenant's unpaid charges");
    await debtor.locator('input[name="amount"]').fill("abc");
    await debtor.locator('input[name="reference"]').fill("OP 77");
    await debtor.locator("button:has-text('Record amount')").click();
    await page.waitForURL(/error=/);
    await page.waitForFunction((id) => (document.querySelector(`#${id} input[name="reference"]`) as HTMLInputElement | null)?.value === "OP 77", debtorId, { timeout: 5000 });
    assert.ok(await page.locator(".bk-toast.bad, .notice.err").first().isVisible(), "the reason is visible");
    step("a refused form keeps what was typed and says why where it can be seen");
    await page.locator(`#${debtorId} input[name="amount"]`).fill("100,50");
    await page.locator(`#${debtorId} button:has-text('Record amount')`).click();
    await page.waitForURL(/received=/);
    await page.waitForSelector("text=€100.50 recorded");
    await page.goto(`${BASE}/collections`);
    const again = page.locator(`#${debtorId}`);
    await again.locator("summary").click();
    assert.equal(await again.locator('input[name="chargeId"]').count(), boxes, "a part payment leaves the charge open");
    await again.locator('input[name="promisedOn"]').fill(later0);
    await again.locator('form:has(input[name="promisedOn"]) input[name="note"]').fill("E2E promise");
    await again.locator('form:has(input[name="promisedOn"]) button:has-text("Save")').click();
    await page.waitForURL(/promise=1/);
    assert.match(await page.locator(`#${debtorId} summary`).innerText(), /Promised for/, "the promise shows on the line");
    page.once("dialog", (d) => void d.accept());
    const debtorPage = `${BASE}/tenants/${debtorId!.slice(2)}`;
    await page.goto(debtorPage);
    await page.locator("tr", { hasText: "€100.50" }).locator("button:has-text('Undo')").click();
    await page.waitForURL(/undone=1/);
    assert.equal(await page.locator("#account tr", { hasText: "€100.50" }).count(), 0, "the payment is gone");
    page.once("dialog", (d) => void d.accept());
    await page.locator(".timeline li", { hasText: "E2E promise" }).locator("button:has-text('Delete')").click();
    await page.waitForURL(/unnoted=1/);
    assert.equal(await page.locator(".timeline li", { hasText: "E2E promise" }).count(), 0, "the note is gone");
    step("a payment recorded by mistake and a note can be taken back");
    await page.goto(`${BASE}/collections?open=${debtorId!.slice(2)}`);
    assert.doesNotMatch(await page.locator(`#${debtorId} summary`).innerText(), /Promised for/, "deleting its note takes the promise back");
    await page.locator(`#${debtorId} input[name="chargeId"]`).nth(0).check();
    await page.locator(`#${debtorId} button:has-text('Record ticked as paid')`).click();
    await page.waitForSelector("text=1 charge recorded as paid");
    step("charges can be recorded as paid");

    console.log("costs and month-end");
    await page.goto(`${BASE}/costs/new`);
    await page.selectOption('select[name="propertyId"]', { index: 1 });
    await page.selectOption('select[name="costLine"]', "maintenance");
    await page.fill('input[name="supplier"]', "Lift E2E SRL");
    await page.fill('input[name="net"]', "1.250,50");
    await page.fill('input[name="invoiceNo"]', "E2E-9");
    const bill = join(tmpdir(), `e2e-bill-${Date.now()}.pdf`);
    writeFileSync(bill, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await page.setInputFiles('input[name="file"]', bill);
    await page.click('button:has-text("Record cost")');
    await page.waitForURL(/\/costs\?saved=1/);
    const costRow = page.locator("tr:has-text('Lift E2E SRL')");
    assert.match(await costRow.innerText(), /1,250\.50/);
    assert.match(await costRow.innerText(), /file attached/);
    await page.goto(`${BASE}/costs/new`);
    await page.selectOption('select[name="propertyId"]', { index: 1 });
    await page.selectOption('select[name="costLine"]', "maintenance");
    await page.fill('input[name="supplier"]', "lift e2e srl");
    await page.fill('input[name="net"]', "1250");
    await page.fill('input[name="invoiceNo"]', "E2E-9");
    await page.click('button:has-text("Record cost")');
    await page.waitForSelector("text=already recorded");
    step("a cost is recorded with its invoice; the same invoice typed twice is caught");
    const nextMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
    await page.goto(`${BASE}/efactura?month=${nextMonth}`);
    await page.waitForSelector("text=There are no charges for");
    await page.click("button:has-text('Prepare charges for')");
    await page.waitForSelector("text=/\\d+ charges prepared/");
    assert.equal(await page.locator("button:has-text('Prepare charges for')").count(), 0, "no lease is left without charges");
    await page.goto(`${BASE}/month-end`);
    assert.equal(await page.locator(".month-steps li").count(), 6, "six steps");
    step("a month without charges says so and prepares them; the month-end page lists the steps");

    console.log("theme");
    await page.goto(`${BASE}/`);
    await page.click('[data-theme-choice="dark"]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.reload();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "the theme is remembered");
    await page.waitForSelector(".card svg");
    await page.screenshot({ path: join(SHOTS, "overview-dark.png"), fullPage: true });
    await page.click('[data-theme-choice="light"]');
    await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), darkBg, "colours change with the theme");
    step("dark mode switches on, is remembered, and switches back");

    console.log("loans");
    await page.goto(`${BASE}/debt`);
    assert.ok((await page.locator("table.tbl tbody tr").count()) >= 2, "demo loans listed");
    assert.ok((await page.locator(".status").count()) >= 2, "plain-word condition status");
    await page.screenshot({ path: join(SHOTS, "debt.png"), fullPage: true });
    await page.click("a:has-text('Add a loan')");
    const loanName = `E2E loan ${randomUUID().slice(0, 6)}`;
    await page.fill('input[name="name"]', loanName);
    await page.fill('input[name="lender"]', "Banca E2E");
    await page.fill('input[name="facilityAmount"]', "1.200.000");
    await page.fill('input[name="signedOn"]', "2026-01-15");
    await page.fill('input[name="maturityDate"]', "2031-01-15");
    await page.fill('input[name="marginPct"]', "2,75");
    await page.fill('input[name="baseRatePct"]', "2,10");
    await page.selectOption('select[name="paymentFrequencyMonths"]', "3");
    const contract = join(tmpdir(), `e2e-contract-${Date.now()}.pdf`);
    writeFileSync(contract, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await page.setInputFiles('input[name="file"]', contract);
    await page.click('button:has-text("Save loan")');
    await page.waitForURL(/\/debt\/[0-9a-f-]{36}\?saved=1/);
    assert.equal(await page.locator("table.tbl tbody tr").count(), 20, "quarterly schedule over five years");
    assert.match(await page.locator(".facts").innerText(), /4\.85%/);
    const fileLink = page.locator(".file a.link").first();
    assert.match(await fileLink.innerText(), /e2e-contract-.*\.pdf/);
    fileUrl = `${BASE}${await fileLink.getAttribute("href")}`;
    const got = await page.request.get(fileUrl);
    assert.equal(got.status(), 200);
    assert.match((await got.body()).toString(), /^%PDF-1\.4/);
    await page.selectOption('#conditions select[name="kind"]', "ltv");
    await page.fill('#conditions input[name="threshold"]', "65");
    await page.click('#conditions button:has-text("Add")');
    await page.waitForSelector("#conditions .finding");
    await page.screenshot({ path: join(SHOTS, "loan.png"), fullPage: true });
    step("a loan is added in plain words with its contract; the schedule is built and the file downloads");

    console.log("risks");
    await page.goto(`${BASE}/risk`);
    assert.equal(await page.locator(".risk-fam").count(), 6, "six risk families");
    assert.ok((await page.locator(".risk-heat tbody tr").count()) >= 5, "properties side by side");
    assert.ok((await page.locator("a:has-text('risks to decide on')").count()) === 1, "risks point to the one list of decisions");
    assert.equal(await page.locator(".risk-fam .badge:has-text('Act now')").count(), 0, "no alarm words on targets");
    assert.ok((await page.locator("#refinancing table.tbl").first().locator("tbody tr").count()) >= 2, "each loan in the refinancing table");
    step("the Risks tab shows six families, the property heatmap and the refinancing table");
    // One list: record the stage, a note and a day to come back, without leaving it.
    await page.goto(`${BASE}/insights`);
    const lease = page.locator('.g-items li:has(select[name="stage"])').first();
    const leaseKey = (await lease.locator('.gi-act input[name="entity"]').inputValue());
    const count0 = await page.locator(".band-sec .g-items li").count();
    await lease.locator(".gi-act > summary").click();
    await lease.locator('select[name="stage"]').selectOption("contacted");
    await lease.locator('input[name="note"]').fill("E2E: called, wants two more years");
    const later = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await lease.locator('input[name="followUpOn"]').fill(later);
    await lease.locator('button:has-text("Save")').click();
    await page.waitForURL(/decided=/);
    await page.waitForSelector("h2:has-text('Waiting for a date')");
    const waiting = page.locator(`.g-items li:has(input[value="${leaseKey}"])`);
    assert.equal(await waiting.count(), 1, "the item is listed once");
    assert.match(await waiting.innerText(), /Back on .*[\s\S]*contacted[\s\S]*E2E: called/, "stage, note and date are shown");
    assert.equal(await page.locator(".band-sec .g-items li").count(), count0, "nothing is lost from the list");
    await waiting.locator("button:has-text('Bring back now')").click();
    await page.waitForFunction(() => !document.body.innerText.includes("Waiting for a date"));
    step("a decision is recorded in place: renewal stage, note, a day to look again");
    // Signed without new terms: still on the list, because the lease still ends. With them: done.
    const signed = () => page.locator(`.g-items li:has(input[value="${leaseKey}"])`);
    await signed().first().locator(".gi-act > summary").click();
    await signed().first().locator('select[name="stage"]').selectOption("signed");
    await signed().first().locator('button:has-text("Save")').click();
    await page.waitForURL(/decided=1/);
    assert.match(await signed().first().innerText(), /Renewal signed: record the new end date/);
    await signed().first().locator(".gi-act > summary").click();
    const until = `${new Date().getFullYear() + 6}-06-30`;
    const unitHref = BASE + (await signed().first().locator('a:has-text("Extend or change")').getAttribute("href"));
    await signed().first().locator('input[name="newEnd"]').fill(until);
    await signed().first().locator('input[name="newRent"]').fill("99999");
    if (await signed().first().locator('input[name="newBreak"]').count()) await signed().first().locator('input[name="newBreak"]').fill("");
    await signed().first().locator('button:has-text("Save")').click();
    await page.waitForURL(/decided=terms/);
    assert.equal(await signed().count(), 0, "a renewed lease leaves the list");
    await page.goto(unitHref);
    const terms = await page.locator("#unit").innerText();
    assert.ok(!terms.includes("99,999"), "the new rent waits for the old term to end");
    assert.ok(terms.includes(until.slice(0, 4)), "the lease runs to its new end date");
    await page.goto(`${BASE}/insights`);
    step("a signed renewal records its new end date in the same place, and only then leaves the list");
    const gone = page.locator('.g-items li:has(form button:has-text("Dismiss"))').first();
    const goneKey = await gone.locator('.gi-act input[name="entity"]').inputValue();
    await gone.locator('button:has-text("Dismiss")').click();
    await page.waitForURL(/dismissed_n=1/);
    assert.equal(await page.locator(`.g-items input[value="${goneKey}"]`).count(), 0);
    await page.click(".notice.undo button");
    await page.waitForFunction((k) => !!document.querySelector(`.g-items input[value="${k}"]`), goneKey);
    step("dismissing says so and can be undone at once");
    const xlsx = await page.request.get(`${BASE}/api/export/risk`);
    assert.equal(xlsx.status(), 200);
    assert.match(xlsx.headers()["content-type"] ?? "", /spreadsheetml/);
    assert.equal((await xlsx.body()).subarray(0, 2).toString(), "PK");
    step("the risk analysis downloads as an Excel workbook");
    await page.goto(`${BASE}/risk/settings`);
    await page.fill('input[name="l_office_renewal"]', "80");
    await page.fill('input[name="t_topTenant"]', "30");
    await page.click('button:has-text("Save targets and assumptions")');
    await page.waitForURL(/saved=1/);
    assert.equal(await page.inputValue('input[name="l_office_renewal"]'), "80");
    await page.click('button:has-text("Reset to Nerva\'s defaults")');
    await page.waitForURL(/reset=1/);
    assert.equal(await page.inputValue('input[name="l_office_renewal"]'), "65");
    step("targets and leasing assumptions are saved and reset");
    await page.goto(`${BASE}/risk`);
    await page.fill('#refinancing input[name="ml"]', "30");
    await page.click('#refinancing button:has-text("Recalculate")');
    await page.waitForURL(/ml=30/);
    assert.match(await page.locator("#refinancing").innerText(), /set by the value test/);
    await page.click('#stress a:has-text("Severe")');
    await page.waitForURL(/s=severe/);
    assert.match(await page.locator("#stress").innerText(), /Rent falls 20%/);
    step("refinancing assumptions and the stress scenario can be changed");
    await page.goto(`${BASE}/risk`);
    await page.click(`.risk-heat a:has-text("${building}")`);
    await page.waitForURL(/\/risk\/[0-9a-f-]{36}$/);
    await page.click('#profile summary:has-text("Edit the risk profile")');
    await page.selectOption('#profile select[name="epcClass"]', "G");
    await page.selectOption('#profile select[name="seismicClass"]', "RsI");
    await page.fill('#profile input[name="yearBuilt"]', "1962");
    await page.click('#profile button:has-text("Save risk profile")');
    await page.waitForURL(/saved=1/);
    const planText = (await page.locator("#plan").textContent()) ?? "";
    assert.match(planText, /Seismic class RsI/);
    assert.match(planText, /Energy class G\./);
    assert.ok((await page.locator("#plan .plan-item:has-text('Seismic class RsI') .badge.bad").count()) === 1, "RsI is the one red item");
    step("a property's risk profile is saved; RsI needs a decision and class G is planned work");
    const gradeForm = page.locator("#tenants form").first();
    await gradeForm.locator('select[name="grade"]').selectOption("5");
    await gradeForm.locator('button:has-text("Save")').click();
    await page.waitForURL(/graded=1/);
    assert.ok((await page.locator("#income .badge:has-text('5 Distressed')").count()) >= 1, "the grade shows in the tenant table");
    step("a tenant's credit grade is saved");
    await page.locator("#units tbody a").first().click();
    await page.waitForURL(/\/risk\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    await page.waitForSelector("h1:has-text('Unit')");
    assert.match(await page.locator("body").innerText(), /The building's risks/);
    await page.screenshot({ path: join(SHOTS, "risk-unit.png"), fullPage: true });
    step("a unit's risk page opens from its property");

    console.log("tenants");
    await page.goto(`${BASE}/collections`);
    await page.locator(".debtor summary").first().click();
    const owing = page.locator(".debtor[open] a:has-text('Tenant page')").first();
    assert.ok((await owing.count()) === 1, "tenant names in Collections link to their page");
    await owing.click();
    await page.waitForURL(/\/tenants\/[0-9a-f-]{36}$/);
    await page.waitForSelector("#contacts h2");
    const tenantUrl = page.url();
    for (const h of ["Contacts", "Leases", "Account", "Reminders", "History", "Details"]) assert.ok(await page.locator(`section h2:text-is("${h}")`).count(), `the tenant page has ${h}`);
    step("a tenant's name opens its page with contacts, leases, account, reminders and history");
    await page.locator("#contacts details.more:has(summary:text-is('Add a contact'))").evaluate((d) => ((d as HTMLDetailsElement).open = true));
    const addForm = page.locator("#contacts details.more:has(summary:text-is('Add a contact')) form");
    await addForm.locator('input[name="name"]').fill("E2E Contact");
    await addForm.locator('input[name="email"]').fill("e2e.contact@tenant.test");
    await addForm.locator('input[name="phone"]').fill("+40 721 000 111");
    await addForm.locator('button:has-text("Add contact")').click();
    await page.waitForURL(/contact=1/);
    assert.match(await page.locator("#contacts").innerText(), /e2e\.contact@tenant\.test/);
    await page.fill('#history input[name="body"]', "E2E call about the December invoice");
    await page.click('#history button:has-text("Add note")');
    await page.waitForURL(/noted=1/);
    assert.match(await page.locator("#history").innerText(), /E2E call about the December invoice/);
    step("a contact and a note are added to the tenant");
    if (process.env.SMTP_URL) {
      const send = page.locator('#messages form:has(button:has-text("Send statement"))');
      await send.locator('label:has-text("e2e.contact@tenant.test") input').check();
      await send.locator('button:has-text("Send statement")').click();
      // the action either sends (sent=1) or says there was nothing to send: wait for one of them
      await Promise.race([page.waitForURL(/sent=1/, { timeout: 20_000 }), page.waitForSelector("text=/Nothing is unpaid or due within a week/", { timeout: 20_000 })]);
      const body = await page.locator("main, body").first().innerText();
      if (/sent=1/.test(page.url())) assert.match(await page.locator("#messages").innerText(), /e2e\.contact@tenant\.test/);
      else assert.match(body, /Nothing is unpaid or due within a week/);
      step("a statement can be emailed to the tenant now and shows in its history");
    }
    await page.goto(`${BASE}/tenants/reminders`);
    await page.check('input[name="enabled"]');
    await page.fill('textarea[name="paymentDetails"]', "IBAN RO49 AAAA 1B31 0075 9384 0000, Banca Demo");
    await page.click('button:has-text("Save reminder settings")');
    await page.waitForURL(/saved=1/);
    assert.ok(await page.isChecked('input[name="enabled"]'));
    await page.uncheck('input[name="enabled"]');
    await page.click('button:has-text("Save reminder settings")');
    await page.waitForURL(/saved=1/);
    assert.ok(!(await page.isChecked('input[name="enabled"]')));
    step("automatic reminders can be switched on with payment details, and off again");
    await page.goto(`${BASE}/tenants`);
    assert.ok((await page.locator("tbody a[href^='/tenants/']").count()) > 5, "the tenant list links each tenant");
    await page.goto(tenantUrl);

    console.log("analysis");
    for (const [path, h1] of [["/analysis", "Analysis"], ["/analysis/stress", "Stress test"], ["/analysis/scenarios", "Scenarios side by side"], ["/analysis/factors", "Risk factors"], ["/analysis/liquidity", "Liquidity forecast"], ["/analysis/attribution", "Performance attribution"], ["/analysis/debt", "Debt risk"], ["/analysis/optimize", "Portfolio optimisation"]] as const) {
      await page.goto(`${BASE}${path}`);
      await page.waitForSelector(`h1:text-is("${h1}")`);
    }
    step("the analysis pages open: stress test, scenarios, risk factors, liquidity, performance, debt and optimisation");
    await page.goto(`${BASE}/analysis/stress?s=custom&rent=-15&vac=5&yld=0.75&rate=2`);
    assert.match(await page.locator(".card:has(h2.sub-h:text-is('Portfolio'))").innerText(), /Loan to value/);
    await page.fill('input[name="name"]', "E2E bank case");
    await page.click('button:has-text("Save this scenario")');
    await page.waitForURL(/\/analysis\/scenarios\?saved=1/);
    assert.ok(await page.locator("th:has-text('E2E bank case')").count(), "the saved scenario is a column");
    page.once("dialog", (d) => d.accept());
    await page.click("tr:has-text('E2E bank case') button:has-text('Delete')");
    await page.waitForURL(/deleted=1/);
    assert.equal(await page.locator("th:has-text('E2E bank case')").count(), 0);
    step("a custom stress scenario runs, is saved for the comparison, and is deleted");
    await page.goto(`${BASE}/analysis/liquidity`);
    await page.fill('input[name="openingCash"]', "1500000");
    await page.fill('input[name="minimumCash"]', "250000");
    // a server action: wait for its answer (it carries the refreshed page), then for React to show it
    await Promise.all([page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/analysis/liquidity")).then((r) => r.finished()), page.click('button:has-text("Save cash")')]);
    await page.waitForFunction(() => /1,500,000|1\.500\.000/.test(document.querySelector(".page-head p")?.textContent ?? ""), null, { timeout: 15_000 });
    assert.match(await page.locator(".page-head p").innerText(), /1,500,000|1\.500\.000/);
    assert.ok((await page.locator("table.tbl tbody tr").count()) >= 24, "24 months forecast");
    step("cash today is saved and the 24-month liquidity forecast starts from it");
    await page.goto(`${BASE}/analysis/optimize?cash=1000000`);
    assert.ok((await page.locator("section:has(h2:text-is('Use spare cash to repay debt')) tbody tr").count()) >= 1, "repayment steps");
    step("spare cash is allocated to debt, dearest first");
    await page.goto(`${BASE}/analysis/ask`);
    if (fakeAi) {
      await page.check('input[name="enabled"]');
      await page.click('button:has-text("Save")');
      await page.waitForURL(/saved=1/);
      await page.goto(`${BASE}/`);
      await page.click(".coach-fab");
      await page.waitForSelector(".coach .coach-brief li");
      await page.fill(".coach-input textarea", "What is the portfolio worth?");
      await page.keyboard.press("Enter");
      await page.waitForSelector(".coach-msg.assistant .md:has-text('The portfolio is worth')");
      const answer = await page.locator(".coach-msg.assistant .md").last().innerText();
      assert.match(answer, /worth \d{6,} EUR/, "the number comes from Nerva's tool");
      assert.ok(!answer.includes("follow-ups"), "the follow-up marker is hidden");
      assert.equal(await page.locator(".coach .coach-suggest .ask-chip:has-text('How much debt is there?')").count(), 1, "follow-up questions become chips");
      assert.match(await page.locator(".coach-msg.assistant .coach-meta").last().innerText(), /portfolio figures/);
      assert.equal(fakeAi.calls.length, 2);
      assert.equal(fakeAi.calls[0]!.key, process.env.ANTHROPIC_API_KEY);
      assert.ok(fakeAi.calls[0]!.stream, "answers stream");
      assert.ok(fakeAi.calls[0]!.tools >= 15, "the model gets Nerva's tools");
      assert.match(fakeAi.calls[0]!.system, /portfolio overview/, "the model knows the page");
      assert.match(fakeAi.calls[0]!.system, /Picture of the organization/);
      await page.keyboard.press("Escape");
      await page.click(".coach-fab");
      await page.waitForSelector(".coach-msg.user:has-text('What is the portfolio worth?')");
      step("the corner button opens Ask Nerva; it streams an answer with a figure Nerva calculated, offers follow-ups and keeps the conversation");
      await page.keyboard.press("Escape");
      await page.goto(`${BASE}/analysis/ask`);
      await page.uncheck('input[name="enabled"]');
      await page.click('button:has-text("Save")');
      await page.waitForURL(/saved=1/);
      assert.equal((await page.request.post(`${BASE}/api/ai/chat`, { data: { messages: [{ role: "user", content: "hi" }] } })).status(), 403, "off means off");
      step("Ask Nerva refuses when switched off");
    } else {
      assert.match(await page.locator("body").innerText(), /AI is not set up on this server/);
      step("Ask Nerva explains how to set it up when no key is configured");
    }

    console.log("closing, leases, bank pack");
    {
      const last = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
      const noi = async () => (await page.locator(".paper .rep-t.wide tfoot td").first().innerText()).trim();
      await page.goto(`${BASE}/reports?month=${last}`);
      const before = await noi();
      await page.click(".rep-lock button:has-text('Close month')");
      await page.waitForURL(/closed=1/);
      assert.equal(await noi(), before);
      await withOrg(createDb(databaseUrl("app")).db, { orgId: DEMO_ORG_ID, userId: null }, async (tx) => {
        await tx.execute(sql`insert into expense (org_id, property_id, category_id, invoice_date, service_from, service_to, net_amount, currency)
          select org_id, property_id, category_id, ${`${last}-10`}::date, ${`${last}-01`}::date, ${`${last}-28`}::date, 7777, 'EUR' from expense where deleted_at is null limit 1`);
      });
      await page.goto(`${BASE}/reports?month=${last}`);
      assert.equal(await noi(), before, "a closed month keeps its figures");
      assert.match(await page.locator(".rep-lock").innerText(), /Net operating income, month[\s\S]*costs 1/, "and says what would differ");
      step("a closed month keeps its report when a late cost is entered, and shows the difference");
      page.once("dialog", (d) => void d.accept());
      await page.click(".rep-lock button:has-text('Reopen month')");
      await page.waitForURL(/reopened=1/);
      assert.notEqual(await noi(), before, "an open month follows the records");
      step("a reopened month follows the records again");

      await page.goto(`${BASE}/tenants`);
      await page.goto(BASE + (await page.locator("tbody a[href^='/tenants/']").first().getAttribute("href")));
      await page.locator("#leases a[href^='/leases/']").first().click();
      await page.waitForURL(/\/leases\//);
      const leaseUrl = page.url().split(/[?#]/)[0]!;
      await page.fill('#details input[name="reference"]', "E2E-77/2026");
      await page.fill('#details input[name="deposit"]', "4.500,50");
      await page.click("#details button[type=submit]");
      await page.waitForURL(/saved=details/);
      assert.match(await page.locator("h1").innerText(), /E2E-77\/2026/);
      assert.match(await page.locator(".facts").first().innerText(), /4,500\.50/);
      await page.setInputFiles('.drop input[type="file"]', { name: "lease.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 e2e") });
      await page.click(".drop button[type=submit]");
      await page.waitForURL(/uploaded=1/);
      await page.waitForSelector(".file a:has-text('lease.pdf')");
      await page.fill('#terms input[name="end"]', `${new Date().getFullYear() + 25}-05-31`);
      await page.click("#terms button[type=submit]");
      await page.waitForURL(/saved=terms/);
      assert.match(await page.locator("#history + .card").innerText(), /Extended/);
      assert.equal(page.url().split("?")[0], leaseUrl);
      step("a lease has its own page: number, deposit, signed file and an extension kept in its history");

      await page.goto(`${BASE}/debt`);
      await page.goto(BASE + (await page.locator("tbody a[href^='/debt/']", { hasText: "Office facility" }).first().getAttribute("href")) + "/pack");
      const pack = await page.locator(".paper").innerText();
      assert.match(pack, /Bank conditions[\s\S]*Buildings pledged[\s\S]*Who rents/);
      await page.goto(`${page.url()}?names=hide`);
      const masked = await page.locator(".paper").innerText();
      assert.ok(masked.includes("Tenant 1") && masked !== pack, "names can be hidden");
      step("a loan has a bank pack, with or without tenant names");
    }

    console.log("e-factura");
    await page.goto(`${BASE}/efactura`);
    await page.waitForSelector("h1:has-text('Invoices')");
    await page.goto(`${BASE}/efactura/setup`);
    if (fakeAnaf) {
      await page.locator("button:has-text('Fill in from ANAF')").first().click();
      await page.waitForURL(/checked=/);
      step("a company's details fill in from ANAF's public register");
      await page.click("a:has-text('Connect to SPV')");
      await page.waitForURL(/connected=1/);
      assert.match(await page.locator(".notice.ok").first().innerText(), /Connected to SPV/);
      await withOrg(createDb(databaseUrl("app")).db, { orgId: DEMO_ORG_ID, userId: null }, async (tx) => {
        const [sec] = await tx.select().from(schema.connectionSecret);
        assert.ok(sec && sec.ciphertext.startsWith("v1.") && !sec.ciphertext.includes("eyJhbGciOiJub25lIn0"), "tokens are stored encrypted");
        const audit = await tx.execute(sql`select count(*)::int as n from audit_log where entity_type = 'connection_secret'`);
        assert.equal((audit.rows[0] as { n: number }).n, 0, "secrets stay out of the audit log");
      });
      assert.equal(await (await page.request.get("https://localhost:3443/api/anaf/callback?code=x&state=y", { maxRedirects: 0, ignoreHTTPSErrors: true })).status(), 302, "ANAF returns over https on this computer");
      step("SPV connects through ANAF's OAuth flow and the tokens are stored encrypted");
      const owed = async () => { await page.goto(`${BASE}/collections`); return (await page.locator(".page-head p").innerText()).split(".")[0]; };
      const owedBefore = await owed();
      await page.goto(`${BASE}/efactura`);
      await page.click("button:has-text('Prepare')");
      await page.waitForURL(/prepared=\d+/);
      assert.ok(Number(new URL(page.url()).searchParams.get("prepared")) > 0, "drafts prepared");
      step("a month's charges become draft invoices, one per lease");
      const back = page.url();
      assert.equal(await owed(), owedBefore, "drafts do not change who is late");
      await page.goto(`${BASE}/month-end?month=${new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7)}`);
      assert.doesNotMatch(await page.locator(".month-steps").innerText(), /drafts? to issue/, "last month does not count this month's drafts");
      await page.goto(back);
      step("drafts change neither the arrears nor another month's closing");
      const draftLink = page.locator("table.ef-list tbody tr a[href*='/efactura/invoices/']").first();
      await draftLink.click();
      await page.waitForURL(/\/efactura\/invoices\/[0-9a-f-]{36}/);
      const invoiceUrl = page.url();
      await page.click("button:has-text('Issue: give it a number')");
      await page.waitForURL(/issued=1/);
      const number = await page.locator("h1").innerText();
      assert.match(number, /^[A-Z]+\d{4}$/, "numbered with the company's series");
      await page.click("button:has-text('Validate at ANAF')");
      await page.waitForURL(/valid=1/);
      step("an issued invoice gets the next number and passes ANAF's validator");
      const xml = await (await page.request.get(`${invoiceUrl.replace("/efactura/invoices/", "/api/efactura/issued/")}/xml`)).text();
      assert.match(xml, /CIUS-RO:1\.0\.1/);
      assert.match(xml, new RegExp(`<cbc:ID>${number}</cbc:ID>`));
      await page.click("button:has-text('Send to ANAF')");
      await page.waitForURL(/sent=1/);
      await page.click("button:has-text('Check status')");
      await page.waitForURL(/refreshed=/);
      await page.goto(invoiceUrl);
      await page.waitForSelector(".badge:has-text('Accepted')");
      assert.ok(await page.locator("a:has-text('Signed copy (ZIP)')").count(), "signed copy kept");
      assert.equal(fakeAnaf.uploads.at(-1)?.number, number);
      step("the invoice goes to SPV, ANAF accepts it and the signed copy is kept");
      await page.click("button:has-text('Reverse with a storno')");
      await page.waitForURL(/storno=1/);
      assert.match(await page.locator("h1").innerText(), /storno/i);
      step("an accepted invoice can be reversed with a storno that references it");
      await page.goto(`${BASE}/efactura/received`);
      const card = page.locator("article.ef-rec", { hasText: "Address matched" }).first();
      await card.waitFor();
      await card.locator("button:has-text('Book as a cost')").click();
      await page.waitForURL(/booked=1/);
      await page.goto(`${BASE}/efactura/received?tab=rules`);
      assert.ok(await page.locator("td:has-text('Energie Exemplu SA')").count(), "supplier rule saved");
      step("a supplier invoice from SPV is matched to a property by address and booked as a cost");
      await page.goto(`${BASE}/tenants`);
      await page.locator("table.tbl a[href^='/tenants/']", { hasText: "SRL" }).first().click();
      await page.waitForURL(/\/tenants\/[0-9a-f-]{36}/);
      await page.click("button:has-text('Check at ANAF')");
      await page.waitForURL(/anaf=1/);
      await page.waitForSelector("#anaf li:has-text('VAT payer')");
      step("a tenant is checked in ANAF's public register");
    } else {
      assert.match(await page.locator("body").innerText(), /Waiting for the ANAF application/);
      step("e-Factura explains how to register Nerva with ANAF when no client id is configured");
    }

    console.log("bank");
    const iban = "RO49AAAA1B31007593840000";
    const fxDb = createDb(databaseUrl("app"));
    const due = await withOrg(fxDb.db, { orgId: DEMO_ORG_ID, userId: null }, async (tx) =>
      (await tx.execute<{ tenant: string; tax_id: string; ron: number }>(sql`
        select distinct on (t.id) t.name as tenant, t.tax_id,
               round(app.convert(c.net_amount + c.vat_amount - coalesce((select sum(a.amount) from payment_allocation a where a.charge_id = c.id and a.deleted_at is null), 0), c.currency, 'RON', c.period_from), 2)::float8 as ron
        from charge c join lease l on l.id = c.lease_id join tenant t on t.id = l.tenant_id
        where c.deleted_at is null and c.status = 'open' and c.period_from <= current_date and t.tax_id is not null and t.kind = 'company'
          and c.net_amount + c.vat_amount - coalesce((select sum(a.amount) from payment_allocation a where a.charge_id = c.id and a.deleted_at is null), 0) > 1
        order by t.id, c.due_date limit 2`)).rows,
    ).finally(() => fxDb.pool.end());
    assert.equal(due.length, 2, "two tenants with unpaid rent");
    const openAdd = async () => {
      const box = page.locator("details.more", { hasText: "Add an account" });
      await box.locator("summary").waitFor();
      await box.evaluate((e) => { (e as HTMLDetailsElement).open = true; });
    };
    await page.goto(`${BASE}/bank`);
    if ((await page.locator(`a.bk-account:has-text('RO49 AAAA')`).count()) === 0) {
      await openAdd();
      await page.fill('input[name="iban"]', "RO49 AAAA 1B31 0075 9384 0001");
      await page.click('button:has-text("Add account")');
      await page.waitForSelector("text=This IBAN is not valid");
      await openAdd();
      await page.fill('input[name="iban"]', iban);
      await page.fill('input[name="name"]', "E2E rent account");
      await page.click('button:has-text("Add account")');
      await page.waitForURL(/\/bank\/[0-9a-f-]{36}\?added=1/);
    } else {
      await page.click(`a.bk-account:has-text('RO49 AAAA')`);
      await page.waitForURL(/\/bank\/[0-9a-f-]{36}/);
    }
    const accountUrl = page.url().split("?")[0]!;
    const stamp = randomUUID().slice(0, 6);
    const csv = [
      "Data tranzactie;Descriere;Debit;Credit;Nume ordonator",
      ...due.map((d) => `${new Date().toLocaleDateString("ro-RO")};Plata chirie ${stamp} CUI ${d.tax_id.replace(/\D/g, "")};;${d.ron.toFixed(2).replace(".", ",")};${d.tenant}`),
      `${new Date().toLocaleDateString("ro-RO")};Comision ${stamp};12,50;;BANCA`,
    ].join("\n");
    const stmt = join(tmpdir(), `e2e-statement-${Date.now()}.csv`);
    writeFileSync(stmt, csv);
    await page.setInputFiles('input[name="file"]', stmt);
    await page.click('button:has-text("Upload statement")');
    await page.waitForURL(/\/import\/[0-9a-f-]{36}/);
    await page.click('button:has-text("Apply import")');
    await page.waitForURL(/done=1/);
    assert.match(await page.locator(".notice.ok").innerText(), /3 new/);
    await page.locator(".notice.ok a.link").last().click();
    await page.waitForURL(new RegExp(accountUrl));
    await page.screenshot({ path: join(SHOTS, "bank.png"), fullPage: true });
    assert.equal(await page.locator(`.bk-group.ready li:has-text('${stamp}')`).count(), 2, "both receipts matched with confidence");
    await page.click(".bk-all");
    await page.waitForSelector(".bk-toast:has-text('matches confirmed')");
    await page.waitForFunction((x) => ![...document.querySelectorAll("li[data-row]")].some((e) => e.textContent?.includes(`Plata chirie ${x}`)), stamp);
    await page.goto(`${accountUrl}?tab=all`);
    assert.equal(await page.locator(`tr:has-text('Plata chirie ${stamp}') .badge:has-text('Rent')`).count(), 2);
    step("a bank statement imports; receipts are matched to unpaid rent and confirmed in one click");

    if (fakeBank) {
      const on = new Date().toISOString().slice(0, 10);
      // An issued invoice that nobody has paid (the demo pays most of a month early), and the supplier invoice booked above.
      const liveDb = createDb(databaseUrl("app"));
      const live = await withOrg(liveDb.db, { orgId: DEMO_ORG_ID, userId: null }, async (tx) => {
        let made: { id: string; number: string; total: number; tenant: string } | null = null;
        for (const d of (await tx.execute<{ id: string }>(sql`select id from einvoice i where status = 'draft' and deleted_at is null and currency = 'RON' and total > 100
          and not exists (select 1 from payment_allocation a where a.charge_id = any(i.charge_ids) and a.deleted_at is null) order by total limit 20`)).rows) {
          const r = await issueInvoice(tx, DEMO_ORG_ID, d.id).catch(() => null);
          if (!r) continue;
          const [i] = (await tx.execute<{ id: string; number: string | null; total: number; tenant: string }>(sql`select i.id, i.number, i.total::float8, t.name as tenant from einvoice i join tenant t on t.id = i.tenant_id where i.id = ${d.id}::uuid and i.number is not null`)).rows;
          if (i?.number) { made = { ...i, number: i.number }; break; }
        }
        const [bill] = (await tx.execute<{ id: string; number: string; total: number }>(sql`select id, number, total::float8 from einvoice_received where status = 'booked' order by created_at limit 1`)).rows;
        return { invoice: made!, bill: bill! };
      });
      assert.ok(live.invoice && live.bill, "an issued invoice and a booked supplier invoice");
      const spaced = live.invoice.number.replace(/^([A-Z]+)0*/, "$1 ");
      fakeBank.txs = [
        { ref: "BT1", on, amount: live.invoice.total, currency: "RON", name: "PLATITOR NECUNOSCUT SRL", iban: "RO09BCYP0000001234567890", text: `c/v factura ${spaced}` },
        { ref: "BT2", on, amount: -live.bill.total, currency: "RON", name: "ENERGIE EXEMPLU SA", iban: null, text: `plata ${live.bill.number}` },
        { ref: "BT3", on, amount: -5000, currency: "RON", name: "Cont propriu", iban, text: "transfer intre conturi" },
        { ref: "BT4", on, amount: -7.5, currency: "RON", name: null, iban: null, text: "Comision plata interbancara" },
        { ref: "BT5", on, amount: -321.09, currency: "RON", name: "Instalatii Exemplu SRL", iban: null, text: "reparatie" },
      ];
      await page.goto(`${BASE}/bank`);
      await page.selectOption('select[name="bank"]', "Banca Transilvania");
      await page.click(".bk-feed.add button:has-text('Connect')");
      await page.waitForURL(/connected=1/);
      await page.waitForSelector(".bk-feed:has-text('5 new transactions')", { timeout: 30_000 });
      await page.waitForSelector(".bk-account:has-text('184,250.75')");
      assert.ok(fakeBank.calls.some((c) => c.path.endsWith("/transactions")), "transactions fetched");
      await withOrg(liveDb.db, { orgId: DEMO_ORG_ID, userId: null }, async (tx) => {
        const r = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from connection_secret where ciphertext like 'v1.%' and deleted_at is null`)).rows;
        assert.ok(r[0]!.n >= 1, "the bank session is stored encrypted");
      });
      step("a bank connects through its own approval page and its transactions and balance arrive");
      const paidRow = page.locator(".bk-group.ready li", { hasText: "PLATITOR NECUNOSCUT" });
      assert.match(await paidRow.innerText(), new RegExp(`${live.invoice.number}[\\s\\S]*Invoice number in the details`));
      const billRow = page.locator(".bk-group.ready li", { hasText: "ENERGIE EXEMPLU SA" });
      assert.match(await billRow.innerText(), new RegExp(live.bill.number));
      await page.screenshot({ path: join(SHOTS, "bank-live.png"), fullPage: true });
      await page.click(".bk-all");
      await page.waitForSelector(".bk-toast:has-text('confirmed')");
      await page.goto(`${BASE}/efactura/invoices/${live.invoice.id}`);
      await page.waitForSelector(".ef-track li.done:has-text('Paid by tenant')");
      await page.goto(`${BASE}/efactura/received?tab=booked`);
      await page.waitForSelector("article.ef-rec .badge:has-text('Paid')");
      step("a receipt that quotes an invoice marks it paid; a payment out marks the supplier invoice paid");
      await page.goto(`${BASE}/bank`);
      const aside = page.locator("details.bk-group", { hasText: "set aside automatically" });
      await aside.locator("summary").click();
      assert.ok(await aside.locator("li:has-text('Transfer between your own accounts')").count(), "own transfer recognised");
      assert.ok((await aside.locator("li:has-text('Bank fee')").count()) >= 1, "bank fee recognised");
      const other = page.locator("details.bk-group", { hasText: /other payments? out/ });
      if (!(await other.evaluate((e) => (e as HTMLDetailsElement).open))) await other.locator("summary").click();
      const cost = other.locator("li", { hasText: "Instalatii Exemplu" });
      await cost.locator("button:has-text('Choose')").click();
      await cost.locator('select[name="p"]').selectOption({ index: 1 });
      await cost.locator('select[name="c"]').selectOption("maintenance");
      await cost.locator("button:has-text('Book as a cost')").click();
      await page.waitForSelector(".bk-toast:has-text('Booked as a cost')");
      await page.click(".bk-toast button:has-text('Undo')");
      await page.waitForSelector(".bk-toast:has-text('Undone')");
      await page.waitForFunction(() => [...document.querySelectorAll("li[data-row]")].some((e) => e.textContent?.includes("Instalatii Exemplu")));
      step("a payment without an invoice is booked as a cost in place, and undone");
      await page.locator(".bk-feed button:has-text('Refresh now')").click();
      await page.waitForSelector(".bk-feed:has-text('Up to date')");
      fakeBank.expired = true;
      await page.locator(".bk-feed button:has-text('Refresh now')").click();
      await page.waitForSelector(".bk-feed:has-text('approval has ended') a:has-text('Renew approval')");
      fakeBank.expired = false;
      await page.click("a:has-text('Renew approval')");
      await page.waitForURL(/connected=1/);
      await page.waitForSelector(".bk-feed:has-text('Up to date')", { timeout: 30_000 });
      assert.equal(await page.locator(".bk-feed:not(.add)").count(), 1, "renewing replaces the old approval");
      step("a refresh adds nothing twice; an ended approval says so and is renewed");
      await liveDb.pool.end();
    }

    console.log("development");
    await page.goto(`${BASE}/development`);
    await page.click("a.card:has-text('Pipera Gardens')");
    await page.waitForURL(/\/development\/[0-9a-f-]{36}/);
    const projectUrl = page.url().split("?")[0]!;
    assert.match(await page.locator(".kpis").innerText(), /Sold or pre-contract/);
    assert.ok((await page.locator("table.tbl tbody tr").count()) >= 10, "units for sale listed");
    await page.screenshot({ path: join(SHOTS, "development.png"), fullPage: true });
    const u1 = `E2E-${randomUUID().slice(0, 5)}`;
    const u2 = `E2E-${randomUUID().slice(0, 5)}`;
    for (const [label, sqm, price] of [[u1, "61,5", "158.000"], [u2, "48", "125000"]] as const) {
      await page.fill('form:has(input[name="unitLabel"]) input[name="unitLabel"]', label);
      await page.fill('form:has(input[name="unitLabel"]) input[name="areaSqm"]', sqm);
      await page.fill('form:has(input[name="unitLabel"]) input[name="listPrice"]', price);
      await page.click('button:has-text("Add unit")');
      await page.waitForURL(/added=/);
    }
    // Sell the first one with a buyer and an agreed price.
    await page.click(`a.link:has-text('${u1}')`);
    await page.waitForURL(/\/development\/unit\//);
    await page.selectOption('select[name="stage"]', "sold");
    await page.fill('input[name="buyerName"]', "Ion Popescu 1850101123456");
    await page.fill('input[name="agreedPrice"]', "155.000");
    await page.click('button:has-text("Save")');
    await page.waitForURL(/saved=/);
    await page.goto(`${projectUrl}?show=sold`);
    const soldRow = page.locator(`tr:has-text('${u1}')`);
    assert.match(await soldRow.innerText(), /Ion Popescu/);
    assert.doesNotMatch(await soldRow.innerText(), /1850101123456/, "personal ID numbers are never stored");
    assert.match(await soldRow.innerText(), /155,000/);
    // Rent the second one instead: it leaves the sales list and becomes a let unit.
    await page.goto(`${projectUrl}?show=all`);
    await page.click(`a.link:has-text('${u2}')`);
    await page.waitForURL(/\/development\/unit\//);
    await page.fill('form:has(input[name="tenantName"]) input[name="tenantName"]', `E2E Tenant ${u2}`);
    await page.fill('form:has(input[name="tenantName"]) input[name="rent"]', "650");
    await page.fill('form:has(input[name="tenantName"]) input[name="end"]', "2029-12-31");
    page.once("dialog", (d) => d.accept());
    await page.click('button:has-text("Move to rentals")');
    await page.waitForURL(/moved=1/);
    assert.match(await page.locator("#unit").innerText(), new RegExp(`E2E Tenant ${u2}`));
    await page.goto(`${projectUrl}?show=for_sale`);
    assert.equal(await page.locator(`tr:has-text('${u2}')`).count(), 0, "a rented unit leaves the sales list");
    // Price list: raise available prices and download the list.
    await page.fill('input[name="pct"]', "2");
    await page.click('form:has(input[name="pct"]) button:has-text("Apply")');
    await page.waitForURL(/repriced=/);
    const xl = await page.request.get(`${BASE}${await page.locator("a:has-text('Download price list')").getAttribute("href")}`);
    assert.equal(xl.status(), 200);
    assert.match(xl.headers()["content-type"] ?? "", /spreadsheetml/);
    step("development: units are added, sold, moved to rentals and repriced; the price list downloads");

    console.log("edit in app");
    await page.goto(`${BASE}/properties`);
    await page.click("a.prop-cell:has-text('Aviatorilor')");
    await page.waitForURL(/\/properties\/[0-9a-f-]{36}/);
    const propUrl = page.url().split("?")[0]!;
    await page.click("a:has-text('Edit property')");
    await page.fill('input[name="acquisitionCost"]', "18.250.000");
    await page.fill('input[name="value"]', "22.400.000");
    await page.click('button:has-text("Save")');
    await page.waitForURL(/saved=1/);
    await page.goto(`${propUrl}/edit`);
    assert.equal(await page.inputValue('input[name="acquisitionCost"]'), "18250000.00");
    assert.match(await page.locator("#values ~ .card").innerText(), /22,400,000/);
    await page.goto(propUrl);
    const letUnit = page.locator(".stack .u.let").first();
    await letUnit.click();
    await page.waitForURL(/unit=/);
    await page.click("summary:has-text('Change this unit or its lease')");
    await page.fill('form:has(input[name="leaseId"]) input[name="end"]', "2032-12-31");
    await page.click('button:has-text("Change lease")');
    await page.waitForURL(/saved=lease/);
    assert.match(await page.locator("#unit").innerText(), /31 Dec 2032/);
    step("property value, purchase price and a lease end date are changed from the app");

    console.log("units");
    await page.goto(propUrl);
    await page.locator(".stack .u.let").nth(1).click();
    await page.waitForURL(/unit=/);
    await page.click("summary:has-text('Change this unit or its lease')");
    const unitNow = await page.locator('form:has(input[name="keepArea"]) .sub').innerText();
    const whole = Number(unitNow.replace(/[^\d.]/g, ""));
    const half = String(Math.floor(whole / 2));
    const partName = `E2E-${randomUUID().slice(0, 4)}`;
    await page.fill('input[name="keepArea"]', half);
    await page.fill('input[name="newCode"]', partName);
    page.once("dialog", (d) => d.accept());
    await page.click('button:has-text("Split unit")');
    await page.waitForURL(/saved=split/);
    // The new part opens empty, ready to let to another tenant.
    const newTenant = `E2E New Tenant ${partName}`;
    await page.fill('form:has(input[name="tenantName"]) input[name="tenantName"]', newTenant);
    await page.fill('form:has(input[name="tenantName"]) input[name="rent"]', "1.250");
    await page.fill('form:has(input[name="tenantName"]) input[name="end"]', "2030-12-31");
    await page.click('button:has-text("Let unit")');
    await page.waitForURL(/saved=let/);
    assert.match(await page.locator("#unit").innerText(), new RegExp(newTenant));
    // A space missing from the Excel is added, then removed again.
    const extra = `E2E-X${randomUUID().slice(0, 4)}`;
    await page.goto(propUrl);
    await page.click("summary:has-text('Add a unit')");
    await page.fill('#add-unit input[name="code"]', extra);
    await page.fill('#add-unit input[name="area"]', "42,5");
    await page.click('#add-unit button:has-text("Add unit")');
    await page.waitForURL(/saved=added/);
    assert.ok((await page.locator(`.stack .u:has-text('${extra}')`).count()) === 1, "the new unit shows on the plan");
    page.once("dialog", (d) => d.accept());
    await page.click('button:has-text("Remove unit")');
    await page.waitForURL(/saved=removed/);
    assert.equal(await page.locator(`.stack .u:has-text('${extra}')`).count(), 0);
    await page.screenshot({ path: join(SHOTS, "units.png"), fullPage: true });
    step("a unit is split, the free part is let to a new tenant, and a missing space is added and removed");

    console.log("members");
    const memberEmail = `member-${randomUUID().slice(0, 8)}@example.test`;
    await page.goto(`${BASE}/settings`);
    await page.fill('form:has(input[name="email"]) input[name="name"]', "E2E Member");
    await page.fill('form:has(input[name="email"]) input[name="email"]', memberEmail);
    await page.selectOption('form:has(input[name="email"]) select[name="role"]', "accountant");
    await page.fill('form:has(input[name="email"]) input[name="password"]', "short");
    await page.click('form:has(input[name="email"]) button[type="submit"]');
    await page.waitForSelector("text=initial password of at least 12");
    await page.fill('form:has(input[name="email"]) input[name="name"]', "E2E Member");
    await page.fill('form:has(input[name="email"]) input[name="email"]', memberEmail);
    await page.selectOption('form:has(input[name="email"]) select[name="role"]', "accountant");
    await page.fill('form:has(input[name="email"]) input[name="password"]', PASSWORD);
    await page.click('form:has(input[name="email"]) button[type="submit"]');
    await page.waitForSelector(`tr:has-text('${memberEmail}')`);
    const mctx = await newContext(browser);
    const mp = settled(await mctx.newPage());
    await signInOk(mp, memberEmail, PASSWORD);
    await mp.waitForSelector("h1:has-text('Portfolio overview')");
    assert.equal(await mp.locator("nav a:has-text('Import')").count(), 1, "an accountant can import");
    await mp.goto(`${BASE}/settings`);
    assert.equal(await mp.locator("h2:has-text('Members')").count(), 0, "an accountant cannot manage members");
    page.once("dialog", (d) => d.accept());
    await page.click(`tr:has-text('${memberEmail}') button:has-text('Remove')`);
    await page.waitForFunction((e) => !document.body.innerText.includes(e), memberEmail);
    await mp.goto(`${BASE}/`);
    await mp.waitForURL(/\/no-organization/);
    await mctx.close();
    step("an owner can add a member with a role and remove them; removal takes effect at once");

    console.log("share links");
    await page.goto(`${BASE}/settings`);
    await page.fill('input[name="label"]', "E2E bank link");
    await page.click('form:has(input[name="label"]) button[type="submit"]');
    await page.waitForSelector(".notice.ok pre");
    const shareUrl = (await page.locator(".notice.ok pre").innerText()).trim();
    const tenantName = await (async () => {
      const p2 = settled(await ctx.newPage());
      await p2.goto(`${BASE}/analysis/figures`);
      const name = await p2.locator(".barlist .name").first().innerText();
      await p2.close();
      return name;
    })();
    const anon = await newContext(browser);
    const shared = await anon.newPage();
    await shared.goto(shareUrl);
    await shared.waitForSelector(".kpi");
    const sharedText = await shared.locator("body").innerText();
    assert.match(sharedText, /Read-only view shared by/);
    assert.ok(!sharedText.includes(tenantName), "tenant names are masked");
    assert.equal(await shared.locator(".side, nav[aria-label=\"Main\"], .search-open").count(), 0, "no app navigation or search");
    await shared.goto(`${BASE}/`);
    await shared.waitForURL(/\/sign-in/);
    step("a share link opens read-only without sign-in, with tenant names hidden");
    page.once("dialog", (d) => d.accept());
    await page.click("tr:has-text('E2E bank link') button:has-text('Revoke')");
    await page.waitForSelector("tr:has-text('E2E bank link') .badge:has-text('revoked')");
    await shared.goto(shareUrl);
    await shared.waitForSelector("text=not valid or has expired");
    step("a revoked link stops working at once");
    await anon.close();

    console.log("two-factor");
    await page.goto(`${BASE}/settings`);
    await page.fill("#pw", PASSWORD);
    await page.click("button:has-text('Turn on two-factor')");
    await page.waitForSelector("img[alt*='QR']");
    const uri = await page.locator("p.muted.small", { hasText: "otpauth://" }).innerText();
    await page.fill("#code", totp(uri));
    await page.click("button:has-text('Confirm')");
    await page.waitForSelector(".badge:has-text('ON')");
    await page.click("button:has-text('Sign out')");
    await page.waitForURL(/\/sign-in/);
    await signInOk(page, "demo@trackr.test", PASSWORD);
    await page.waitForURL(/\/two-factor/);
    await page.fill('input[name="code"]', "000000");
    await page.click('button[type="submit"]');
    await page.waitForSelector('[role="alert"]');
    await page.fill('input[name="code"]', totp(uri));
    await page.click('button[type="submit"]');
    await page.waitForURL(`${BASE}/`);
    step("two-factor can be turned on, and sign-in then requires a valid code");
    await page.goto(`${BASE}/settings`);
    await page.fill("#pw", PASSWORD);
    await page.click("button:has-text('Turn off two-factor')");
    await page.waitForSelector(".badge:has-text('OFF')");
    step("two-factor can be turned off again");
    await ctx.close();

    console.log("roles and isolation");
    const vctx = await newContext(browser);
    const v = settled(await vctx.newPage());
    await signInOk(v, users.viewer.email, PASSWORD);
    await v.waitForSelector("h1:has-text('Portfolio overview')");
    assert.equal(await v.locator("nav a:has-text('Import')").count(), 0);
    await v.goto(`${BASE}/import`);
    await v.waitForURL(`${BASE}/`);
    await v.goto(`${BASE}/insights`);
    assert.equal(await v.locator("button:has-text('Dismiss')").count(), 0);
    assert.equal((await v.request.get(`${BASE}/api/export/organization`)).status(), 403);
    assert.equal(await v.locator("nav a:has-text('e-Factura')").count(), 0, "no e-Factura for a viewer");
    step("a viewer can read the dashboard and cannot import, change or bulk-export");
    await vctx.close();

    const octx = await newContext(browser);
    const o = settled(await octx.newPage());
    await signInOk(o, users.other.email, PASSWORD);
    await o.waitForSelector("text=No properties yet");
    const demoProperty = /properties\/([0-9a-f-]{36})/.exec(shareUrl)?.[1];
    assert.equal(demoProperty, undefined);
    await o.goto(`${BASE}/properties`);
    assert.equal(await o.locator("a.prop-cell, .map-pin").count(), 0);
    await o.goto(`${BASE}/debt`);
    await o.waitForSelector("text=No loans yet");
    assert.equal((await o.request.get(fileUrl)).status(), 404, "another organization cannot open the contract");
    await o.goto(`${BASE}/bank`);
    assert.equal(await o.locator("a.bk-account, li[data-row]").count(), 0);
    await o.goto(`${BASE}/efactura/invoices`);
    await o.waitForSelector("text=No invoices here");
    step("a new organization starts empty and sees nothing of the demo organization");
    await octx.close();

    fakeAi?.close();
    fakeAnaf?.close();
    fakeBank?.close();
    assert.deepEqual(errors, [], "no browser errors");
    step("no JavaScript errors in the browser");
    console.log(`\nall end-to-end checks passed; screenshots in ${SHOTS}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`\nE2E FAILED: ${err instanceof Error ? err.stack : err}`);
  process.exit(1);
});

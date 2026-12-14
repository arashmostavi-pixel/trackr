import { chromium } from "playwright-core";
import { createServer } from "node:http";
const BASE = "http://localhost:3000";
const srv = createServer((req, res) => { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
  const body = JSON.parse(raw); const last = body.messages.at(-1); const hasResult = Array.isArray(last.content) && last.content.some((c) => c.type === "tool_result");
  res.setHeader("content-type", "text/event-stream");
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  if (!hasResult) { ev("content_block_start", { index: 0, content_block: { type: "tool_use", id: "t1", name: "loans", input: {} } }); ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: "{}" } }); ev("message_delta", { delta: { stop_reason: "tool_use" } }); }
  else { const t = "The tightest test is **LTV on the Retail and logistics facility**: 6.6% of headroom, so values can fall about 7% before it breaks.\n\n- Average rate **4.70%**, 4.5 years to maturity on average.\n- 19.52m EUR falls due in 2031.\n\n| Loan | Balance | LTV now | Line |\n| --- | --- | --- | --- |\n| Office facility | 15.39m EUR | 42.6% | 65.0% |\n| Retail and logistics facility | 8.67m EUR | 56.0% | 60.0% |\n\nSee [the loan](/debt) for the schedule.\n\n<<follow-ups>>\n- What happens if rates rise 2 points?\n- Which property secures it?";
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }); for (const part of t.match(/[\s\S]{1,40}/g)) ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: part } }); ev("message_delta", { delta: { stop_reason: "end_turn" } }); }
  res.end(); }); }).listen(3999);
const b = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? "chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addCookies([{ name: "trackr_locale", value: process.env.LOC ?? "en", url: BASE }]);
const p = await ctx.newPage();
await p.goto(`${BASE}/sign-in`); await p.fill("input[name=email]", "demo@trackr.test"); await p.fill("input[name=password]", process.env.DEMO_PASSWORD);
await p.click("button[type=submit]"); await p.waitForURL((u) => !u.pathname.startsWith("/sign-in"));
await p.goto(`${BASE}/analysis/ask`); await p.check('input[name="enabled"]'); await p.click('button:has-text("Save"), button:has-text("Salvează")'); await p.waitForURL(/saved=1/);
await p.goto(`${BASE}/`); await p.waitForSelector("h1"); await p.waitForTimeout(800); await p.screenshot({ path: "/tmp/shots/coach-closed.png" });
await p.click(".coach-fab"); await p.waitForSelector(".coach-brief li"); await p.waitForTimeout(400); await p.screenshot({ path: "/tmp/shots/coach-open.png" });
await p.fill(".coach-input textarea", "Which loan is closest to a breach?"); await p.keyboard.press("Enter");
await p.waitForSelector(".coach .ask-chip:has-text('rates rise')"); await p.screenshot({ path: "/tmp/shots/coach-answer.png" });
await p.click(".coach-widen"); await p.waitForTimeout(300); await p.screenshot({ path: "/tmp/shots/coach-wide.png" });
await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(300); await p.screenshot({ path: "/tmp/shots/coach-mobile.png" });
await b.close(); srv.close();

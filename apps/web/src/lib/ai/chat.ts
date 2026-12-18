/**
 * Ask Trackr's conversation loop. The model gets a short picture of the organization, where the
 * user is in the app, the user's own notes, and tools that run Trackr's calculations. It streams
 * its answer; tool rounds are reported as progress. Every figure must come from a tool or the
 * picture. Tenant names are swapped for labels on the way in and back on the way out.
 */
import { type Ctx } from "@/lib/context";
import { TenantMask } from "./mask";
import { aiModel } from "./settings";
import { pageContext, runTool, snapshot, TOOLS, toolEnv } from "./tools";

export interface ChatTurn { role: "user" | "assistant"; content: string }

export type ChatEvent =
  | { type: "status"; tool: string }
  | { type: "delta"; text: string }
  | { type: "done"; tools: string[] }
  | { type: "error"; error: string; detail?: string };

const STATUS: Record<string, string> = {
  portfolio_summary: "portfolio figures", property_detail: "the property", monthly_pnl: "income and costs", find: "names", tenants: "tenants", tenant_detail: "the tenant",
  arrears: "late rent", lease_events: "lease ends", vacant_units: "empty units", insights: "insights", risk_overview: "risks", loans: "loans", scenario: "the scenario",
  risk_factors: "risk factors", liquidity: "cash forecast", performance: "returns", optimisation: "optimisation",
};
export const toolLabel = (t: string) => STATUS[t] ?? t;

function system(ctx: Ctx, picture: unknown, page: string | null, memory: string, masked: boolean) {
  return `You are Ask Trackr, the analyst inside Trackr, a property portfolio platform for owners, asset managers and lenders.
Organization: ${ctx.orgName}. Reporting currency: ${ctx.currency}. The user's role: ${ctx.role}.
${page ? `The user is looking at ${page}. Questions such as "this property" or "here" mean that.` : ""}

How to answer
- Every number you write must come from the picture below or from a tool result in this conversation. Never estimate, extrapolate or round differently. If no tool has it, say what is missing and where in Trackr it is entered.
- Call the tools before writing anything; do not announce what you are about to look up.
- Pick the most specific tool. For a property use property_detail; for a person or company use find or tenant_detail first; for anything about debt use loans. Call several tools at once when the question needs them.
- Money in tool results is a whole number in the stated currency; write it with thousands separators and the currency, for example 1,250,000 EUR, or 1.25m EUR for large amounts. Shares and ratios already carry their units.
- Lead with the answer in one or two sentences. Then up to five short bullets with the figures behind it. Use **bold** for the key figure. A small markdown table is fine for comparisons of three or more items: at most 4 columns, short headers, short names (the panel is about 400 pixels wide). No headings.
- Link to the page where the user can see or act on it, using the link fields from tools, as markdown: [Aviatorilor Office Center](/properties/...). Only links that came from tools.
- Explain what a figure means for a decision when it helps. Do not give investment, legal or tax advice; say a professional should confirm such a decision.
- You cannot change data, send emails or take actions. Say where in Trackr the user can do it.
- Reply in ${ctx.locale === "ro" ? "Romanian" : "English"} unless the user writes in another language.
- After the answer, add a line with exactly <<follow-ups>> and then two or three short follow-up questions the user might ask next, one per line starting with "- ".
${masked ? "- Tenant names are replaced by labels such as Tenant 4F2A9C for privacy. Use the labels exactly as given; the app shows the user the real names." : ""}
${memory ? `\nThe user asked you to keep this in mind:\n${memory}\n` : ""}
Picture of the organization today (JSON):
${JSON.stringify(picture)}`;
}

interface Block { type: "text"; text: string }
interface ToolBlock { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }

/** Reads Anthropic's server-sent events into content blocks, passing text out as it arrives. */
async function* streamRound(res: Response): AsyncGenerator<{ text?: string; blocks?: (Block | ToolBlock)[]; stop?: string }> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const blocks: (Block | (ToolBlock & { json: string }))[] = [];
  let stop = "end_turn";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      if (!data) continue;
      let e: Record<string, any>;
      try { e = JSON.parse(data); } catch { continue; }
      if (e.type === "content_block_start") {
        const b = e.content_block;
        blocks[e.index] = b.type === "tool_use" ? { type: "tool_use", id: b.id, name: b.name, input: {}, json: "" } : { type: "text", text: b.text ?? "" };
        if (b.type === "text" && b.text) yield { text: b.text };
      } else if (e.type === "content_block_delta") {
        const b = blocks[e.index];
        if (e.delta?.type === "text_delta" && b?.type === "text") { b.text += e.delta.text; yield { text: e.delta.text }; }
        if (e.delta?.type === "input_json_delta" && b?.type === "tool_use") b.json += e.delta.partial_json ?? "";
      } else if (e.type === "message_delta") {
        if (e.delta?.stop_reason) stop = e.delta.stop_reason;
      } else if (e.type === "error") {
        throw new Error(e.error?.message ?? "stream error");
      }
    }
  }
  const out = blocks.filter(Boolean).map((b) => {
    if (b.type !== "tool_use") return b;
    let input: Record<string, unknown> = {};
    try { input = b.json ? JSON.parse(b.json) : {}; } catch { input = {}; }
    return { type: "tool_use" as const, id: b.id, name: b.name, input };
  });
  yield { blocks: out, stop };
}

/** One question, as a stream of events. At most six tool rounds. */
export async function* ask(ctx: Ctx, history: ChatTurn[], opts: { mask: boolean; page: string | null; memory: string }): AsyncGenerator<ChatEvent> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) { yield { type: "error", error: "not_configured" }; return; }
  const base = (process.env.ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com").replace(/\/$/, "");
  const env = await toolEnv(ctx, opts.mask);
  const mask = env.mask;
  const sys = system(ctx, snapshot(env), pageContext(env, opts.page), mask.hide(opts.memory), mask.on);
  const messages: { role: "user" | "assistant"; content: unknown }[] = history.slice(-14).map((t) => ({ role: t.role, content: mask.hide(t.content.slice(0, 6000)) }));
  const used: string[] = [];
  let pending = "";
  const flush = (text: string, final = false) => {
    pending += text;
    const keep = final ? 0 : TenantMask.pending(pending);
    const out = pending.slice(0, pending.length - keep);
    pending = pending.slice(pending.length - keep);
    return mask.show(out);
  };
  for (let round = 0; round < 6; round++) {
    let res: Response;
    try {
      res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: aiModel(), max_tokens: 4000, stream: true, system: sys, tools: TOOLS, messages }),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (err) {
      yield { type: "error", error: "failed", detail: err instanceof Error ? err.message : String(err) };
      return;
    }
    if (!res.ok || !res.body) {
      const detail = (await res.text().catch(() => "")).slice(0, 400);
      yield { type: "error", error: res.status === 401 ? "bad_key" : res.status === 429 ? "busy" : res.status === 400 && /credit/i.test(detail) ? "no_credit" : "failed", detail: `${res.status} ${detail}` };
      return;
    }
    let blocks: (Block | ToolBlock)[] = [];
    let stop = "end_turn";
    try {
      for await (const part of streamRound(res)) {
        if (part.text) { const t = flush(part.text); if (t) yield { type: "delta", text: t }; }
        if (part.blocks) { blocks = part.blocks; stop = part.stop ?? stop; }
      }
    } catch (err) {
      yield { type: "error", error: "failed", detail: err instanceof Error ? err.message : String(err) };
      return;
    }
    const rest = flush("", true);
    if (rest) yield { type: "delta", text: rest };
    messages.push({ role: "assistant", content: blocks });
    const calls = blocks.filter((b): b is ToolBlock => b.type === "tool_use");
    if (stop !== "tool_use" || calls.length === 0) {
      yield { type: "done", tools: used };
      return;
    }
    const results = [];
    for (const c of calls) {
      used.push(c.name);
      yield { type: "status", tool: c.name };
      let out: Record<string, unknown>;
      try {
        out = await runTool(env, c.name, c.input ?? {});
      } catch (err) {
        out = { error: err instanceof Error ? err.message : String(err) };
      }
      results.push({ type: "tool_result", tool_use_id: c.id, content: JSON.stringify(out).slice(0, 80_000) });
    }
    messages.push({ role: "user", content: results });
    // A paragraph break between what was said before the tools and what comes after.
    if (blocks.some((b) => b.type === "text" && b.text.trim())) yield { type: "delta", text: "\n\n" };
  }
  yield { type: "error", error: "too_long" };
}

import { schema } from "@trackr/db";
import { randomUUID } from "node:crypto";
import { aiConfigured, aiModel, aiSettings, ask, type ChatTurn } from "@/lib/ai";
import { inOrg, requireCtx } from "@/lib/context";

const recent = new Map<string, number[]>();
const LIMIT = 40;

/** One question to Ask Trackr. The conversation lives in the browser; each question is audited. */
export async function POST(req: Request) {
  const ctx = await requireCtx();
  if (!aiConfigured()) return Response.json({ error: "not_configured" }, { status: 503 });
  const s = await aiSettings(ctx);
  if (!s.enabled) return Response.json({ error: "off" }, { status: 403 });
  const now = Date.now();
  const mine = (recent.get(ctx.userId) ?? []).filter((t) => now - t < 3_600_000);
  if (mine.length >= LIMIT) return Response.json({ error: "rate" }, { status: 429 });
  recent.set(ctx.userId, [...mine, now]);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const raw = (body as { messages?: unknown }).messages;
  const history: ChatTurn[] = Array.isArray(raw)
    ? raw.flatMap((m) => (m && typeof m === "object" && ((m as ChatTurn).role === "user" || (m as ChatTurn).role === "assistant") && typeof (m as ChatTurn).content === "string" ? [{ role: (m as ChatTurn).role, content: (m as ChatTurn).content.slice(0, 4000) }] : [])).slice(-12)
    : [];
  if (!history.length || history.at(-1)!.role !== "user" || !history.at(-1)!.content.trim()) return Response.json({ error: "bad_request" }, { status: 400 });
  try {
    const out = await ask(ctx, history, s.maskTenants);
    await inOrg(ctx, (tx) => tx.insert(schema.auditLog).values({ orgId: ctx.orgId, actorId: ctx.userId, entityType: "ai_question", entityId: randomUUID(), action: "ask", after: { model: aiModel(), tools: out.tools, chars: history.at(-1)!.content.length } }));
    return Response.json({ answer: out.answer, tools: out.tools });
  } catch (err) {
    return Response.json({ error: "failed", detail: err instanceof Error ? err.message.slice(0, 300) : "" }, { status: 502 });
  }
}

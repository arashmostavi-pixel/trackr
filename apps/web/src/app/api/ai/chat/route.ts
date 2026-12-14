import { schema } from "@trackr/db";
import { randomUUID } from "node:crypto";
import { aiConfigured, aiMemory, aiModel, aiSettings, ask, type ChatTurn } from "@/lib/ai";
import { inOrg, requireCtx } from "@/lib/context";

const recent = new Map<string, number[]>();
const LIMIT = 60;

/**
 * One question to Ask Trackr, answered as a stream of server-sent events: progress while Trackr's
 * figures are read, then the answer as it is written. The conversation lives in the browser; each
 * question is audited without its text.
 */
export async function POST(req: Request) {
  const ctx = await requireCtx();
  if (!aiConfigured()) return Response.json({ error: "not_configured" }, { status: 503 });
  const s = await aiSettings(ctx);
  if (!s.enabled) return Response.json({ error: "off" }, { status: 403 });
  const now = Date.now();
  const mine = (recent.get(ctx.userId) ?? []).filter((t) => now - t < 3_600_000);
  if (mine.length >= LIMIT) return Response.json({ error: "rate" }, { status: 429 });
  recent.set(ctx.userId, [...mine, now]);
  let body: { messages?: unknown; page?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "bad_request" }, { status: 400 });
  }
  const history: ChatTurn[] = Array.isArray(body.messages)
    ? body.messages.flatMap((m) => {
        const t = m as ChatTurn;
        return t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && t.content.trim() ? [{ role: t.role, content: t.content.slice(0, 6000) }] : [];
      }).slice(-14)
    : [];
  if (!history.length || history.at(-1)!.role !== "user") return Response.json({ error: "bad_request" }, { status: 400 });
  const page = typeof body.page === "string" && body.page.startsWith("/") ? body.page.slice(0, 300) : null;
  const memory = await aiMemory(ctx);
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      let tools: string[] = [];
      try {
        for await (const e of ask(ctx, history, { mask: s.maskTenants, page, memory })) {
          if (e.type === "done") tools = e.tools;
          send(e);
        }
      } catch (err) {
        send({ type: "error", error: "failed", detail: err instanceof Error ? err.message.slice(0, 300) : "" });
      } finally {
        controller.close();
        await inOrg(ctx, (tx) => tx.insert(schema.auditLog).values({ orgId: ctx.orgId, actorId: ctx.userId, entityType: "ai_question", entityId: randomUUID(), action: "ask", after: { model: aiModel(), tools, chars: history.at(-1)!.content.length, page } })).catch(() => undefined);
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}

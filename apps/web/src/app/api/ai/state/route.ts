import { aiConfigured, aiMemory, aiSettings, saveAiMemory } from "@/lib/ai";
import { requireCtx } from "@/lib/context";

/** Whether Ask Trackr can be used here, and the user's notes for it. */
export async function GET() {
  const ctx = await requireCtx();
  const s = await aiSettings(ctx);
  return Response.json({ configured: aiConfigured(), enabled: s.enabled, masked: s.maskTenants, canAdmin: ctx.canAdmin, memory: await aiMemory(ctx) }, { headers: { "cache-control": "no-store" } });
}

/** Saves what the user wants Ask Trackr to keep in mind. Empty text clears it. */
export async function PUT(req: Request) {
  const ctx = await requireCtx();
  const body = (await req.json().catch(() => ({}))) as { memory?: unknown };
  const text = typeof body.memory === "string" ? body.memory.trim().slice(0, 2000) : "";
  await saveAiMemory(ctx, text);
  return Response.json({ ok: true, memory: text });
}

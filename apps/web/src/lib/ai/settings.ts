import { schema } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import { writeSetting } from "@/lib/analysis";
import { type Ctx, inOrg } from "@/lib/context";

export const AI_SETTING_KEY = "ai";
const memoryKey = (userId: string) => `ai.memory.${userId}`;

export interface AiSettings { enabled: boolean; maskTenants: boolean; enabledBy: string | null; enabledOn: string | null }

async function read(ctx: Pick<Ctx, "orgId" | "userId">, key: string): Promise<unknown> {
  const [row] = await inOrg(ctx, (tx) => tx.select({ v: schema.orgSetting.value }).from(schema.orgSetting).where(and(eq(schema.orgSetting.key, key), isNull(schema.orgSetting.deletedAt))));
  return row?.v ?? null;
}

export async function aiSettings(ctx: Pick<Ctx, "orgId" | "userId">): Promise<AiSettings> {
  const r = ((await read(ctx, AI_SETTING_KEY)) ?? {}) as Record<string, unknown>;
  return { enabled: r.enabled === true, maskTenants: r.maskTenants !== false, enabledBy: typeof r.enabledBy === "string" ? r.enabledBy : null, enabledOn: typeof r.enabledOn === "string" ? r.enabledOn : null };
}
export const saveAiSettings = (ctx: Pick<Ctx, "orgId" | "userId">, s: AiSettings) => writeSetting(ctx, AI_SETTING_KEY, s);

/** What the user wants Ask Trackr to keep in mind, in their own words. Theirs alone, editable and deletable. */
export async function aiMemory(ctx: Pick<Ctx, "orgId" | "userId">): Promise<string> {
  const v = await read(ctx, memoryKey(ctx.userId));
  return typeof v === "object" && v && typeof (v as { text?: unknown }).text === "string" ? (v as { text: string }).text : "";
}
export const saveAiMemory = (ctx: Pick<Ctx, "orgId" | "userId">, text: string) => writeSetting(ctx, memoryKey(ctx.userId), { text: text.slice(0, 2000) });

export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());
export const aiModel = () => process.env.AI_MODEL?.trim() || "claude-sonnet-5-5";

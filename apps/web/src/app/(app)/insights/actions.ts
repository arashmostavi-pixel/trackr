"use server";

import { schema } from "@trackr/db";
import { computeDashboard, loadDataset, loadRuleConfigs, RULES, resolveParams, runInsights, syncFindings, today } from "@trackr/domain";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin, assertWrite, inOrg, requireCtx } from "@/lib/context";

const STATUSES = ["open", "acknowledged", "dismissed"] as const;

/**
 * Acknowledge, dismiss or reopen findings. One finding (ruleKey, entityType, entityId) or a
 * whole group (repeated `entity` fields, "ruleKey|entityType|entityId"). Each decision is
 * stored with who made it and when.
 */
export async function setFindingStatusAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const status = STATUSES.find((s) => s === formData.get("status"));
  const many = formData.getAll("entity").map(String);
  const targets = (many.length ? many : [`${formData.get("ruleKey")}|${formData.get("entityType")}|${formData.get("entityId")}`])
    .map((x) => x.split("|"))
    .filter((x): x is [string, string, string] => x.length === 3 && RULES.some((r) => r.key === x[0]))
    .slice(0, 200);
  if (!status || targets.length === 0) throw new Error("Invalid request");

  await inOrg(ctx, async (tx) => {
    // Make sure today's findings are stored, so the decision has a row to attach to.
    const ds = await loadDataset(tx, today());
    await syncFindings(tx, ctx.orgId, runInsights(ds, await loadRuleConfigs(tx), computeDashboard(ds)), ds.asOf);
    for (const [ruleKey, entityType, entityId] of targets) {
      const where = and(eq(schema.insightFinding.ruleKey, ruleKey), eq(schema.insightFinding.entityType, entityType), eq(schema.insightFinding.entityId, entityId));
      const [row] = await tx.select().from(schema.insightFinding).where(where);
      if (!row || row.status === status) continue;
      await tx.update(schema.insightFinding).set({ status, ownerId: ctx.userId }).where(eq(schema.insightFinding.id, row.id));
      await tx.insert(schema.insightFindingEvent).values({ orgId: ctx.orgId, findingId: row.id, fromStatus: row.status, toStatus: status, note: String(formData.get("note") ?? "") || null });
    }
  });
  revalidatePath("/insights");
  revalidatePath("/");
  const back = String(formData.get("back") ?? "");
  redirect(/^\/insights(\?[\w=&%.-]*)?(#[\w%|.-]*)?$/.test(back) ? back : "/insights");
}

/** Saves one rule's switch and thresholds for this organization. Out-of-range values fall back to the default. */
export async function saveRuleAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const rule = RULES.find((r) => r.key === formData.get("ruleKey"));
  if (!rule) throw new Error("Unknown rule");
  const raw: Record<string, unknown> = {};
  for (const name of Object.keys(rule.params)) raw[name] = formData.get(`p_${name}`);
  const params = resolveParams(rule, raw);
  const enabled = formData.get("enabled") === "on";
  await inOrg(ctx, (tx) =>
    tx
      .insert(schema.insightRuleConfig)
      .values({ orgId: ctx.orgId, ruleKey: rule.key, enabled, params })
      .onConflictDoUpdate({ target: [schema.insightRuleConfig.orgId, schema.insightRuleConfig.ruleKey], set: { enabled, params } }),
  );
  revalidatePath("/insights");
  redirect("/insights/rules?saved=1");
}

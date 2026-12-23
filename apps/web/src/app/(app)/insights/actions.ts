"use server";

import { schema, type Tx } from "@trackr/db";
import { computeDashboard, loadDataset, loadRuleConfigs, RULES, resolveParams, runInsights, syncFindings, today } from "@trackr/domain";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin, assertWrite, type Ctx, inOrg, requireCtx } from "@/lib/context";
import { openBreak, RENEWAL_STAGES, recordLeaseTerms, writeRenewalStage } from "@/lib/leasing";
import { numOf } from "@/lib/parse";

const STATUSES = ["open", "acknowledged", "dismissed"] as const;
const UUID = /^[0-9a-f-]{36}$/i;
const BACK = /^\/(insights|risk)(\/[0-9a-f-]{36})*(\?[\w=&%.-]*)?(#[\w%|.-]*)?$/;
const backOf = (f: FormData) => { const b = String(f.get("back") ?? ""); return BACK.test(b) ? b : "/insights"; };
const withParam = (url: string, k: string, v: string) => {
  const [rest, hash] = url.split("#");
  const [path, q] = rest!.split("?");
  const p = new URLSearchParams(q);
  p.set(k, v);
  return `${path}?${p}${hash ? `#${hash}` : ""}`;
};

type Target = [ruleKey: string, entityType: string, entityId: string];
const targetsOf = (f: FormData) => f.getAll("entity").map((x) => String(x).split("|"))
  .filter((x): x is Target => x.length === 3 && RULES.some((r) => r.key === x[0]) && UUID.test(x[2]!)).slice(0, 200);

/** Makes sure today's findings are stored, so a decision has a row to attach to, then returns the row. */
async function rowsFor(tx: Tx, ctx: Ctx, targets: Target[]) {
  const ds = await loadDataset(tx, today());
  await syncFindings(tx, ctx.orgId, runInsights(ds, await loadRuleConfigs(tx), computeDashboard(ds)), ds.asOf);
  const out = [];
  for (const [ruleKey, entityType, entityId] of targets) {
    const [row] = await tx.select().from(schema.insightFinding).where(and(eq(schema.insightFinding.ruleKey, ruleKey), eq(schema.insightFinding.entityType, entityType), eq(schema.insightFinding.entityId, entityId)));
    if (row) out.push(row);
  }
  return { ds, rows: out };
}

/**
 * Marks findings as seen, dismisses or reopens them: one finding or a whole group (repeated
 * `entity` fields, "ruleKey|entityType|entityId"). Each decision is stored with who and when.
 */
export async function setFindingStatusAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const status = STATUSES.find((s) => s === formData.get("status"));
  const targets = targetsOf(formData);
  if (!status || targets.length === 0) throw new Error("Invalid request");
  await inOrg(ctx, async (tx) => {
    const { rows } = await rowsFor(tx, ctx, targets);
    for (const row of rows) {
      if (row.status === status && !(status === "open" && row.followUpOn)) continue;
      await tx.update(schema.insightFinding).set({ status, ownerId: row.ownerId ?? ctx.userId, ...(status === "open" ? { followUpOn: null } : {}) }).where(eq(schema.insightFinding.id, row.id));
      await tx.insert(schema.insightFindingEvent).values({ orgId: ctx.orgId, findingId: row.id, fromStatus: row.status, toStatus: status, note: String(formData.get("note") ?? "") || null });
    }
  });
  revalidatePath("/", "layout");
  if (status !== "dismissed") redirect(backOf(formData));
  // Says what was dismissed and offers it back; a long group is found under "Show dismissed".
  const to = withParam(backOf(formData).split("#")[0]!, "dismissed_n", String(targets.length));
  redirect(targets.length <= 12 ? withParam(to, "undo", targets.map((x) => x.join("|")).join(",")) : to);
}

/**
 * What was done about one finding, in one form: the renewal stage of a lease, a note, who deals
 * with it and the day to look again. The note also goes into the tenant's history. With a later
 * day, the finding leaves the list and comes back by itself on that day.
 */
export async function saveDecisionAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const [target] = targetsOf(formData);
  if (!target) throw new Error("Invalid request");
  const stage = RENEWAL_STAGES.find((s) => s === formData.get("stage"));
  const note = String(formData.get("note") ?? "").trim().slice(0, 2000) || null;
  const day = String(formData.get("followUpOn") ?? "");
  const followUpOn = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
  const owner = String(formData.get("ownerId") ?? "");
  // A signed renewal can bring its new terms with it, so the lease is up to date in one step.
  const ro = ctx.locale === "ro";
  const newDay = (k: string) => { const v = String(formData.get(k) ?? ""); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
  const signed = target[1] === "lease" && stage === "signed";
  const newEnd = signed ? newDay("newEnd") : null;
  const rentText = signed ? String(formData.get("newRent") ?? "").trim() : "";
  const newRent = rentText ? numOf(rentText) : null;
  if (rentText && (newRent == null || newRent < 0)) redirect(withParam(backOf(formData), "error", ro ? "Chiria nu este un număr." : "The rent is not a number."));
  // The rent of today runs until the new terms start, normally the day after the old end.
  const newFrom = signed ? newDay("newFrom") : null;
  if (newEnd && newFrom && newFrom > newEnd) redirect(withParam(backOf(formData), "error", ro ? "Condițiile noi trebuie să înceapă înainte de noua dată de sfârșit." : "The new terms must start before the new end date."));
  let terms = false;
  await inOrg(ctx, async (tx) => {
    const { ds, rows } = await rowsFor(tx, ctx, [target]);
    const row = rows[0];
    if (!row) return;
    const [member] = UUID.test(owner) ? await tx.select({ id: schema.membership.userId }).from(schema.membership).where(and(eq(schema.membership.userId, owner), isNull(schema.membership.deletedAt))) : [];
    if (target[1] === "lease" && stage) await writeRenewalStage(tx, ctx.orgId, target[2], stage);
    if (signed) {
      const was = await openBreak(tx, target[2]);
      const breakOn = formData.has("newBreak") ? newDay("newBreak") : was;
      terms = !!newEnd || newRent != null || breakOn !== was;
      if (terms) await recordLeaseTerms(tx, { orgId: ctx.orgId, leaseId: target[2], from: newFrom && (newEnd || newFrom <= (ds.leases.find((l) => l.leaseId === target[2])?.end ?? "")) ? newFrom : today(), end: newEnd, rent: newRent, breakOn: breakOn === was ? undefined : breakOn, ro });
    }
    const status = row.status === "dismissed" ? "dismissed" : "acknowledged";
    await tx.update(schema.insightFinding).set({ status, note, followUpOn, ownerId: member?.id ?? null }).where(eq(schema.insightFinding.id, row.id));
    await tx.insert(schema.insightFindingEvent).values({ orgId: ctx.orgId, findingId: row.id, fromStatus: row.status, toStatus: status, note: [note, followUpOn && `follow up ${followUpOn}`].filter(Boolean).join("; ") || null });
    const tenantId = target[1] === "tenant" ? target[2] : target[1] === "lease" ? ds.leases.find((l) => l.leaseId === target[2])?.tenantId : null;
    if (note && note !== row.note && tenantId) await tx.insert(schema.tenantNote).values({ orgId: ctx.orgId, tenantId, body: note, notedOn: today() });
  }).catch((e: Error) => redirect(withParam(backOf(formData), "error", e.message)));
  revalidatePath("/", "layout");
  redirect(withParam(backOf(formData), "decided", terms ? "terms" : followUpOn && followUpOn > today() ? followUpOn : "1"));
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

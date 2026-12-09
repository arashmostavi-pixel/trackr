"use server";

import { schema, type Tx } from "@trackr/db";
import { bankFromIban, isValidIban, normaliseIban, type Proposal } from "@trackr/domain";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, type Ctx, inOrg, requireCtx } from "@/lib/context";
import { loadMatching, SURE } from "@/lib/bank";

const UUID = /^[0-9a-f-]{36}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const go = (path: string, q: Record<string, string>) => redirect(`${path}?${new URLSearchParams(q)}`);

export async function addAccountAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const iban = normaliseIban(str(formData, "iban"));
  const name = str(formData, "name") || null;
  const currency = str(formData, "currency") === "EUR" ? "EUR" : "RON";
  if (!isValidIban(iban)) go("/bank", { error: "This IBAN is not valid. Copy it from the bank's statement or app." });
  const id = await inOrg(ctx, async (tx) => {
    const [hit] = await tx.select().from(schema.bankAccount).where(eq(schema.bankAccount.iban, iban));
    if (hit && !hit.deletedAt) throw new Error("This account is already added.");
    if (hit) {
      await tx.update(schema.bankAccount).set({ deletedAt: null, name, currency }).where(eq(schema.bankAccount.id, hit.id));
      return hit.id;
    }
    const [a] = await tx.insert(schema.bankAccount).values({ orgId: ctx.orgId, iban, name, currency, bank: bankFromIban(iban) }).returning({ id: schema.bankAccount.id });
    return a!.id;
  }).catch((e: Error) => go("/bank", { error: e.message }));
  revalidatePath("/bank");
  redirect(`/bank/${id}?added=1`);
}

export async function renameAccountAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/bank");
  await inOrg(ctx, (tx) => tx.update(schema.bankAccount).set({ name: str(formData, "name") || null }).where(eq(schema.bankAccount.id, id)));
  revalidatePath(`/bank/${id}`);
  redirect(`/bank/${id}`);
}

export async function deleteAccountAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (UUID.test(id)) await inOrg(ctx, (tx) => tx.update(schema.bankAccount).set({ deletedAt: new Date() }).where(eq(schema.bankAccount.id, id)));
  revalidatePath("/bank");
  redirect("/bank");
}

/** Records a confirmed match: a payment from the tenant, split over the charges, linked to the bank line. */
async function record(tx: Tx, ctx: Ctx, p: Proposal, t: { bookedOn: string; amount: number; currency: string; counterpartyName: string | null; counterpartyIban: string | null; reference: string | null }, chargeInfo: Map<string, { currency: string }>, automatic: boolean) {
  const [already] = await tx.select({ id: schema.payment.id }).from(schema.payment).where(and(eq(schema.payment.bankTransactionId, p.txId), isNull(schema.payment.deletedAt)));
  if (already) return 0;
  const currency = chargeInfo.get(p.allocations[0]!.chargeId)?.currency ?? t.currency;
  const total = p.allocations.reduce((a, x) => a + x.amount, 0);
  const [lease] = await tx.select({ le: schema.lease.legalEntityId }).from(schema.lease).where(eq(schema.lease.tenantId, p.tenantId)).limit(1);
  const [pay] = await tx
    .insert(schema.payment)
    .values({
      orgId: ctx.orgId, tenantId: p.tenantId, legalEntityId: lease?.le ?? null, receivedOn: t.bookedOn, amount: total.toFixed(2), currency,
      payerName: t.counterpartyName, payerIban: t.counterpartyIban ? normaliseIban(t.counterpartyIban) : null,
      reference: [t.reference, currency !== t.currency ? `${t.amount.toFixed(2)} ${t.currency} received` : null].filter(Boolean).join(" · ").slice(0, 500) || null,
      bankTransactionId: p.txId, source: "bank_feed", reconStatus: "reconciled",
    })
    .returning({ id: schema.payment.id });
  await tx.insert(schema.paymentAllocation).values(p.allocations.map((a) => ({ orgId: ctx.orgId, paymentId: pay!.id, chargeId: a.chargeId, amount: a.amount.toFixed(2) })));
  for (const a of p.allocations) {
    await tx
      .insert(schema.reconciliationMatch)
      .values({ orgId: ctx.orgId, actualType: "bank_transaction", actualId: p.txId, expectedType: "charge", expectedId: a.chargeId, amount: a.amount.toFixed(2), rule: `${p.how}:${p.fit}`, confidence: p.confidence.toFixed(4), status: "confirmed", automatic, decidedBy: ctx.userId })
      .onConflictDoUpdate({ target: [schema.reconciliationMatch.orgId, schema.reconciliationMatch.actualType, schema.reconciliationMatch.actualId, schema.reconciliationMatch.expectedType, schema.reconciliationMatch.expectedId], set: { status: "confirmed", decidedBy: ctx.userId, amount: a.amount.toFixed(2), deletedAt: null } });
  }
  return 1;
}

/** Confirms suggested matches. Suggestions are worked out again here, so only what the rules propose is recorded. */
export async function confirmMatchesAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "accountId");
  if (!UUID.test(id)) redirect("/bank");
  const all = formData.get("all") === "sure";
  const wanted = new Set(formData.getAll("txId").map(String).filter((s) => UUID.test(s)));
  const n = await inOrg(ctx, async (tx) => {
    const m = await loadMatching(tx, id);
    if (!m) return 0;
    let count = 0;
    for (const p of m.proposals) {
      if (all ? p.confidence < SURE : !wanted.has(p.txId)) continue;
      count += await record(tx, ctx, p, m.waiting.find((t) => t.id === p.txId)!, m.chargeInfo, true);
    }
    return count;
  });
  revalidatePath("/", "layout");
  go(`/bank/${id}`, { matched: String(n) });
}

/** A person says who paid; the amount goes to that tenant's oldest unpaid rent. */
export async function matchToTenantAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "accountId");
  const txId = str(formData, "txId");
  const tenantId = str(formData, "tenantId");
  if (!UUID.test(id) || !UUID.test(txId) || !UUID.test(tenantId)) redirect("/bank");
  const n = await inOrg(ctx, async (tx) => {
    const m = await loadMatching(tx, id, { onlyTxId: txId, onlyTenantId: tenantId });
    const p = m?.proposals[0];
    if (!m || !p) return 0;
    return record(tx, ctx, { ...p, how: "name", confidence: 1 }, m.waiting[0]!, m.chargeInfo, false);
  });
  revalidatePath("/", "layout");
  go(`/bank/${id}`, n ? { matched: "1" } : { error: "That tenant has no unpaid rent to match." });
}

export async function rejectMatchAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "accountId");
  const txId = str(formData, "txId");
  const chargeIds = formData.getAll("chargeId").map(String).filter((s) => UUID.test(s));
  if (!UUID.test(id) || !UUID.test(txId)) redirect("/bank");
  await inOrg(ctx, async (tx) => {
    for (const chargeId of chargeIds)
      await tx
        .insert(schema.reconciliationMatch)
        .values({ orgId: ctx.orgId, actualType: "bank_transaction", actualId: txId, expectedType: "charge", expectedId: chargeId, amount: "0", rule: "rejected", confidence: "0", status: "rejected", automatic: false, decidedBy: ctx.userId })
        .onConflictDoUpdate({ target: [schema.reconciliationMatch.orgId, schema.reconciliationMatch.actualType, schema.reconciliationMatch.actualId, schema.reconciliationMatch.expectedType, schema.reconciliationMatch.expectedId], set: { status: "rejected", decidedBy: ctx.userId, deletedAt: null } });
  });
  revalidatePath(`/bank/${id}`);
  redirect(`/bank/${id}`);
}

/** Marks a line as not rent (own transfers, fees, refunds) or brings it back. */
export async function ignoreTxAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "accountId");
  const txId = str(formData, "txId");
  if (!UUID.test(id) || !UUID.test(txId)) redirect("/bank");
  await inOrg(ctx, (tx) => tx.update(schema.bankTransaction).set({ ignored: formData.get("ignored") === "1" }).where(eq(schema.bankTransaction.id, txId)));
  revalidatePath(`/bank/${id}`);
  redirect(`/bank/${id}${str(formData, "tab") ? `?tab=${str(formData, "tab")}` : ""}`);
}

/** Undoes a confirmed match: removes the payment it created. */
export async function unmatchAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "accountId");
  const txId = str(formData, "txId");
  if (!UUID.test(id) || !UUID.test(txId)) redirect("/bank");
  await inOrg(ctx, async (tx) => {
    const pays = await tx.select({ id: schema.payment.id }).from(schema.payment).where(and(eq(schema.payment.bankTransactionId, txId), isNull(schema.payment.deletedAt)));
    const now = new Date();
    for (const p of pays) {
      await tx.update(schema.paymentAllocation).set({ deletedAt: now }).where(eq(schema.paymentAllocation.paymentId, p.id));
      await tx.update(schema.payment).set({ deletedAt: now }).where(eq(schema.payment.id, p.id));
    }
    await tx.update(schema.reconciliationMatch).set({ deletedAt: now }).where(and(eq(schema.reconciliationMatch.actualId, txId), eq(schema.reconciliationMatch.status, "confirmed")));
  });
  revalidatePath("/", "layout");
  redirect(`/bank/${id}?tab=all`);
}

"use server";

import { schema } from "@trackr/db";
import { bankFromIban, isValidIban, normaliseIban } from "@trackr/domain";
import { assignBill, assignTenant, autoConfirm, BANK_SETTING_KEY, bookAsCost, confirmLines, rejectLine, setAside, undoLines } from "@trackr/domain/bank";
import { disconnectFeed, syncFeed } from "@trackr/domain/bank-feed";
import type { CostLine } from "@trackr/domain/efactura";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { assertAdmin, assertWrite, inOrg, requireCtx } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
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
  if (UUID.test(id)) await inOrg(ctx, (tx) => tx.update(schema.bankAccount).set({ deletedAt: new Date(), connectionId: null }).where(eq(schema.bankAccount.id, id)));
  revalidatePath("/bank");
  redirect("/bank");
}

export async function saveBankSettingsAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const value = { autoConfirm: formData.get("autoConfirm") === "on" };
  const booked = await inOrg(ctx, async (tx) => {
    await tx.insert(schema.orgSetting).values({ orgId: ctx.orgId, key: BANK_SETTING_KEY, value })
      .onConflictDoUpdate({ target: [schema.orgSetting.orgId, schema.orgSetting.key], set: { value, deletedAt: null } });
    return autoConfirm(tx, ctx.orgId);
  });
  revalidatePath("/", "layout");
  go("/bank", { saved: "1", booked: String(booked) });
}

export async function disconnectFeedAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const id = str(formData, "id");
  if (UUID.test(id)) await inOrg(ctx, (tx) => disconnectFeed(tx, id));
  revalidatePath("/bank");
  go("/bank", { disconnected: "1" });
}

// ---------------------------------------------------------------- called from the inbox, without leaving the page

export interface Done { ids: string[]; error?: "none" | "failed" }
type W = { orgId: string; userId: string; automatic: boolean };

async function act(run: (tx: Parameters<Parameters<typeof inOrg>[1]>[0], w: W) => Promise<string[]>): Promise<Done> {
  const ctx = await requireCtx();
  assertWrite(ctx);
  try {
    const ids = await inOrg(ctx, (tx) => run(tx, { orgId: ctx.orgId, userId: ctx.userId, automatic: false }));
    revalidatePath("/", "layout");
    return ids.length ? { ids } : { ids, error: "none" };
  } catch (err) {
    console.error("bank:", err);
    return { ids: [], error: "failed" };
  }
}
const clean = (ids: string[]) => (Array.isArray(ids) ? ids : []).filter((x) => UUID.test(String(x))).slice(0, 3000);

export async function confirmAction(ids: string[]): Promise<Done> {
  return act((tx, w) => confirmLines(tx, w, clean(ids)));
}
export async function assignAction(id: string, to: { tenantId?: string; billId?: string; propertyId?: string; costLine?: string }): Promise<Done> {
  return act(async (tx, w) => {
    if (!UUID.test(id)) return [];
    const ok = to.tenantId && UUID.test(to.tenantId) ? await assignTenant(tx, w, id, to.tenantId)
      : to.billId && UUID.test(to.billId) ? await assignBill(tx, w, id, to.billId)
        : to.propertyId && UUID.test(to.propertyId) && COST_LINES.some(([k]) => k === to.costLine) ? await bookAsCost(tx, w, id, { propertyId: to.propertyId, costLine: to.costLine as CostLine })
          : false;
    return ok ? [id] : [];
  });
}
export async function rejectAction(id: string): Promise<Done> {
  return act(async (tx, w) => (UUID.test(id) ? (await rejectLine(tx, w, id), [id]) : []));
}
export async function asideAction(id: string, always: boolean): Promise<Done> {
  return act(async (tx, w) => (UUID.test(id) ? (await setAside(tx, w.orgId, id, always === true), [id]) : []));
}
export async function undoAction(ids: string[]): Promise<Done> {
  return act(async (tx) => { const c = clean(ids); await undoLines(tx, c); return c; });
}
/** From the list of all transactions. */
export async function undoLineAction(formData: FormData) {
  await undoAction([str(formData, "txId")]);
}

/** Brings a live connection up to date while someone is looking, passing on their address as banks require. */
export async function syncFeedAction(id: string): Promise<{ added: number; confirmed: number; error: string | null }> {
  const ctx = await requireCtx();
  assertWrite(ctx);
  if (!UUID.test(id)) return { added: 0, confirmed: 0, error: "Unknown connection" };
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip");
  const userAgent = h.get("user-agent");
  try {
    const r = await inOrg(ctx, async (tx) => {
      const [c] = await tx.select({ id: schema.connection.id }).from(schema.connection).where(and(eq(schema.connection.id, id), isNull(schema.connection.deletedAt)));
      return c ? syncFeed(tx, ctx.orgId, id, ip && userAgent ? { ip, userAgent } : null) : { added: 0, confirmed: 0, error: "This connection no longer exists." };
    });
    revalidatePath("/", "layout");
    return r;
  } catch (err) {
    console.error("bank feed:", err);
    return { added: 0, confirmed: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

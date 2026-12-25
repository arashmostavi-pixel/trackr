"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { ensureCharges } from "@trackr/importer";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { type FileKind, fileProblem, storeFile } from "@/lib/files";
import { recordLeaseTerms, RENEWAL_STAGES, writeRenewalStage } from "@/lib/leasing";
import { numOf } from "@/lib/parse";

const UUID = /^[0-9a-f-]{36}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const day = (f: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(f, k)) ? str(f, k) : null);

async function start(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "leaseId");
  if (!UUID.test(id)) redirect("/tenants");
  const go = (q: Record<string, string>, hash = ""): never => redirect(`/leases/${id}?${new URLSearchParams(q)}${hash}`);
  return { ctx, id, go, ro: ctx.locale === "ro" };
}

/** New end date, rent or break option: recorded as an amendment, the old terms stay in the history. */
export async function changeTermsAction(formData: FormData) {
  const { ctx, id, go, ro } = await start(formData);
  const end = day(formData, "end");
  const rentText = str(formData, "rent");
  const rent = rentText ? numOf(rentText) : null;
  if (rentText && (rent == null || rent < 0)) go({ error: ro ? "Chiria nu este un număr." : "The rent is not a number." }, "#terms");
  const was = str(formData, "breakWas") || null;
  const breakOn = day(formData, "breakOn");
  if (!end && rent == null && breakOn === was) go({ error: ro ? "Introdu o nouă dată de sfârșit, o nouă chirie sau schimbă opțiunea de reziliere." : "Enter a new end date or a new rent, or change the break option." }, "#terms");
  await inOrg(ctx, (tx) => recordLeaseTerms(tx, { orgId: ctx.orgId, leaseId: id, from: day(formData, "from") ?? today(), end, rent, breakOn: breakOn === was ? undefined : breakOn, ro }))
    .catch((e: Error) => go({ error: e.message }, "#terms"));
  revalidatePath("/", "layout");
  go({ saved: "terms" });
}

/** The facts beside the rent: number, invoicing terms, VAT, deposit and where the renewal stands. */
export async function saveLeaseAction(formData: FormData) {
  const { ctx, id, go, ro } = await start(formData);
  const vatText = str(formData, "vatPct");
  const vat = vatText ? numOf(vatText) : null;
  if (vatText && (vat == null || vat < 0 || vat > 100)) go({ error: ro ? "Cota de TVA trebuie să fie între 0 și 100." : "The VAT rate must be between 0 and 100." }, "#details");
  const days = Number(str(formData, "paymentTermsDays"));
  if (!Number.isInteger(days) || days < 0 || days > 365) go({ error: ro ? "Zilele de plată trebuie să fie un număr între 0 și 365." : "Days to pay must be a number between 0 and 365." }, "#details");
  const depositText = str(formData, "deposit");
  const deposit = depositText ? numOf(depositText) : null;
  if (depositText && (deposit == null || deposit < 0)) go({ error: ro ? "Garanția nu este un număr." : "The deposit is not a number." }, "#details");
  await inOrg(ctx, async (tx) => {
    const [lease] = await tx.select().from(schema.lease).where(and(eq(schema.lease.id, id), isNull(schema.lease.deletedAt)));
    if (!lease) throw new Error("Lease not found");
    const ref = str(formData, "reference").slice(0, 120);
    // An imported lease carries a hidden matching name; it is replaced only by a real number.
    const hidden = /^(imp|auto):/.test(lease.reference ?? "");
    await tx.update(schema.lease).set({
      reference: ref || (hidden ? lease.reference : null), paymentTermsDays: days, vatPct: vat == null ? null : vat.toFixed(2),
      invoiceCurrency: str(formData, "invoiceCurrency") === "EUR" ? "EUR" : "RON",
    }).where(eq(schema.lease.id, id));
    const sec = schema.leaseSecurity;
    const held = await tx.select().from(sec).where(and(eq(sec.leaseId, id), isNull(sec.deletedAt)));
    if (held.length <= 1) {
      const kind = (["cash_deposit", "bank_guarantee", "parent_guarantee"] as const).find((k) => k === str(formData, "depositKind")) ?? "cash_deposit";
      const set = { kind, amount: (deposit ?? 0).toFixed(2), currency: str(formData, "depositCurrency") === "RON" ? "RON" : "EUR", expiresOn: day(formData, "depositExpires") };
      if (!deposit) { if (held[0]) await tx.update(sec).set({ deletedAt: new Date() }).where(eq(sec.id, held[0].id)); }
      else if (held[0]) await tx.update(sec).set(set).where(eq(sec.id, held[0].id));
      else await tx.insert(sec).values({ orgId: ctx.orgId, leaseId: id, ...set });
    }
    const stage = RENEWAL_STAGES.find((s) => s === str(formData, "stage"));
    if (stage && lease.type === "commercial") await writeRenewalStage(tx, ctx.orgId, id, stage);
    await ensureCharges(tx, ctx.orgId, today().slice(0, 7));
  }).catch((e: Error) => go({ error: e.message }, "#details"));
  revalidatePath("/", "layout");
  go({ saved: "details" }, "#details");
}

export async function uploadLeaseFileAction(formData: FormData) {
  const { ctx, id, go } = await start(formData);
  const file = formData.get("file");
  const problem = fileProblem(file instanceof File ? file : null);
  if (problem) go({ error: problem }, "#documents");
  const kind = ((["contract", "amendment", "other"] as const).find((k) => k === str(formData, "kind")) ?? "contract") as FileKind;
  await inOrg(ctx, async (tx) => {
    const [l] = await tx.select({ id: schema.lease.id }).from(schema.lease).where(and(eq(schema.lease.id, id), isNull(schema.lease.deletedAt)));
    if (!l) throw new Error("Lease not found");
    await storeFile(tx, ctx.orgId, "lease", id, file as File, kind, str(formData, "note") || null);
  });
  revalidatePath(`/leases/${id}`);
  go({ uploaded: "1" }, "#documents");
}

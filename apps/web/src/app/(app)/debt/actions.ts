"use server";

import { schema } from "@trackr/db";
import { addMonths, allInRate, buildSchedule, today } from "@trackr/domain";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { type FileKind, FILE_KINDS, fileProblem, storeFile } from "@/lib/files";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** Accepts 1,000,000.50 / 1.000.000,50 / 1.200.000 / 5,5 / 2.10 as numbers. */
function numOf(raw: string): number | null {
  let s = raw.replace(/[\s€]|RON|EUR|%/gi, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // The separator that comes last is the decimal one.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const fail = (path: string, msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(msg)}`);

/** Creates or updates a loan from the simple form, then (re)builds its schedule if asked. */
export async function saveLoanAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const back = id && UUID.test(id) ? `/debt/${id}/edit` : "/debt/new";
  const name = str(formData, "name");
  const lender = str(formData, "lender");
  const amount = numOf(str(formData, "facilityAmount"));
  const currency = str(formData, "currency") === "RON" ? "RON" : "EUR";
  const signedOn = str(formData, "signedOn");
  const maturity = str(formData, "maturityDate");
  const firstPay = str(formData, "firstPaymentDate");
  const rateType = str(formData, "rateType") === "fixed" ? "fixed" : "floating";
  const fixedRate = numOf(str(formData, "fixedRatePct"));
  const margin = numOf(str(formData, "marginPct"));
  const baseRate = numOf(str(formData, "baseRatePct"));
  const refRate = str(formData, "referenceRate") || null;
  const hedgeKind = (["swap", "cap", "none"] as const).find((k) => k === str(formData, "hedgeKind")) ?? null;
  const hedgedPct = numOf(str(formData, "hedgedPct"));
  const hedgeEndsOn = str(formData, "hedgeEndsOn");
  const capStrike = numOf(str(formData, "capStrikePct"));
  const amort = (["linear", "annuity", "bullet", "custom"] as const).find((a) => a === str(formData, "amortisationType")) ?? "annuity";
  const freq = [1, 3, 6, 12].find((n) => String(n) === str(formData, "paymentFrequencyMonths")) ?? 3;
  const notes = str(formData, "notes") || null;
  const propertyIds = [...new Set(formData.getAll("propertyId").map(String).filter((s) => UUID.test(s)))];
  const build = formData.get("buildSchedule") === "on";

  if (!name) fail(back, "Give the loan a name, for example the bank and the building.");
  if (!lender) fail(back, "Enter the bank or lender.");
  if (amount == null || amount <= 0) fail(back, "Enter the loan amount.");
  if (!DATE.test(maturity)) fail(back, "Enter the final repayment date.");
  if (signedOn && !DATE.test(signedOn)) fail(back, "The signing date is not a date.");
  if (signedOn && signedOn >= maturity) fail(back, "The final repayment date must be after the signing date.");
  if (firstPay && (!DATE.test(firstPay) || firstPay > maturity)) fail(back, "The first payment date must be before the final repayment date.");
  if (rateType === "fixed" && (fixedRate == null || fixedRate < 0 || fixedRate > 50)) fail(back, "Enter the fixed interest rate in %, for example 6.5.");
  if (rateType === "floating" && (margin == null || margin < 0 || margin > 50)) fail(back, "Enter the bank's margin in %, for example 2.75.");
  if (hedgedPct != null && (hedgedPct < 0 || hedgedPct > 100)) fail(back, "The share hedged is a percentage from 0 to 100.");
  if (hedgeEndsOn && !DATE.test(hedgeEndsOn)) fail(back, "The hedge end date is not a date.");

  const values = {
    name, lender, currency, maturityDate: maturity, rateType, amortisationType: amort, paymentFrequencyMonths: freq, notes,
    facilityAmount: amount!.toFixed(2), signedOn: signedOn || null, firstPaymentDate: firstPay || null,
    fixedRatePct: rateType === "fixed" ? String(fixedRate) : null,
    marginPct: rateType === "floating" ? String(margin) : null,
    baseRatePct: rateType === "floating" && baseRate != null ? String(baseRate) : null,
    referenceRate: rateType === "floating" ? refRate : null,
    hedgeKind: rateType === "floating" ? hedgeKind : null,
    hedgedPct: rateType === "floating" && hedgeKind !== "none" && hedgedPct != null ? hedgedPct.toFixed(2) : rateType === "floating" && hedgeKind === "none" ? "0.00" : null,
    hedgeEndsOn: rateType === "floating" && hedgeKind !== "none" && hedgeEndsOn ? hedgeEndsOn : null,
    capStrikePct: rateType === "floating" && hedgeKind === "cap" && capStrike != null ? String(capStrike) : null,
  } as const;

  const loanId = await inOrg(ctx, async (tx) => {
    let lid = id && UUID.test(id) ? id : null;
    if (lid) await tx.update(schema.loan).set(values).where(eq(schema.loan.id, lid));
    else lid = (await tx.insert(schema.loan).values({ orgId: ctx.orgId, ...values }).returning({ id: schema.loan.id }))[0]!.id;
    const links = await tx.select().from(schema.loanProperty).where(and(eq(schema.loanProperty.loanId, lid), isNull(schema.loanProperty.deletedAt)));
    const gone = links.filter((l) => !propertyIds.includes(l.propertyId)).map((l) => l.id);
    if (gone.length) await tx.update(schema.loanProperty).set({ deletedAt: new Date() }).where(inArray(schema.loanProperty.id, gone));
    const add = propertyIds.filter((p) => !links.some((l) => l.propertyId === p));
    if (add.length) await tx.insert(schema.loanProperty).values(add.map((propertyId) => ({ orgId: ctx.orgId, loanId: lid!, propertyId })));
    if (build && amort !== "custom") await rebuild(tx, ctx.orgId, lid);
    const file = formData.get("file");
    if (file instanceof File && file.size > 0) {
      const problem = fileProblem(file);
      if (problem) throw new Error(problem);
      await storeFile(tx, ctx.orgId, "loan", lid, file, "contract", null);
    }
    return lid;
  }).catch((e: Error) => fail(back, e.message));
  revalidatePath("/", "layout");
  redirect(`/debt/${loanId}?saved=1`);
}

async function rebuild(tx: Parameters<Parameters<typeof inOrg>[1]>[0], orgId: string, loanId: string) {
  const [l] = await tx.select().from(schema.loan).where(eq(schema.loan.id, loanId));
  if (!l) throw new Error("Loan not found");
  const rate = allInRate({ rateType: l.rateType, fixedRatePct: l.fixedRatePct == null ? null : Number(l.fixedRatePct), marginPct: l.marginPct == null ? null : Number(l.marginPct), baseRatePct: l.baseRatePct == null ? null : Number(l.baseRatePct) });
  if (rate == null) throw new Error("Enter the interest rate before building the schedule.");
  if (l.amortisationType === "custom") throw new Error("This loan follows the bank's own schedule. Import it instead.");
  const start = l.signedOn ?? today();
  const first = l.firstPaymentDate ?? addMonths(start, l.paymentFrequencyMonths);
  const lines = buildSchedule({ amount: Number(l.facilityAmount), ratePct: rate, firstPaymentDate: first, maturityDate: l.maturityDate, frequencyMonths: l.paymentFrequencyMonths, type: l.amortisationType });
  await tx.update(schema.loanScheduleLine).set({ deletedAt: new Date() }).where(and(eq(schema.loanScheduleLine.loanId, loanId), eq(schema.loanScheduleLine.kind, "scheduled"), isNull(schema.loanScheduleLine.deletedAt)));
  if (lines.length)
    await tx.insert(schema.loanScheduleLine).values(lines.map((x) => ({
      orgId, loanId, date: x.date, principal: x.principal.toFixed(2), interest: x.interest.toFixed(2), closingBalance: x.balance.toFixed(2), kind: "scheduled" as const,
    })));
  return lines.length;
}

export async function rebuildScheduleAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/debt");
  const n = await inOrg(ctx, (tx) => rebuild(tx, ctx.orgId, id)).catch((e: Error) => fail(`/debt/${id}`, e.message));
  revalidatePath("/", "layout");
  redirect(`/debt/${id}?built=${n}`);
}

export async function deleteLoanAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/debt");
  await inOrg(ctx, async (tx) => {
    const now = new Date();
    await tx.update(schema.loanScheduleLine).set({ deletedAt: now }).where(and(eq(schema.loanScheduleLine.loanId, id), isNull(schema.loanScheduleLine.deletedAt)));
    await tx.update(schema.loanCovenant).set({ deletedAt: now }).where(and(eq(schema.loanCovenant.loanId, id), isNull(schema.loanCovenant.deletedAt)));
    await tx.update(schema.loanProperty).set({ deletedAt: now }).where(and(eq(schema.loanProperty.loanId, id), isNull(schema.loanProperty.deletedAt)));
    await tx.update(schema.loan).set({ deletedAt: now }).where(eq(schema.loan.id, id));
  });
  revalidatePath("/", "layout");
  redirect("/debt?deleted=1");
}

export async function uploadLoanFileAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/debt");
  const file = formData.get("file");
  const problem = fileProblem(file instanceof File ? file : null);
  if (problem) fail(`/debt/${id}`, problem);
  const kind = (FILE_KINDS.find((k) => k === str(formData, "kind")) ?? "contract") as FileKind;
  await inOrg(ctx, async (tx) => {
    const [l] = await tx.select({ id: schema.loan.id }).from(schema.loan).where(and(eq(schema.loan.id, id), isNull(schema.loan.deletedAt)));
    if (!l) throw new Error("Loan not found");
    await storeFile(tx, ctx.orgId, "loan", id, file as File, kind, str(formData, "note") || null);
  });
  revalidatePath(`/debt/${id}`);
  redirect(`/debt/${id}?uploaded=1#documents`);
}

export async function deleteFileAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "fileId");
  const back = str(formData, "back");
  if (UUID.test(id)) await inOrg(ctx, (tx) => tx.update(schema.attachment).set({ deletedAt: new Date() }).where(eq(schema.attachment.id, id)));
  revalidatePath("/", "layout");
  redirect(back.startsWith("/") && !back.startsWith("//") ? back : "/debt");
}

/** Adds a bank condition. LTV is entered in % (65 = 65%), DSCR and ICR as a multiple (1.2 = 1.20x). */
export async function addCovenantAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/debt");
  const kind = (["ltv", "dscr", "icr"] as const).find((k) => k === str(formData, "kind"));
  const raw = numOf(str(formData, "threshold"));
  if (!kind || raw == null || raw <= 0) fail(`/debt/${id}`, "Choose a condition and enter its limit.");
  const threshold = kind === "ltv" ? (raw! > 1.5 ? raw! / 100 : raw!) : raw!;
  await inOrg(ctx, (tx) =>
    tx.insert(schema.loanCovenant).values({ orgId: ctx.orgId, loanId: id, kind: kind!, operator: kind === "ltv" ? "max" : "min", threshold: String(threshold) }),
  );
  revalidatePath("/", "layout");
  redirect(`/debt/${id}#conditions`);
}

export async function deleteCovenantAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const cid = str(formData, "covenantId");
  if (UUID.test(cid)) await inOrg(ctx, (tx) => tx.update(schema.loanCovenant).set({ deletedAt: new Date() }).where(eq(schema.loanCovenant.id, cid)));
  revalidatePath("/", "layout");
  redirect(UUID.test(id) ? `/debt/${id}#conditions` : "/debt");
}

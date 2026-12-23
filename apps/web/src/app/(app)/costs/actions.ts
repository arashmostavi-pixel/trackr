"use server";

import { schema } from "@trackr/db";
import { monthEnd, today } from "@trackr/domain";
import { type CostLine } from "@trackr/domain/efactura";
import { ensureCategory } from "@trackr/domain/efactura-jobs";
import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";
import { fileProblem, storeFile } from "@/lib/files";
import { sayer } from "@/lib/i18n";
import { numOf } from "@/lib/parse";

const UUID = /^[0-9a-f-]{36}$/i;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const day = (f: FormData, k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(str(f, k)) ? str(f, k) : null);

/** Records a cost, or corrects one when `id` is given, with its invoice or receipt attached. */
export async function saveCostAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const say = sayer(ctx.locale);
  const id = str(formData, "id");
  const editing = UUID.test(id);
  const here = editing ? `/costs/${id}` : "/costs/new";
  const fail = (m: string): never => redirect(`${here}?error=${encodeURIComponent(m)}`);
  const propertyId = str(formData, "propertyId");
  if (!UUID.test(propertyId)) fail(say("Choose the property.", "Alege proprietatea."));
  const line = COST_LINES.find(([k]) => k === str(formData, "costLine"))?.[0] as CostLine | undefined;
  if (!line) fail(say("Choose what the cost is for.", "Alege tipul costului."));
  const net = numOf(str(formData, "net"));
  if (net == null || net === 0) fail(say("Enter the amount without VAT, for example 1,250.00.", "Introdu suma fără TVA, de exemplu 1.250,00."));
  const rate = numOf(str(formData, "vatPct")) ?? 0;
  const typedVat = numOf(str(formData, "vat"));
  const vat = typedVat ?? Math.round(net! * rate) / 100;
  const invoiceDate = day(formData, "invoiceDate") ?? today();
  const from = day(formData, "serviceFrom") ?? `${invoiceDate.slice(0, 7)}-01`;
  const to = day(formData, "serviceTo") ?? monthEnd(from);
  if (to < from) fail(say("The period ends before it starts.", "Perioada se termină înainte să înceapă."));
  const paidOn = day(formData, "paidOn");
  if (paidOn && paidOn > today()) fail(say("The payment date is in the future.", "Data plății este în viitor."));
  const file = formData.get("file");
  const f = file instanceof File && file.size > 0 ? file : null;
  const problem = f ? fileProblem(f) : null;
  if (problem) fail(problem);
  const supplier = str(formData, "supplier").slice(0, 200);

  const saved = await inOrg(ctx, async (tx) => {
    const cat = await ensureCategory(tx, ctx.orgId, line!);
    let supplierId: string | null = null;
    if (supplier) {
      const [hit] = await tx.select({ id: schema.supplier.id }).from(schema.supplier).where(and(sql`lower(${schema.supplier.name}) = lower(${supplier})`, isNull(schema.supplier.deletedAt)));
      supplierId = hit?.id ?? (await tx.insert(schema.supplier).values({ orgId: ctx.orgId, name: supplier }).returning({ id: schema.supplier.id }))[0]!.id;
    }
    const values = {
      propertyId, supplierId, categoryId: cat.id, nature: str(formData, "capex") === "on" ? ("capex" as const) : ("opex" as const), recoverable: str(formData, "recoverable") === "on",
      invoiceNo: str(formData, "invoiceNo").slice(0, 100) || null, invoiceDate, serviceFrom: from, serviceTo: to, netAmount: net!.toFixed(2), vatAmount: vat.toFixed(2),
      currency: str(formData, "currency") === "EUR" ? "EUR" : "RON", dueDate: day(formData, "dueDate"), paidOn,
    };
    let expenseId = id;
    if (editing) await tx.update(schema.expense).set(values).where(and(eq(schema.expense.id, id), isNull(schema.expense.deletedAt)));
    else {
      // The same invoice typed twice is almost always a slip.
      if (values.invoiceNo && supplierId) {
        const [twin] = await tx.select({ id: schema.expense.id }).from(schema.expense).where(and(eq(schema.expense.supplierId, supplierId), eq(schema.expense.invoiceNo, values.invoiceNo), isNull(schema.expense.deletedAt)));
        if (twin && str(formData, "again") !== "on") return { twin: twin.id };
      }
      expenseId = (await tx.insert(schema.expense).values({ orgId: ctx.orgId, createdBy: ctx.userId, source: "manual", ...values }).returning({ id: schema.expense.id }))[0]!.id;
    }
    if (f) await storeFile(tx, ctx.orgId, "expense", expenseId, f, "invoice", null);
    return { id: expenseId };
  });
  if ("twin" in saved) fail(say(`Invoice ${str(formData, "invoiceNo")} from ${supplier} is already recorded. Tick "Record it anyway" if this is another one.`, `Factura ${str(formData, "invoiceNo")} de la ${supplier} este deja înregistrată. Bifează „Înregistreaz-o oricum” dacă este alta.`));
  revalidatePath("/", "layout");
  if (str(formData, "next") === "another") redirect(`/costs/new?property=${propertyId}&saved=1`);
  redirect(`/costs?saved=1&month=${from.slice(0, 7)}`);
}

export async function deleteCostAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (UUID.test(id)) await inOrg(ctx, (tx) => tx.update(schema.expense).set({ deletedAt: new Date() }).where(eq(schema.expense.id, id)));
  revalidatePath("/", "layout");
  redirect("/costs?deleted=1");
}

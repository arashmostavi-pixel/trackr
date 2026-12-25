"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { disconnect, EFACTURA_SETTING_KEY, lookupCompanies, validateAtAnaf } from "@trackr/domain/anaf";
import { COUNTIES, type CostLine, cuiDigits, isValidCui } from "@trackr/domain/efactura";
import { bookReceived, createStorno, documentFor, fetchReceived, issueInvoice, prepareDrafts, readBlob, refreshStatuses, sendInvoice } from "@trackr/domain/efactura-jobs";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ensureCharges } from "@trackr/importer";
import { assertAdmin, assertWrite, inOrg, requireCtx } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const isId = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
const back = (path: string, q: Record<string, string>) => `${path}?${new URLSearchParams(q)}`;
const done = (path: string, q: Record<string, string>) => {
  revalidatePath("/efactura", "layout");
  redirect(back(path, q));
};

/** The fiscal details of one company, as they go on its invoices. */
export async function saveEntityAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const id = str(formData, "id");
  if (!isId(id)) throw new Error("Invalid company");
  const taxId = str(formData, "taxId").toUpperCase().replace(/\s+/g, "");
  if (taxId && !isValidCui(taxId)) done("/efactura/setup", { error: "The CUI's control digit is wrong. Check the number." });
  const iban = str(formData, "iban").toUpperCase().replace(/\s+/g, "");
  if (iban && !/^RO\d{2}[A-Z]{4}[0-9A-Z]{16}$/.test(iban)) done("/efactura/setup", { error: "The IBAN does not look like a Romanian IBAN." });
  const county = str(formData, "county");
  const series = str(formData, "invoiceSeries").toUpperCase();
  if (series && !/^[A-Z0-9-]{1,10}$/.test(series)) done("/efactura/setup", { error: "The series can use letters, digits and dashes, up to 10." });
  const next = Number(str(formData, "invoiceNext") || 1);
  await inOrg(ctx, async (tx) => {
    const [cur] = await tx.select().from(schema.legalEntity).where(eq(schema.legalEntity.id, id));
    if (!cur) throw new Error("Company not found");
    // The next number can only move forward: an invoice number must never be used twice.
    const invoiceNext = Number.isInteger(next) && next >= cur.invoiceNext ? next : cur.invoiceNext;
    await tx.update(schema.legalEntity).set({
      taxId: taxId || null, regCom: str(formData, "regCom") || null, street: str(formData, "street") || null, city: str(formData, "city") || null,
      county: COUNTIES.some((c) => c.code === county) ? county : null, postalCode: str(formData, "postalCode") || null,
      iban: iban || null, bankName: str(formData, "bankName") || null, email: str(formData, "email") || null, phone: str(formData, "phone") || null,
      invoiceSeries: series || null, invoiceNext, invoiceDueDays: Math.max(0, Math.min(120, Number(str(formData, "invoiceDueDays") || 10))),
      vatRegistered: formData.get("vatRegistered") === "on",
    }).where(eq(schema.legalEntity.id, id));
  });
  done("/efactura/setup", { saved: "1" });
}

/** Fills a company's name, address, trade register number and VAT status from ANAF's public register. */
export async function checkEntityAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const id = str(formData, "id");
  const r = await inOrg(ctx, async (tx) => {
    const [e] = await tx.select().from(schema.legalEntity).where(eq(schema.legalEntity.id, id));
    const cui = cuiDigits(e?.taxId);
    if (!e || !cui) return { error: "Enter the company's CUI first." };
    let found;
    try {
      found = await lookupCompanies([cui], today(), { tx, orgId: ctx.orgId });
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
    const f = found.found[0];
    if (!f) return { error: `ANAF has no company with CUI ${cui}.` };
    const sector = f.county === "RO-B" && f.city?.startsWith("SECTOR") ? `Sector ${f.city.slice(6)}` : f.city;
    await tx.update(schema.legalEntity).set({
      anafProfile: f, anafCheckedOn: f.checkedOn, vatRegistered: f.vatPayer, taxId: f.vatPayer ? `RO${f.cui}` : f.cui,
      regCom: f.regCom ?? e.regCom, street: f.street ?? e.street, city: sector ?? e.city, county: f.county ?? e.county, postalCode: f.postal ?? e.postalCode,
    }).where(eq(schema.legalEntity.id, id));
    return { ok: f.name };
  });
  if ("error" in r) done("/efactura/setup", { error: r.error! });
  done("/efactura/setup", { checked: r.ok! });
}

export async function saveSettingsAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const value = { environment: str(formData, "environment") === "prod" ? "prod" : "test", sendOnIssue: formData.get("sendOnIssue") === "on", autoSync: formData.get("autoSync") === "on" };
  await inOrg(ctx, (tx) =>
    tx.insert(schema.orgSetting).values({ orgId: ctx.orgId, key: EFACTURA_SETTING_KEY, value })
      .onConflictDoUpdate({ target: [schema.orgSetting.orgId, schema.orgSetting.key], set: { value, deletedAt: null } }),
  );
  done("/efactura/setup", { saved: "1" });
}

export async function disconnectAction() {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  await inOrg(ctx, (tx) => disconnect(tx));
  done("/efactura/setup", { disconnected: "1" });
}

/** Creates the month's rent and service charges for every active lease that has none yet. */
export async function prepareChargesAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const month = str(formData, "month");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Invalid month");
  const n = await inOrg(ctx, (tx) => ensureCharges(tx, ctx.orgId, month));
  revalidatePath("/", "layout");
  redirect(back(str(formData, "back") === "/month-end" ? "/month-end" : "/efactura", { month, charged: String(n) }));
}

/** Drafts for every lease with charges starting in the month, nothing sent. */
export async function prepareAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const month = str(formData, "month");
  const issueDate = str(formData, "issueDate") || today();
  if (!/^\d{4}-\d{2}$/.test(month) || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error("Invalid month or date");
  const r = await inOrg(ctx, (tx) => prepareDrafts(tx, ctx.orgId, ctx.userId, month, issueDate));
  done("/efactura/invoices", { prepared: String(r.created), skipped: String(r.skipped.length), ...(r.skipped[0] ? { why: `${[...new Set(r.skipped.map((x) => x.tenant))].slice(0, 3).join(", ")}: ${r.skipped[0].why[ctx.locale]}.` } : {}), status: "draft" });
}

const ids = (f: FormData) => f.getAll("id").map(String).filter(isId).slice(0, 200);

export async function issueAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const every = formData.get("every") === "drafts";
  const r = await inOrg(ctx, async (tx) => {
    const picked = ids(formData);
    const rows = await tx.select({ id: schema.einvoice.id, tenant: schema.tenant.name }).from(schema.einvoice).innerJoin(schema.tenant, eq(schema.tenant.id, schema.einvoice.tenantId))
      .where(and(isNull(schema.einvoice.deletedAt), eq(schema.einvoice.status, "draft"), every ? undefined : inArray(schema.einvoice.id, picked.length ? picked : ["00000000-0000-0000-0000-000000000000"]))).orderBy(schema.einvoice.issueDate, schema.tenant.name).limit(2000);
    let ok = 0;
    const failed: { id: string; tenant: string; why: string }[] = [];
    for (const row of rows) {
      const x = await issueInvoice(tx, ctx.orgId, row.id);
      if (x.ok) ok += 1;
      else failed.push({ id: row.id, tenant: row.tenant, why: x.issues.map((i) => (ctx.locale === "ro" ? i.ro : i.en)).join("; ") });
    }
    return { ok, failed };
  });
  revalidatePath("/", "layout");
  const list = every ? [] : ids(formData);
  const first = r.failed[0];
  const more = r.failed.length - 1;
  const problem = first && `${first.tenant}: ${first.why.replace(/[.;\s]+$/, "")}.${more > 0 ? (ctx.locale === "ro" ? ` Încă ${more} neemise, rămân ciorne.` : ` ${more} more not issued, still drafts.`) : ""}`;
  const to = list.length === 1 ? `/efactura/invoices/${list[0]}` : "/efactura/invoices";
  done(to, { issued: String(r.ok), ...(first ? { error: problem!, ...(list.length === 1 ? {} : { failed: first.id }) } : {}) });
}

export async function sendAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const list = ids(formData);
  const r = await inOrg(ctx, async (tx) => {
    let ok = 0;
    let error: string | null = null;
    for (const id of list) {
      const x = await sendInvoice(tx, ctx.orgId, id);
      if (x.ok) ok += 1;
      else error ??= x.error;
      if (!x.ok && "notConnected" in x && x.notConnected) break;
    }
    return { ok, error };
  });
  const to = list.length === 1 ? `/efactura/invoices/${list[0]}` : "/efactura/invoices";
  done(to, { sent: String(r.ok), ...(r.error ? { error: r.error } : {}) });
}

export async function refreshAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const r = await inOrg(ctx, async (tx) => ({ st: await refreshStatuses(tx, ctx.orgId), rec: await fetchReceived(tx, ctx.orgId) }));
  const to = str(formData, "back").startsWith("/efactura") ? str(formData, "back") : "/efactura";
  done(to.split("?")[0]!, { refreshed: `${r.st.accepted}.${r.st.rejected}.${r.rec.fetched}`, ...(r.rec.errors[0] ? { error: r.rec.errors[0] } : {}) });
}

/** ANAF's own validator on the invoice's XML. Needs no SPV connection. */
export async function validateAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const r = await inOrg(ctx, async (tx) => {
    const doc = await documentFor(tx, id);
    if (!doc) return { error: "Invoice not found" };
    const { buildUbl } = await import("@trackr/domain/efactura");
    const xml = doc.row.xmlBlobId ? (await readBlob(tx, doc.row.xmlBlobId))!.toString("utf8") : buildUbl(doc.inv);
    try {
      const v = await validateAtAnaf(xml, "FACT1", { tx, orgId: ctx.orgId });
      return v.ok ? { ok: "1" } : { error: v.messages.join(" | ") || "ANAF found errors" };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  done(`/efactura/invoices/${id}`, "ok" in r ? { valid: "1" } : { error: r.error! });
}

export async function stornoAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const newId = await inOrg(ctx, (tx) => createStorno(tx, ctx.orgId, ctx.userId, id, today()));
  done(`/efactura/invoices/${newId}`, { storno: "1" });
}

export async function cancelDraftAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const list = ids(formData);
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.einvoice).set({ status: "cancelled" }).where(and(inArray(schema.einvoice.id, list), eq(schema.einvoice.status, "draft")));
  });
  revalidatePath("/", "layout");
  done("/efactura/invoices", { cancelled: String(list.length) });
}

/** Moves a draft's dates. The due date cannot come before the issue date. */
export async function updateDraftAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const issueDate = str(formData, "issueDate");
  const dueDate = str(formData, "dueDate");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate))) throw new Error("Invalid date");
  const due = dueDate && dueDate >= issueDate ? dueDate : issueDate;
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.einvoice).set({ issueDate, dueDate: due }).where(and(eq(schema.einvoice.id, id), eq(schema.einvoice.status, "draft")));
  });
  revalidatePath("/", "layout");
  done(`/efactura/invoices/${id}`, { saved: "1" });
}

export async function bookAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const propertyId = str(formData, "propertyId");
  const costLine = str(formData, "costLine") as CostLine;
  if (!isId(id) || !isId(propertyId)) done("/efactura/received", { error: "Choose the property." });
  if (!COST_LINES.some(([k]) => k === costLine)) throw new Error("Invalid cost type");
  await inOrg(ctx, (tx) => bookReceived(tx, ctx.orgId, ctx.userId, id, {
    propertyId, costLine, recoverable: formData.get("recoverable") === "on", remember: formData.get("remember") === "on", autoBook: formData.get("autoBook") === "on",
  }));
  revalidatePath("/", "layout");
  done("/efactura/received", { booked: "1" });
}

export async function ignoreAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const to = str(formData, "to") === "new" ? "new" : "ignored";
  await inOrg(ctx, (tx) => tx.update(schema.einvoiceReceived).set({ status: to }).where(and(eq(schema.einvoiceReceived.id, id), inArray(schema.einvoiceReceived.status, ["new", "ignored"]))));
  done("/efactura/received", { [to === "new" ? "restored" : "ignored"]: "1" });
}

export async function deleteRuleAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  await inOrg(ctx, (tx) => tx.update(schema.supplierRule).set({ deletedAt: new Date() }).where(eq(schema.supplierRule.id, id)));
  done("/efactura/received", { tab: "rules" });
}

/** Checks a tenant at ANAF and stores what the register says. */
export async function checkTenantAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const r = await inOrg(ctx, async (tx) => {
    const [t] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, id));
    const cui = cuiDigits(t?.taxId);
    if (!t || !cui) return { error: "The tenant has no CUI." };
    try {
      const { found } = await lookupCompanies([cui], today(), { tx, orgId: ctx.orgId });
      const f = found[0];
      if (!f) return { error: `ANAF has no company with CUI ${cui}.` };
      await tx.update(schema.tenant).set({ anafProfile: f, anafCheckedOn: f.checkedOn, ...(t.address ? {} : { address: f.address }) }).where(eq(schema.tenant.id, id));
      return { ok: "1" };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  revalidatePath(`/tenants/${id}`);
  redirect(back(`/tenants/${id}`, "ok" in r ? { anaf: "1" } : { anafError: r.error! }));
}


/** The browser could not open ANAF's return address: its code, pasted by hand, goes through the same checks. */
export async function finishConnectAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  let code: string | null = null;
  let state: string | null = null;
  try {
    const q = new URL(String(formData.get("address") ?? "").trim()).searchParams;
    code = q.get("code");
    state = q.get("state");
  } catch { /* not an address */ }
  if (!code || !state) redirect(`/efactura/setup?error=${encodeURIComponent(ctx.locale === "ro" ? "Adresa nu conține codul de la ANAF. Copiaz-o întreagă, de la https până la capăt." : "This address does not contain ANAF's code. Copy all of it, from https to the end.")}#connect`);
  redirect(`/api/anaf/callback?${new URLSearchParams({ code, state })}`);
}

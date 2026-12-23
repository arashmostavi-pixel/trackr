import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { anafEnv, loadConnection, readEfacturaSettings } from "@trackr/domain/anaf";
import { invoicePaid } from "@trackr/domain/bank";
import { type CompanyFacts, COUNTIES, cuiDigits, isValidCui } from "@trackr/domain/efactura";
import { and, isNull, sql } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";

export type Entity = typeof schema.legalEntity.$inferSelect;

/** What a company still needs before its invoices can go to ANAF. */
export function entityGaps(e: Entity): { key: string; en: string; ro: string }[] {
  const out: { key: string; en: string; ro: string }[] = [];
  if (!isValidCui(e.taxId)) out.push({ key: "cui", en: "a valid CUI", ro: "un CUI valid" });
  if (!e.street) out.push({ key: "street", en: "the street address", ro: "adresa (strada)" });
  if (!e.city) out.push({ key: "city", en: "the city or Bucharest sector", ro: "localitatea sau sectorul" });
  if (!COUNTIES.some((c) => c.code === e.county)) out.push({ key: "county", en: "the county", ro: "județul" });
  if (e.county === "RO-B" && !/sector\s*[1-6]/i.test(e.city ?? "")) out.push({ key: "sector", en: "the Bucharest sector (Sector 1 to 6)", ro: "sectorul din București (1-6)" });
  if (!e.iban) out.push({ key: "iban", en: "the bank account (IBAN)", ro: "contul bancar (IBAN)" });
  if (!e.invoiceSeries) out.push({ key: "series", en: "an invoice series", ro: "o serie de facturare" });
  return out;
}

export const entityFacts = (e: Entity) => (e.anafProfile ?? null) as CompanyFacts | null;

/** Everything the e-Factura pages show at the top: setup, connection, counts. */
export async function efacturaState(ctx: Pick<Ctx, "orgId" | "userId">) {
  const env = anafEnv();
  return inOrg(ctx, async (tx) => {
    const settings = await readEfacturaSettings(tx);
    const c = await loadConnection(tx);
    const entities = await tx.select().from(schema.legalEntity).where(isNull(schema.legalEntity.deletedAt)).orderBy(schema.legalEntity.name);
    const counts = await tx.execute<{ status: string; n: number; [k: string]: unknown }>(sql`select status, count(*)::int as n from einvoice where deleted_at is null group by status`);
    const received = await tx.execute<{ status: string; n: number; [k: string]: unknown }>(sql`select status, count(*)::int as n from einvoice_received where deleted_at is null group by status`);
    const count = (rows: { status: string; n: number }[], st: string) => rows.find((r) => r.status === st)?.n ?? 0;
    return {
      env: { configured: env.configured, redirectUri: env.redirectUri },
      settings,
      connection: c ? { status: c.status, connectedAt: c.connectedAt, connectedBy: c.connectedBy, accessExpiresAt: c.accessExpiresAt, refreshExpiresAt: c.refreshExpiresAt, lastSyncAt: c.lastSyncAt, lastError: c.lastError, hasTokens: !!c.tokens } : null,
      entities: entities.map((e) => ({ ...e, gaps: entityGaps(e), cui: cuiDigits(e.taxId) })),
      issued: {
        draft: count(counts.rows, "draft"), issued: count(counts.rows, "issued"), sent: count(counts.rows, "sent"),
        accepted: count(counts.rows, "accepted"), rejected: count(counts.rows, "rejected"),
      },
      received: { new: count(received.rows, "new"), booked: count(received.rows, "booked"), ignored: count(received.rows, "ignored") },
    };
  });
}

export type EfacturaState = Awaited<ReturnType<typeof efacturaState>>;

export const STATUS_LABEL: Record<string, { en: string; ro: string; tone: string }> = {
  draft: { en: "Draft", ro: "Ciornă", tone: "" },
  issued: { en: "Issued, not sent", ro: "Emisă, netrimisă", tone: "warn" },
  sent: { en: "At ANAF", ro: "La ANAF", tone: "info" },
  accepted: { en: "Accepted", ro: "Acceptată", tone: "good" },
  rejected: { en: "Rejected", ro: "Respinsă", tone: "bad" },
  cancelled: { en: "Cancelled", ro: "Anulată", tone: "" },
};

export const COST_LINES = [
  ["utilities", "Utilities", "Utilități"],
  ["maintenance", "Maintenance", "Mentenanță"],
  ["cleaning_security", "Cleaning and security", "Curățenie și pază"],
  ["property_management", "Property management", "Administrare"],
  ["insurance", "Insurance", "Asigurare"],
  ["property_tax", "Property tax", "Impozit pe clădiri"],
  ["marketing_leasing", "Marketing and leasing", "Marketing și închiriere"],
  ["other_opex", "Other costs", "Alte costuri"],
] as const;

export type PayState = "paid" | "part" | "overdue" | "unpaid";
export const PAY_LABEL: Record<PayState, { en: string; ro: string; tone: string }> = {
  paid: { en: "Paid", ro: "Încasată", tone: "good" },
  part: { en: "Part paid", ro: "Încasată parțial", tone: "warn" },
  overdue: { en: "Overdue", ro: "Restantă", tone: "bad" },
  unpaid: { en: "Not paid yet", ro: "Neîncasată", tone: "" },
};
/** Where an issued invoice stands with the tenant's money. Drafts, stornos and reversed invoices have none. */
export function payState(i: { kind: string; number: string | null; status: string; dueDate: string | null; reversed?: boolean }, share: number | undefined): PayState | null {
  if (i.kind !== "invoice" || !i.number || i.status === "cancelled" || i.reversed) return null;
  if ((share ?? 0) >= 0.995) return "paid";
  if (i.dueDate && i.dueDate < today()) return "overdue";
  return (share ?? 0) > 0.005 ? "part" : "unpaid";
}

/** Issued invoices, newest first, with the tenant and company names. */
export async function listInvoices(ctx: Pick<Ctx, "orgId" | "userId">, filter: { status?: string | null; month?: string | null; unpaid?: boolean }) {
  return inOrg(ctx, async (tx) => {
    const r = await tx.execute<{
      id: string; number: string | null; kind: string; issue_date: string; due_date: string | null; deadline: string | null; status: string; currency: string;
      net: string; vat: string; total: string; tenant_id: string; tenant: string; entity: string; b2c: boolean; reversed: boolean; errors: unknown; environment: string | null; [k: string]: unknown;
    }>(sql`
      select i.id, i.number, i.kind, i.issue_date::text, i.due_date::text, i.deadline::text, i.status, i.currency, i.net, i.vat, i.total,
             i.tenant_id, t.name as tenant, e.name as entity, i.b2c, i.anaf_errors as errors, i.environment,
             exists (select 1 from einvoice st where st.corrects_id = i.id and st.deleted_at is null and st.status <> 'cancelled') as reversed
      from einvoice i join tenant t on t.id = i.tenant_id join legal_entity e on e.id = i.legal_entity_id
      where i.deleted_at is null
        ${filter.status ? sql`and i.status = ${filter.status}` : sql`and i.status <> 'cancelled'`}
        ${filter.month ? sql`and to_char(i.issue_date, 'YYYY-MM') = ${filter.month}` : sql``}
      order by case i.status when 'rejected' then 0 when 'issued' then 1 when 'draft' then 2 when 'sent' then 3 else 4 end, i.issue_date desc, i.number desc nulls first
      limit 2000`);
    const paid = await invoicePaid(tx, r.rows.map((x) => x.id));
    const rows = r.rows.map((x) => ({ ...x, pay: payState({ kind: x.kind, number: x.number, status: x.status, dueDate: x.due_date, reversed: x.reversed }, paid.get(x.id)) }));
    return filter.unpaid ? rows.filter((x) => x.pay && x.pay !== "paid").sort((a, b) => (a.due_date ?? "9").localeCompare(b.due_date ?? "9")) : rows;
  });
}

export async function listReceived(ctx: Pick<Ctx, "orgId" | "userId">, status: "new" | "booked" | "ignored") {
  return inOrg(ctx, async (tx) => {
    const rows = await tx.select().from(schema.einvoiceReceived).where(and(isNull(schema.einvoiceReceived.deletedAt), sql`${schema.einvoiceReceived.status} = ${status}`)).orderBy(sql`${schema.einvoiceReceived.receivedAt} desc nulls last`).limit(300);
    const props = await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property).where(isNull(schema.property.deletedAt)).orderBy(schema.property.name);
    const rules = await tx.select().from(schema.supplierRule).where(isNull(schema.supplierRule.deletedAt)).orderBy(schema.supplierRule.supplierName);
    return { rows, props, rules };
  });
}

/** ANAF call names in the log, in words. */
export const CALL_LABEL: Record<string, { en: string; ro: string }> = {
  register: { en: "Register check", ro: "Verificare registru" },
  validate: { en: "Validation", ro: "Validare" },
  pdf: { en: "PDF rendering", ro: "Generare PDF" },
  "oauth-token": { en: "SPV sign-in", ro: "Autentificare SPV" },
  "oauth-refresh": { en: "Access renewal", ro: "Reînnoire acces" },
  upload: { en: "Upload", ro: "Încărcare" },
  uploadb2c: { en: "Upload (B2C)", ro: "Încărcare (B2C)" },
  status: { en: "Status", ro: "Stare" },
  messages: { en: "Message list", ro: "Listă mesaje" },
  download: { en: "Download", ro: "Descărcare" },
};

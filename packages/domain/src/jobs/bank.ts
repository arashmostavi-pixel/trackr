import { schema, type Tx } from "@trackr/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  autoKind, type BankTx, type Bill, type BillProposal, type Convert, foldText, isAutomatic, normaliseIban, payerKey, type Proposal, proposeBills, proposeMatches, supplierKey, type UnpaidCharge,
} from "../banking";
import { today } from "../dates";
import type { CostLine } from "../efactura";
import { ensureCategory } from "./efactura";

/**
 * Bank reconciliation against the database: what still needs a look across every account, and
 * recording or undoing a match. Used by the Bank page, by statement uploads and by the live feed.
 */

export const BANK_SETTING_KEY = "bank";
export interface BankSettings {
  /** Book matches that rest on an invoice number, a known account or a tax ID and the exact amount, without asking. */
  autoConfirm: boolean;
}

export async function readBankSettings(tx: Tx): Promise<BankSettings> {
  const [row] = await tx.select().from(schema.orgSetting).where(eq(schema.orgSetting.key, BANK_SETTING_KEY));
  return { autoConfirm: (row?.value as Partial<BankSettings> | undefined)?.autoConfirm === true };
}

export interface InboxTx extends BankTx { accountId: string; accountName: string }
export type AsideReason = "own_transfer" | "bank_fee" | "rule";

const n = (v: unknown) => Number(v ?? 0);
const add = (m: Map<string, Set<string>>, k: string, v: string) => m.set(k, (m.get(k) ?? new Set()).add(v));

/** Issued invoices that still stand: numbered, not cancelled and not reversed by a storno. */
const LIVE_INVOICE = sql`i.deleted_at is null and i.kind = 'invoice' and i.number is not null and i.status <> 'cancelled'
  and not exists (select 1 from einvoice st where st.corrects_id = i.id and st.deleted_at is null and st.status <> 'cancelled')`;

/** Everything on every account that no one has dealt with, with a proposal for each line where there is one. */
export async function loadInbox(tx: Tx, orgId: string, opts: { txIds?: string[]; onlyTenantId?: string } = {}) {
  const only = opts.txIds?.length ? sql`and b.id = any(${`{${opts.txIds.join(",")}}`}::uuid[])` : sql``;
  const rows = (await tx.execute<Record<string, unknown>>(sql`
    select b.id, b.booked_on::text, b.amount::float8, b.currency, b.counterparty_name, b.counterparty_iban, b.reference, b.bank_account_id, coalesce(a.name, a.bank, a.iban) as account
    from bank_transaction b join bank_account a on a.id = b.bank_account_id and a.deleted_at is null
    where b.deleted_at is null and not b.ignored ${only}
      and not exists (select 1 from payment p where p.bank_transaction_id = b.id and p.deleted_at is null)
      and not exists (select 1 from reconciliation_match m where m.actual_type = 'bank_transaction' and m.actual_id = b.id and m.status = 'confirmed' and m.deleted_at is null)
    order by b.booked_on desc, abs(b.amount) desc limit 3000`)).rows;
  const all: InboxTx[] = rows.map((r) => ({
    id: String(r.id), bookedOn: String(r.booked_on), amount: n(r.amount), currency: String(r.currency), counterpartyName: r.counterparty_name as string | null,
    counterpartyIban: r.counterparty_iban as string | null, reference: r.reference as string | null, accountId: String(r.bank_account_id), accountName: String(r.account),
  }));

  const charges = (await tx.execute<Record<string, unknown>>(sql`
    select c.id, l.tenant_id, t.name as tenant, t.tax_id, c.period_from::text as period, c.due_date::text as due, c.currency,
           (c.net_amount + c.vat_amount - coalesce(pa.paid, 0))::float8 as open,
           app.convert(1, c.currency, 'RON', c.period_from)::float8 as to_ron, app.convert(1, c.currency, 'EUR', c.period_from)::float8 as to_eur,
           inv.id as invoice_id, inv.number, inv.currency as invoice_currency, inv.fx_rate::float8 as fx_rate
    from charge c
    join lease l on l.id = c.lease_id
    join tenant t on t.id = l.tenant_id
    left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
    left join (
      select distinct on (x.charge_id) x.charge_id, i.id, i.number, i.currency, i.fx_rate
      from einvoice i cross join lateral unnest(i.charge_ids) as x(charge_id) where ${LIVE_INVOICE} order by x.charge_id, i.issue_date desc
    ) inv on inv.charge_id = c.id
    where c.deleted_at is null and c.status = 'open' and (c.period_from <= ${today()}::date or inv.id is not null)
      and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005`)).rows;
  const openCharges: UnpaidCharge[] = charges.map((c) => ({
    chargeId: String(c.id), tenantId: String(c.tenant_id), tenantName: String(c.tenant), tenantTaxId: String(c.tax_id ?? "").replace(/\D/g, "") || null,
    periodFrom: String(c.period), dueDate: String(c.due), open: n(c.open), currency: String(c.currency),
    invoice: c.invoice_id ? { id: String(c.invoice_id), number: String(c.number), currency: String(c.invoice_currency), rate: c.fx_rate == null ? null : n(c.fx_rate) } : null,
  }));

  const billRows = (await tx.execute<Record<string, unknown>>(sql`
    with paid as (select expected_id, sum(amount) as paid from reconciliation_match where actual_type = 'bank_transaction' and expected_type in ('einvoice_received', 'expense') and status = 'confirmed' and deleted_at is null group by expected_id)
    select 'received' as kind, r.id, coalesce(r.supplier_name, r.supplier_cui, '') as supplier, r.supplier_cui as tax_id, r.number, r.issue_date::text as issued, r.currency,
           (r.total - coalesce(p.paid, 0))::float8 as open, r.parsed->>'iban' as iban,
           app.convert(1, r.currency, 'RON', r.issue_date)::float8 as to_ron, app.convert(1, r.currency, 'EUR', r.issue_date)::float8 as to_eur
    from einvoice_received r left join paid p on p.expected_id = r.id
    where r.deleted_at is null and r.status <> 'ignored' and r.paid_on is null and r.total > 0 and r.issue_date is not null and coalesce(r.parsed->>'kind', 'invoice') = 'invoice'
    union all
    select 'expense', e.id, s.name, s.tax_id, e.invoice_no, e.invoice_date::text, e.currency,
           (e.net_amount + e.vat_amount - coalesce(p.paid, 0))::float8, null,
           app.convert(1, e.currency, 'RON', e.invoice_date)::float8, app.convert(1, e.currency, 'EUR', e.invoice_date)::float8
    from expense e join supplier s on s.id = e.supplier_id left join paid p on p.expected_id = e.id
    where e.deleted_at is null and e.paid_on is null and e.source <> 'efactura' and e.net_amount + e.vat_amount > 0 and e.invoice_date > current_date - 540`)).rows;
  const bills: Bill[] = billRows.filter((b) => n(b.open) > 0.005).map((b) => ({
    kind: b.kind as Bill["kind"], id: String(b.id), supplierName: String(b.supplier), supplierTaxId: String(b.tax_id ?? "").replace(/\D/g, "") || null,
    number: b.number as string | null, issueDate: String(b.issued), open: n(b.open), currency: String(b.currency ?? "RON"), iban: b.iban as string | null,
  }));

  const rates = new Map<string, number>();
  for (const [r, on] of [...charges.map((c) => [c, c.period] as const), ...billRows.map((b) => [b, b.issued] as const)]) {
    if (r.to_ron != null) rates.set(`${r.currency}|RON|${on}`, n(r.to_ron));
    if (r.to_eur != null) rates.set(`${r.currency}|EUR|${on}`, n(r.to_eur));
  }
  const convert: Convert = (amount, from, to, date) => (from === to ? amount : amount * (rates.get(`${from}|${to}|${date}`) ?? Number.NaN));

  const tenantIbans = new Map<string, Set<string>>();
  for (const k of (await tx.execute<{ tenant_id: string; iban: string }>(sql`select distinct tenant_id, payer_iban as iban from payment where payer_iban is not null and deleted_at is null`)).rows) add(tenantIbans, k.tenant_id, normaliseIban(k.iban));
  const supplierIbans = new Map<string, Set<string>>();
  for (const k of (await tx.execute<{ iban: string; name: string | null; tax_id: string | null }>(sql`
    select distinct b.counterparty_iban as iban, coalesce(r.supplier_name, s.name) as name, coalesce(r.supplier_cui, s.tax_id) as tax_id
    from reconciliation_match m join bank_transaction b on b.id = m.actual_id
    left join einvoice_received r on m.expected_type = 'einvoice_received' and r.id = m.expected_id
    left join expense e on m.expected_type = 'expense' and e.id = m.expected_id left join supplier s on s.id = e.supplier_id
    where m.actual_type = 'bank_transaction' and m.status = 'confirmed' and m.deleted_at is null and m.expected_type in ('einvoice_received', 'expense') and b.counterparty_iban is not null`)).rows)
    if (k.name) add(supplierIbans, supplierKey({ supplierName: k.name, supplierTaxId: k.tax_id?.replace(/\D/g, "") || null }), normaliseIban(k.iban));

  const rejected = new Set((await tx.execute<{ k: string }>(sql`
    select actual_id::text || '|' || expected_id::text as k from reconciliation_match where actual_type = 'bank_transaction' and status = 'rejected' and deleted_at is null`)).rows.map((r) => r.k));
  const own = new Set((await tx.execute<{ iban: string }>(sql`
    select iban from bank_account where deleted_at is null union select iban from legal_entity where iban is not null and deleted_at is null`)).rows.map((r) => normaliseIban(r.iban)));
  const rules = await tx.select().from(schema.bankRule).where(isNull(schema.bankRule.deletedAt));
  const ruled = new Set(rules.map((r) => `${r.direction}|${r.matchKey}`));

  // Lines nobody needs to look at step aside first; a person asking for one line by id overrides that.
  const aside: { tx: InboxTx; reason: AsideReason }[] = [];
  const waiting: InboxTx[] = [];
  for (const t of all) {
    const key = payerKey(t);
    const reason = opts.txIds ? null : key && ruled.has(`${t.amount > 0 ? "in" : "out"}|${key}`) ? "rule" : autoKind(t, own);
    if (reason) aside.push({ tx: t, reason });
    else waiting.push(t);
  }
  const proposals: Proposal[] = proposeMatches({ transactions: waiting, openCharges, knownIbans: tenantIbans, convert, rejected, onlyTenantId: opts.onlyTenantId });
  const billProposals: BillProposal[] = opts.onlyTenantId ? [] : proposeBills({ transactions: waiting, bills, knownIbans: supplierIbans, convert, rejected });
  const tenants = [...new Map(openCharges.map((c) => [c.tenantId, c.tenantName])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { orgId, waiting, aside, proposals, billProposals, tenants, bills, rules, chargeInfo: new Map(openCharges.map((c) => [c.chargeId, c])) };
}
export type Inbox = Awaited<ReturnType<typeof loadInbox>>;

// ---------------------------------------------------------------- recording

interface Who { orgId: string; userId: string | null; automatic: boolean }

const matchRow = (w: Who, txId: string, type: "charge" | "expense" | "einvoice_received", id: string, amount: number, rule: string, confidence: number) => ({
  orgId: w.orgId, actualType: "bank_transaction" as const, actualId: txId, expectedType: type, expectedId: id, amount: amount.toFixed(2), rule, confidence: confidence.toFixed(4),
  status: "confirmed" as const, automatic: w.automatic, decidedBy: w.userId,
});
const M = schema.reconciliationMatch;
async function writeMatch(tx: Tx, v: ReturnType<typeof matchRow>) {
  await tx.insert(M).values(v).onConflictDoUpdate({
    target: [M.orgId, M.actualType, M.actualId, M.expectedType, M.expectedId],
    set: { status: v.status, decidedBy: v.decidedBy, amount: v.amount, rule: v.rule, confidence: v.confidence, automatic: v.automatic, deletedAt: null },
  });
}

/** Locks the bank line and says whether it is still free, so two people cannot book it twice. */
async function claim(tx: Tx, txId: string): Promise<boolean> {
  const r = await tx.execute<{ free: boolean }>(sql`
    select not exists (select 1 from payment p where p.bank_transaction_id = b.id and p.deleted_at is null)
       and not exists (select 1 from reconciliation_match m where m.actual_type = 'bank_transaction' and m.actual_id = b.id and m.status = 'confirmed' and m.deleted_at is null) as free
    from (select id from bank_transaction where id = ${txId}::uuid and deleted_at is null for update) b`);
  return r.rows[0]?.free === true;
}

/** Records a receipt: a payment from the tenant, split over the charges it covers, linked to the bank line. */
export async function recordReceipt(tx: Tx, w: Who, p: Proposal, inbox: Inbox): Promise<boolean> {
  const t = inbox.waiting.find((x) => x.id === p.txId);
  if (!t || !(await claim(tx, p.txId))) return false;
  const currency = inbox.chargeInfo.get(p.allocations[0]!.chargeId)?.currency ?? t.currency;
  const total = p.allocations.reduce((a, x) => a + x.amount, 0);
  const [lease] = await tx.select({ le: schema.lease.legalEntityId }).from(schema.lease).where(eq(schema.lease.tenantId, p.tenantId)).limit(1);
  const [pay] = await tx.insert(schema.payment).values({
    orgId: w.orgId, tenantId: p.tenantId, legalEntityId: lease?.le ?? null, receivedOn: t.bookedOn, amount: total.toFixed(2), currency,
    payerName: t.counterpartyName, payerIban: normaliseIban(t.counterpartyIban) || null,
    reference: [t.reference, currency !== t.currency ? `${t.amount.toFixed(2)} ${t.currency} received` : null].filter(Boolean).join(" · ").slice(0, 500) || null,
    bankTransactionId: p.txId, source: "bank_feed", reconStatus: "reconciled",
  }).returning({ id: schema.payment.id });
  await tx.insert(schema.paymentAllocation).values(p.allocations.map((a) => ({ orgId: w.orgId, paymentId: pay!.id, chargeId: a.chargeId, amount: a.amount.toFixed(2) })));
  for (const a of p.allocations) await writeMatch(tx, matchRow(w, p.txId, "charge", a.chargeId, a.amount, `${p.how}:${p.fit}`, p.confidence));
  return true;
}

/** Marks a bill and the cost it was booked as paid, or unpaid again, from the bank lines matched to it. */
async function refreshBill(tx: Tx, kind: "expense" | "einvoice_received", id: string) {
  const [m] = (await tx.execute<{ paid: number; last: string | null }>(sql`
    select coalesce(sum(m.amount), 0)::float8 as paid, max(b.booked_on)::text as last from reconciliation_match m join bank_transaction b on b.id = m.actual_id
    where m.actual_type = 'bank_transaction' and m.expected_type = ${kind} and m.expected_id = ${id}::uuid and m.status = 'confirmed' and m.deleted_at is null`)).rows;
  if (kind === "expense") {
    const [e] = await tx.select().from(schema.expense).where(eq(schema.expense.id, id));
    if (e) await tx.update(schema.expense).set({ paidOn: m!.paid >= n(e.netAmount) + n(e.vatAmount) - 1 && m!.paid > 0 ? m!.last : null }).where(eq(schema.expense.id, id));
    return;
  }
  const [r] = await tx.select().from(schema.einvoiceReceived).where(eq(schema.einvoiceReceived.id, id));
  if (!r) return;
  const paidOn = m!.paid > 0 && m!.paid >= n(r.total) - 1 ? m!.last : null;
  await tx.update(schema.einvoiceReceived).set({ paidOn }).where(eq(schema.einvoiceReceived.id, id));
  if (r.expenseIds.length) await tx.update(schema.expense).set({ paidOn }).where(inArray(schema.expense.id, r.expenseIds));
}

/** Records a payment to a supplier against the invoices it settles. */
export async function recordBills(tx: Tx, w: Who, p: BillProposal): Promise<boolean> {
  if (!(await claim(tx, p.txId))) return false;
  for (const b of p.bills) {
    const type = b.kind === "received" ? "einvoice_received" : "expense";
    await writeMatch(tx, matchRow(w, p.txId, type, b.id, b.amount, `${p.how}:${p.fit}`, p.confidence));
    await refreshBill(tx, type, b.id);
  }
  return true;
}

/** Confirms the proposals for these lines. Proposals are worked out again here, so only what the rules say is recorded. */
export async function confirmLines(tx: Tx, w: Who, txIds: string[] | "automatic"): Promise<string[]> {
  const inbox = await loadInbox(tx, w.orgId);
  const wanted = txIds === "automatic" ? null : new Set(txIds);
  const done: string[] = [];
  for (const p of inbox.proposals) if ((wanted ? wanted.has(p.txId) : isAutomatic(p)) && (await recordReceipt(tx, w, p, inbox))) done.push(p.txId);
  for (const p of inbox.billProposals) if ((wanted ? wanted.has(p.txId) : isAutomatic(p)) && (await recordBills(tx, w, p))) done.push(p.txId);
  return done;
}

/** After a statement or a sync: books what is certain, if the organization allows it. */
export async function autoConfirm(tx: Tx, orgId: string): Promise<number> {
  if (!(await readBankSettings(tx)).autoConfirm) return 0;
  return (await confirmLines(tx, { orgId, userId: null, automatic: true }, "automatic")).length;
}

/** A person says who paid; the amount goes to the invoice it names, else to that tenant's oldest unpaid rent. */
export async function assignTenant(tx: Tx, w: Who, txId: string, tenantId: string): Promise<boolean> {
  const inbox = await loadInbox(tx, w.orgId, { txIds: [txId], onlyTenantId: tenantId });
  const p = inbox.proposals[0];
  return p ? recordReceipt(tx, w, { ...p, confidence: 1 }, inbox) : false;
}

/** A person says which supplier invoice a payment settles, whatever the amounts say. */
export async function assignBill(tx: Tx, w: Who, txId: string, billId: string): Promise<boolean> {
  const inbox = await loadInbox(tx, w.orgId, { txIds: [txId] });
  const t = inbox.waiting[0];
  const b = inbox.bills.find((x) => x.id === billId);
  if (!t || t.amount >= 0 || !b) return false;
  // Same currency: what was paid, up to what is owed. Different currencies: taken as settling the invoice.
  const amount = b.currency === t.currency ? Math.min(b.open, -t.amount) : b.open;
  return recordBills(tx, w, { txId, supplierName: b.supplierName, how: "name", fit: "exact", confidence: 1, bills: [{ kind: b.kind, id: b.id, number: b.number, amount, currency: b.currency }] });
}

/** Turns a payment with no invoice in Nerva into a paid cost of a property. */
export async function bookAsCost(tx: Tx, w: Who, txId: string, o: { propertyId: string; costLine: CostLine }): Promise<boolean> {
  const [t] = await tx.select().from(schema.bankTransaction).where(and(eq(schema.bankTransaction.id, txId), isNull(schema.bankTransaction.deletedAt)));
  const [prop] = await tx.select({ id: schema.property.id }).from(schema.property).where(and(eq(schema.property.id, o.propertyId), isNull(schema.property.deletedAt)));
  if (!t || !prop || n(t.amount) >= 0 || !(await claim(tx, txId))) return false;
  const cat = await ensureCategory(tx, w.orgId, o.costLine);
  let supplierId: string | null = null;
  if (t.counterpartyName) {
    const all = await tx.select({ id: schema.supplier.id, name: schema.supplier.name }).from(schema.supplier).where(isNull(schema.supplier.deletedAt));
    const key = foldText(t.counterpartyName);
    supplierId = all.find((s) => foldText(s.name) === key)?.id ?? (await tx.insert(schema.supplier).values({ orgId: w.orgId, name: t.counterpartyName }).returning({ id: schema.supplier.id }))[0]!.id;
  }
  const month = t.bookedOn.slice(0, 7);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const values = {
    propertyId: o.propertyId, supplierId, categoryId: cat.id, recoverable: cat.defaultRecoverable, invoiceDate: t.bookedOn, serviceFrom: `${month}-01`, serviceTo: last,
    netAmount: Math.abs(n(t.amount)).toFixed(2), vatAmount: "0", currency: t.currency, paidOn: t.bookedOn, reconStatus: "reconciled" as const,
  };
  const [e] = await tx.insert(schema.expense).values({ orgId: w.orgId, createdBy: w.userId, source: "bank_feed", externalId: `bank:${txId}`, ...values })
    .onConflictDoUpdate({ target: [schema.expense.orgId, schema.expense.source, schema.expense.externalId], set: { ...values, deletedAt: null } }).returning({ id: schema.expense.id });
  await writeMatch(tx, matchRow(w, txId, "expense", e!.id, Math.abs(n(t.amount)), "manual:cost", 1));
  return true;
}

/** Undoes whatever was recorded from these lines: rent payments, paid bills, costs, setting aside, and an "always" rule. */
export async function undoLines(tx: Tx, txIds: string[]): Promise<void> {
  const now = new Date();
  for (const id of txIds) {
    const pays = await tx.select({ id: schema.payment.id }).from(schema.payment).where(and(eq(schema.payment.bankTransactionId, id), isNull(schema.payment.deletedAt)));
    for (const p of pays) {
      await tx.update(schema.paymentAllocation).set({ deletedAt: now }).where(eq(schema.paymentAllocation.paymentId, p.id));
      await tx.update(schema.payment).set({ deletedAt: now }).where(eq(schema.payment.id, p.id));
    }
    const gone = await tx.update(M).set({ deletedAt: now }).where(and(eq(M.actualType, "bank_transaction"), eq(M.actualId, id), eq(M.status, "confirmed"), isNull(M.deletedAt))).returning({ type: M.expectedType, id: M.expectedId });
    await tx.update(schema.expense).set({ deletedAt: now }).where(and(eq(schema.expense.source, "bank_feed"), eq(schema.expense.externalId, `bank:${id}`)));
    for (const g of gone) if (g.type === "expense" || g.type === "einvoice_received") await refreshBill(tx, g.type, g.id);
    const [t] = await tx.update(schema.bankTransaction).set({ ignored: false }).where(eq(schema.bankTransaction.id, id)).returning();
    const key = t && payerKey(t);
    if (key) await tx.update(schema.bankRule).set({ deletedAt: now }).where(and(eq(schema.bankRule.matchKey, key), eq(schema.bankRule.direction, n(t.amount) > 0 ? "in" : "out"), isNull(schema.bankRule.deletedAt)));
  }
}

/** "Not this": the pairing is never proposed again. */
export async function rejectLine(tx: Tx, w: Who, txId: string): Promise<void> {
  const inbox = await loadInbox(tx, w.orgId);
  const p = inbox.proposals.find((x) => x.txId === txId);
  const b = inbox.billProposals.find((x) => x.txId === txId);
  const targets = [...(p?.allocations.map((a) => ({ type: "charge" as const, id: a.chargeId })) ?? []), ...(b?.bills.map((x) => ({ type: x.kind === "received" ? ("einvoice_received" as const) : ("expense" as const), id: x.id })) ?? [])];
  for (const t of targets) await writeMatch(tx, { ...matchRow({ ...w, automatic: false }, txId, t.type, t.id, 0, "rejected", 0), status: "rejected" as "confirmed" });
}

/** Sets a line aside, once or for every later line from the same payer or payee. */
export async function setAside(tx: Tx, orgId: string, txId: string, always: boolean): Promise<void> {
  const [t] = await tx.select().from(schema.bankTransaction).where(eq(schema.bankTransaction.id, txId));
  if (!t) return;
  const key = payerKey(t);
  if (!always || !key) {
    await tx.update(schema.bankTransaction).set({ ignored: true }).where(eq(schema.bankTransaction.id, txId));
    return;
  }
  const label = t.counterpartyName ?? t.counterpartyIban ?? key;
  await tx.insert(schema.bankRule).values({ orgId, direction: n(t.amount) > 0 ? "in" : "out", matchKey: key, label })
    .onConflictDoUpdate({ target: [schema.bankRule.orgId, schema.bankRule.direction, schema.bankRule.matchKey], set: { deletedAt: null, label } });
}

/** How much of each issued invoice is paid, from the rent payments booked on its charges: 0 to 1. */
export async function invoicePaid(tx: Tx, invoiceIds: string[]): Promise<Map<string, number>> {
  if (!invoiceIds.length) return new Map();
  const r = await tx.execute<{ id: string; share: number }>(sql`
    select i.id, (coalesce(sum(least(coalesce(pa.paid, 0), c.net_amount + c.vat_amount)), 0) / nullif(sum(c.net_amount + c.vat_amount), 0))::float8 as share
    from einvoice i cross join lateral unnest(i.charge_ids) as x(charge_id) join charge c on c.id = x.charge_id
    left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
    where i.id = any(${`{${invoiceIds.join(",")}}`}::uuid[]) and i.kind = 'invoice' group by i.id`);
  return new Map(r.rows.map((x) => [x.id, x.share ?? 0]));
}

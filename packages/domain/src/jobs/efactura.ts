import { schema, type Db, type Tx, withOrg } from "@trackr/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { addDays, today as todayIso } from "../dates";
import {
  bucharestSector, buildUbl, type ChargeIn, COUNTIES, fold, type ChargeKind, chargesToLines, checkInvoice, type CompanyFacts, type CostLine, countyCode,
  cuiDigits, efacturaDeadline, type EInvoice, inMonth, invoiceNumber, type Issue, type Line, type Party, parseUbl, suggestBooking, totalsOf, unzip,
} from "../efactura";
import { accessToken, anafEnv, type CallLog, downloadMessage, invoiceStatus, listMessages, loadConnection, readEfacturaSettings, updateConnection, uploadInvoice } from "./anaf";

/**
 * The e-Factura workflow on Nerva's data: draft invoices from charges, number and issue them,
 * send them to ANAF, follow their status, and fetch and book the invoices suppliers send.
 */

type Row = Record<string, unknown>;
const n = (v: unknown) => (v == null ? 0 : Number(v));
const s = (v: unknown) => (v == null ? null : String(v));

async function blob(tx: Tx, orgId: string, data: Buffer | string): Promise<string> {
  const [b] = await tx.insert(schema.fileBlob).values({ orgId, data: Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8") }).returning({ id: schema.fileBlob.id });
  return b!.id;
}
export async function readBlob(tx: Tx, id: string): Promise<Buffer | null> {
  const [b] = await tx.select().from(schema.fileBlob).where(eq(schema.fileBlob.id, id));
  return b ? Buffer.from(b.data) : null;
}

/** RON per EUR on the latest BNR date on or before `date`. */
export async function bnrRate(tx: Tx, currency: string, date: string): Promise<{ value: number; date: string } | null> {
  if (currency === "RON") return { value: 1, date };
  const r = await tx.execute<{ rate_date: string; ron_per_unit: string } & Row>(sql`
    select rate_date::text, ron_per_unit from fx_rate where currency = ${currency} and rate_date <= ${date} order by rate_date desc limit 1`);
  const row = r.rows[0];
  return row ? { value: Number(row.ron_per_unit), date: row.rate_date } : null;
}

// ---------------------------------------------------------------- drafts from charges

export interface InvoiceableCharge extends ChargeIn {
  leaseId: string;
  tenantId: string;
  tenantName: string;
  legalEntityId: string | null;
  invoiceCurrency: string;
  propertyId: string;
}

/** Open charges whose period starts in `month` and that are on no live invoice yet. */
export async function invoiceableCharges(tx: Tx, month: string): Promise<InvoiceableCharge[]> {
  const r = await tx.execute<Row>(sql`
    with lu as (
      select distinct on (lv.lease_id) lv.lease_id, u.id as unit_id
      from lease_version lv join lease_unit x on x.lease_version_id = lv.id and x.deleted_at is null
      join unit u on u.id = x.unit_id
      where lv.deleted_at is null order by lv.lease_id, x.from_date desc
    )
    select c.id, c.type, c.period_from::text, c.period_to::text, c.due_date::text, c.net_amount, c.vat_amount, c.currency,
           l.id as lease_id, l.tenant_id, t.name as tenant_name, coalesce(l.legal_entity_id, p.legal_entity_id, (select min(e.id::text)::uuid from legal_entity e where e.deleted_at is null having count(*) = 1)) as legal_entity_id,
           l.invoice_currency, u.code as unit_code, p.id as property_id, p.name as property_name
    from charge c
    join lease l on l.id = c.lease_id and l.deleted_at is null
    join tenant t on t.id = l.tenant_id
    left join lu on lu.lease_id = l.id
    join unit u on u.id = coalesce(c.unit_id, lu.unit_id)
    join property p on p.id = u.property_id
    where c.deleted_at is null and c.status = 'open' and to_char(c.period_from, 'YYYY-MM') = ${month}
      and not exists (
        select 1 from einvoice i where c.id = any(i.charge_ids) and i.deleted_at is null and i.status <> 'cancelled'
          and not exists (select 1 from einvoice st where st.corrects_id = i.id and st.deleted_at is null and st.status <> 'cancelled')
      )
    order by t.name, c.period_from, c.type`);
  return r.rows.map((x) => ({
    id: String(x.id), type: x.type as ChargeKind, periodFrom: String(x.period_from), periodTo: String(x.period_to), dueDate: String(x.due_date),
    net: n(x.net_amount), vat: n(x.vat_amount), currency: String(x.currency), unitCode: s(x.unit_code), propertyName: String(x.property_name),
    leaseId: String(x.lease_id), tenantId: String(x.tenant_id), tenantName: String(x.tenant_name), legalEntityId: s(x.legal_entity_id),
    invoiceCurrency: String(x.invoice_currency || "RON"), propertyId: String(x.property_id),
  }));
}

/**
 * An issued invoice says when its charges must be paid, so a tenant is late only against the date
 * on the paper they received. A draft changes nothing. `due` null puts back the date from the
 * lease (a storno). For a past day, loader.ts works out which date applied then.
 */
export async function chargesFollowInvoice(tx: Tx, chargeIds: string[], due: string | null): Promise<void> {
  if (!chargeIds.length) return;
  const ids = sql`any(${`{${chargeIds.join(",")}}`}::uuid[])`;
  if (due) await tx.execute(sql`update charge set lease_due_date = coalesce(lease_due_date, due_date), due_date = ${due}::date where id = ${ids}`);
  else await tx.execute(sql`update charge set due_date = lease_due_date, lease_due_date = null where id = ${ids} and lease_due_date is not null`);
}

export interface PrepareResult { created: number; charges: number; skipped: { lease: string; tenant: string; why: { en: string; ro: string } }[] }

/** One draft per lease for the month. Amounts in the lease's invoice currency at the BNR rate of the issue date. */
export async function prepareDrafts(tx: Tx, orgId: string, userId: string | null, month: string, issueDate: string): Promise<PrepareResult> {
  const all = (await invoiceableCharges(tx, month)).filter((c) => inMonth(c, month));
  const byLease = new Map<string, InvoiceableCharge[]>();
  for (const c of all) byLease.set(c.leaseId, [...(byLease.get(c.leaseId) ?? []), c]);
  const entities = await tx.select().from(schema.legalEntity).where(isNull(schema.legalEntity.deletedAt));
  const out: PrepareResult = { created: 0, charges: 0, skipped: [] };
  for (const [leaseId, list] of byLease) {
    const first = list[0]!;
    const entity = entities.find((e) => e.id === first.legalEntityId);
    if (!entity) {
      out.skipped.push({ lease: leaseId, tenant: first.tenantName, why: { en: "its building has no owning company; choose one under Edit property", ro: "clădirea nu are companie proprietară; alege una la Editează proprietatea" } });
      continue;
    }
    const cur = first.invoiceCurrency;
    const needsRate = list.some((c) => c.currency !== cur);
    const rate = needsRate ? await bnrRate(tx, list.find((c) => c.currency !== cur)!.currency, issueDate) : null;
    if (needsRate && !rate) {
      out.skipped.push({ lease: leaseId, tenant: first.tenantName, why: { en: "no BNR rate is stored for the invoice date", ro: "nu există curs BNR pentru data facturii" } });
      continue;
    }
    const built = chargesToLines(list, cur, rate);
    const t = totalsOf(built);
    const latestDue = list.map((c) => c.dueDate).sort().pop()!;
    const dueDate = latestDue > issueDate ? latestDue : addDays(issueDate, entity.invoiceDueDays);
    const [tenant] = await tx.select({ kind: schema.tenant.kind }).from(schema.tenant).where(eq(schema.tenant.id, first.tenantId));
    await tx.insert(schema.einvoice).values({
      orgId, createdBy: userId, legalEntityId: entity.id, tenantId: first.tenantId, leaseId, issueDate, dueDate, currency: cur,
      fxRate: rate && rate.value !== 1 ? String(rate.value) : null, fxDate: rate && rate.value !== 1 ? rate.date : null,
      net: t.lines.toFixed(2), vat: t.vat.toFixed(2), total: t.total.toFixed(2), lines: built.lines, notes: built.rateNote ? [built.rateNote] : [],
      exemptionReason: built.exemptionReason, chargeIds: list.map((c) => c.id), b2c: tenant?.kind === "natural_person", status: "draft",
    });
    out.created += 1;
    out.charges += list.length;
  }
  return out;
}

// ---------------------------------------------------------------- the document

type EntityRow = typeof schema.legalEntity.$inferSelect;
type TenantRow = typeof schema.tenant.$inferSelect;

export function sellerParty(e: EntityRow): Party {
  return {
    name: e.name, cui: cuiDigits(e.taxId), vatRegistered: e.vatRegistered,
    address: { street: e.street ?? "", city: e.city ?? "", county: e.county ?? "", postal: e.postalCode },
    legalInfo: e.regCom, email: e.email, phone: e.phone,
  };
}

/**
 * The buyer as RO e-Factura needs it. A company: the register's structured address when it was
 * checked, else its address on file. A private tenant: no tax code (13 zeros), and the address
 * on file, else the rented property, where they live.
 */
export function buyerParty(t: TenantRow, property: { address: string | null; city: string | null; name: string } | null, unitCode: string | null): Party {
  const facts = (t.anafProfile ?? null) as CompanyFacts | null;
  const person = t.kind === "natural_person";
  if (!person && facts?.street && facts.county) {
    return { name: t.name, cui: cuiDigits(t.taxId) ?? facts.cui, vatRegistered: facts.vatPayer, address: { street: facts.street, city: facts.city ?? "", county: facts.county, postal: facts.postal } };
  }
  const text = t.address ?? (person && property ? [property.address, unitCode ? `ap. ${unitCode}` : null, property.city].filter(Boolean).join(", ") : "");
  const county = countyCode(text) ?? (person && property ? countyCode(property.city) : null) ?? "";
  const parts = text.split(",").map((x) => x.trim()).filter(Boolean);
  // The street is the address without its town, sector, county and postal code parts.
  const placeLike = (x: string) => /^(sector(ul)?\s*[1-6]|s\s?[1-6]|mun(\.|icipiul)?\s|jud(\.|etul)?\s|bucure[sș]ti|bucharest|romania|românia|\d{6})$/i.test(x) || /^(mun(\.|icipiul)?\s|jud(\.|etul)?\s)/i.test(x) || countyCode(x) != null && !/\d/.test(x);
  const streetParts = parts.filter((x) => !placeLike(x));
  const isCountyName = (x: string) => COUNTIES.some((c) => c.names.some((nm) => fold(nm) === fold(x.replace(/^jud(\.|etul)?\s*/i, ""))));
  const town = county === "RO-B" ? null : parts.find((x) => placeLike(x) && !/^jud/i.test(x) && !/^\d{6}$/.test(x) && !isCountyName(x)) ?? (person ? property?.city : null) ?? null;
  const city = county === "RO-B" ? (bucharestSector(text) ?? bucharestSector(property?.address) ?? "") : (town ?? parts[parts.length - 1] ?? "");
  const postal = parts.find((x) => /^\d{6}$/.test(x)) ?? null;
  return {
    name: t.name,
    cui: person ? null : cuiDigits(t.taxId),
    vatRegistered: person ? false : (t.taxId ?? "").toUpperCase().startsWith("RO"),
    address: { street: (person && property && streetParts.every((x) => /^ap\.?\s/i.test(x)) ? [property.name, ...streetParts] : streetParts).join(", ") || text, city, county, postal },
  };
}

export async function documentFor(tx: Tx, id: string): Promise<{ row: typeof schema.einvoice.$inferSelect; inv: EInvoice; issues: Issue[]; entity: EntityRow; tenant: TenantRow } | null> {
  const [row] = await tx.select().from(schema.einvoice).where(eq(schema.einvoice.id, id));
  if (!row) return null;
  const [entity] = await tx.select().from(schema.legalEntity).where(eq(schema.legalEntity.id, row.legalEntityId));
  const [tenant] = await tx.select().from(schema.tenant).where(eq(schema.tenant.id, row.tenantId));
  let chargeIds = row.chargeIds;
  if (!chargeIds.length && row.correctsId) {
    const [orig] = await tx.select({ chargeIds: schema.einvoice.chargeIds }).from(schema.einvoice).where(eq(schema.einvoice.id, row.correctsId));
    chargeIds = orig?.chargeIds ?? [];
  }
  const p = await tx.execute<Row>(sql`
    select p.name, p.address, p.city, u.code
    from charge c
    left join lateral (
      select x.unit_id from lease_version lv join lease_unit x on x.lease_version_id = lv.id and x.deleted_at is null
      where lv.lease_id = c.lease_id and lv.deleted_at is null order by x.from_date desc limit 1
    ) lu on true
    join unit u on u.id = coalesce(c.unit_id, lu.unit_id)
    join property p on p.id = u.property_id
    where c.id = any(${`{${chargeIds.join(",")}}`}::uuid[]) limit 1`);
  const prop = p.rows[0] ? { name: String(p.rows[0].name), address: s(p.rows[0].address), city: s(p.rows[0].city) } : null;
  let preceding: EInvoice["preceding"] = null;
  if (row.correctsId) {
    const [orig] = await tx.select({ number: schema.einvoice.number, issueDate: schema.einvoice.issueDate }).from(schema.einvoice).where(eq(schema.einvoice.id, row.correctsId));
    if (orig?.number) preceding = { number: orig.number, date: orig.issueDate };
  }
  const inv: EInvoice = {
    typeCode: 380,
    number: row.number ?? "DRAFT1",
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    currency: row.currency,
    ronRate: row.currency !== "RON" && row.fxRate ? Number(row.fxRate) : null,
    seller: sellerParty(entity!),
    buyer: buyerParty(tenant!, prop, p.rows[0] ? s(p.rows[0].code) : null),
    lines: row.lines as Line[],
    notes: row.notes as string[],
    payment: entity?.iban ? { iban: entity.iban, bank: entity.bankName, reference: row.number } : null,
    preceding,
    exemptionReason: row.exemptionReason,
  };
  const issues = checkInvoice(inv);
  if (!entity?.invoiceSeries && !row.number) issues.unshift({ rule: "series", en: "Set an invoice series for the company first", ro: "Setați întâi seria de facturare a companiei" });
  return { row, inv, issues, entity: entity!, tenant: tenant! };
}

/** Numbers the invoice (series + next number, never reused), fixes the deadline and stores the XML. */
export async function issueInvoice(tx: Tx, orgId: string, id: string, issueDate?: string, issuedOn = todayIso()): Promise<{ ok: true; number: string } | { ok: false; issues: Issue[] }> {
  const doc = await documentFor(tx, id);
  if (!doc) return { ok: false, issues: [{ rule: "missing", en: "Invoice not found", ro: "Factura nu există" }] };
  if (doc.row.status !== "draft") return { ok: false, issues: [{ rule: "state", en: "Only a draft can be issued", ro: "Doar o ciornă poate fi emisă" }] };
  if (doc.issues.length) return { ok: false, issues: doc.issues };
  const date = issueDate ?? doc.row.issueDate;
  // Numbers and dates run in the same order: a later number cannot carry an earlier date.
  const [last] = (await tx.execute<{ on: string | null } & Row>(sql`select max(issue_date)::text as on from einvoice where legal_entity_id = ${doc.entity.id} and number is not null and deleted_at is null`)).rows;
  if (last?.on && date < last.on) return { ok: false, issues: [{ rule: "order", en: `The last invoice of ${doc.entity.name} is dated ${last.on}. Give this draft that date or a later one.`, ro: `Ultima factură a ${doc.entity.name} are data ${last.on}. Dă ciornei această dată sau una ulterioară.` }] };
  const [seq] = await tx.execute<{ invoice_next: number; invoice_series: string } & Row>(sql`
    update legal_entity set invoice_next = invoice_next + 1 where id = ${doc.entity.id} returning invoice_next - 1 as invoice_next, invoice_series`).then((r) => r.rows);
  const number = invoiceNumber(String(seq!.invoice_series), Number(seq!.invoice_next));
  const xml = buildUbl({ ...doc.inv, number, issueDate: date, payment: doc.inv.payment ? { ...doc.inv.payment, reference: number } : null });
  const xmlBlobId = await blob(tx, orgId, xml);
  await tx.update(schema.einvoice).set({ number, issueDate: date, issuedOn, status: "issued", deadline: efacturaDeadline(date), xmlBlobId, anafErrors: [] }).where(eq(schema.einvoice.id, id));
  if (doc.row.kind === "storno" && doc.row.correctsId) {
    const [orig] = await tx.select({ chargeIds: schema.einvoice.chargeIds }).from(schema.einvoice).where(eq(schema.einvoice.id, doc.row.correctsId));
    await chargesFollowInvoice(tx, orig?.chargeIds ?? [], null);
  } else if (doc.row.dueDate) await chargesFollowInvoice(tx, doc.row.chargeIds, doc.row.dueDate);
  return { ok: true, number };
}

/** A storno of an issued or accepted invoice: the same lines, negative, referencing it (BT-25, BT-26). */
export async function createStorno(tx: Tx, orgId: string, userId: string | null, id: string, issueDate: string): Promise<string> {
  const [orig] = await tx.select().from(schema.einvoice).where(eq(schema.einvoice.id, id));
  if (!orig || !orig.number || !["issued", "sent", "accepted"].includes(orig.status)) throw new Error("Only an issued invoice can be reversed");
  const lines = (orig.lines as Line[]).map((l) => ({ ...l, quantity: -Math.abs(l.quantity), net: -Math.abs(l.net) }));
  const t = totalsOf({ lines });
  const [row] = await tx.insert(schema.einvoice).values({
    orgId, createdBy: userId, legalEntityId: orig.legalEntityId, tenantId: orig.tenantId, leaseId: orig.leaseId, kind: "storno", correctsId: orig.id,
    issueDate, dueDate: issueDate, currency: orig.currency, fxRate: orig.fxRate, fxDate: orig.fxDate,
    net: t.lines.toFixed(2), vat: t.vat.toFixed(2), total: t.total.toFixed(2), lines, notes: [`Stornare factura ${orig.number} din ${orig.issueDate}`, ...(orig.notes as string[])].slice(0, 20),
    exemptionReason: orig.exemptionReason, chargeIds: [], b2c: orig.b2c, status: "draft",
  }).returning({ id: schema.einvoice.id });
  return row!.id;
}

// ---------------------------------------------------------------- sending and status

export type SendOutcome = { ok: true; uploadId: string } | { ok: false; error: string; notConnected?: boolean };

export async function sendInvoice(tx: Tx, orgId: string, id: string): Promise<SendOutcome> {
  const [row] = await tx.select().from(schema.einvoice).where(eq(schema.einvoice.id, id));
  if (!row || !row.xmlBlobId || !["issued", "rejected"].includes(row.status)) return { ok: false, error: "Only an issued or rejected invoice can be sent" };
  const settings = await readEfacturaSettings(tx);
  const token = await accessToken(tx, orgId);
  if (!token) return { ok: false, error: "Nerva is not connected to SPV", notConnected: true };
  const [entity] = await tx.select().from(schema.legalEntity).where(eq(schema.legalEntity.id, row.legalEntityId));
  // A rejected invoice is rebuilt from today's data under the same number, so a fixed address goes out.
  let xmlId = row.xmlBlobId;
  if (row.status === "rejected") {
    const doc = await documentFor(tx, id);
    if (doc?.issues.length) return { ok: false, error: doc.issues.map((i) => i.en).join("; ") };
    xmlId = await blob(tx, orgId, buildUbl({ ...doc!.inv, number: row.number!, issueDate: row.issueDate }));
  }
  const xml = (await readBlob(tx, xmlId))!.toString("utf8");
  const cif = cuiDigits(entity?.taxId)!;
  const log: CallLog = { tx, orgId };
  const r = await uploadInvoice({ token, environment: settings.environment, xml, cif, b2c: row.b2c, creditNote: false }, log);
  if (!r.ok || !r.uploadId) {
    await tx.update(schema.einvoice).set({ status: "rejected", anafErrors: r.errors, xmlBlobId: xmlId, checkedAt: new Date() }).where(eq(schema.einvoice.id, id));
    return { ok: false, error: r.errors.join("; ") || "ANAF refused the upload" };
  }
  await tx.update(schema.einvoice).set({ status: "sent", uploadId: r.uploadId, environment: settings.environment, sentAt: new Date(), anafErrors: [], xmlBlobId: xmlId }).where(eq(schema.einvoice.id, id));
  return { ok: true, uploadId: r.uploadId };
}

/** ANAF's error file for a rejected invoice: `<Error errorMessage="…"/>` items. */
function errorsFromZip(zipBuf: Buffer): string[] {
  try {
    const out: string[] = [];
    for (const e of unzip(zipBuf)) {
      if (e.name.startsWith("semnatura")) continue;
      for (const m of e.data.toString("utf8").matchAll(/errorMessage="([^"]*)"/g)) out.push(m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
    }
    return out;
  } catch {
    return [];
  }
}

/** Asks ANAF about every invoice that is still being processed. */
export async function refreshStatuses(tx: Tx, orgId: string): Promise<{ checked: number; accepted: number; rejected: number }> {
  const token = await accessToken(tx, orgId);
  const out = { checked: 0, accepted: 0, rejected: 0 };
  if (!token) return out;
  const log: CallLog = { tx, orgId };
  const pending = await tx.select().from(schema.einvoice).where(and(eq(schema.einvoice.status, "sent"), isNull(schema.einvoice.deletedAt)));
  for (const row of pending) {
    if (!row.uploadId) continue;
    out.checked += 1;
    const st = await invoiceStatus({ token, environment: row.environment ?? "prod", uploadId: row.uploadId }, log);
    if (st.state === "processing" || st.state === "error") {
      await tx.update(schema.einvoice).set({ checkedAt: new Date() }).where(eq(schema.einvoice.id, row.id));
      continue;
    }
    let zipId: string | null = null;
    let errors = st.errors;
    if (st.downloadId) {
      try {
        const z = await downloadMessage({ token, environment: row.environment ?? "prod", id: st.downloadId }, log);
        zipId = await blob(tx, orgId, z);
        if (st.state !== "ok") errors = [...errors, ...errorsFromZip(z)];
      } catch {
        // The signed copy can be fetched again later; the status is what matters now.
      }
    }
    if (st.state === "ok") {
      out.accepted += 1;
      await tx.update(schema.einvoice).set({ status: "accepted", downloadId: st.downloadId, signedBlobId: zipId, acceptedAt: new Date(), checkedAt: new Date(), anafErrors: [] }).where(eq(schema.einvoice.id, row.id));
    } else {
      out.rejected += 1;
      await tx.update(schema.einvoice).set({ status: "rejected", downloadId: st.downloadId, signedBlobId: zipId, checkedAt: new Date(), anafErrors: errors.length ? errors : ["ANAF rejected the invoice"] }).where(eq(schema.einvoice.id, row.id));
    }
  }
  return out;
}

// ---------------------------------------------------------------- received invoices

/** Fetches the invoices suppliers sent to each company in the last `days` days (ANAF keeps 60). */
export async function fetchReceived(tx: Tx, orgId: string, days = 60): Promise<{ fetched: number; booked: number; errors: string[] }> {
  const token = await accessToken(tx, orgId);
  const out = { fetched: 0, booked: 0, errors: [] as string[] };
  if (!token) return out;
  const settings = await readEfacturaSettings(tx);
  const log: CallLog = { tx, orgId };
  const entities = (await tx.select().from(schema.legalEntity).where(isNull(schema.legalEntity.deletedAt))).filter((e) => cuiDigits(e.taxId));
  const known = new Set((await tx.select({ m: schema.einvoiceReceived.messageId }).from(schema.einvoiceReceived)).map((r) => r.m));
  const rules = (await tx.select().from(schema.supplierRule).where(isNull(schema.supplierRule.deletedAt))).map((r) => ({ supplierCui: r.supplierCui, propertyId: r.propertyId, costLine: r.costLine as CostLine, recoverable: r.recoverable, autoBook: r.autoBook }));
  const properties = await tx.select({ id: schema.property.id, name: schema.property.name, address: schema.property.address, city: schema.property.city, legalEntityId: schema.property.legalEntityId }).from(schema.property).where(isNull(schema.property.deletedAt));
  for (const e of entities) {
    let messages;
    try {
      messages = await listMessages({ token, environment: settings.environment, cif: cuiDigits(e.taxId)!, days, filter: "P" }, log);
    } catch (err) {
      out.errors.push(`${e.name}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    for (const m of messages) {
      if (m.kind !== "received" || known.has(m.id)) continue;
      known.add(m.id);
      try {
        const z = await downloadMessage({ token, environment: settings.environment, id: m.id }, log);
        const files = unzip(z);
        const xmlFile = files.find((f) => !f.name.startsWith("semnatura") && f.name.endsWith(".xml"));
        const xml = xmlFile?.data.toString("utf8") ?? "";
        let parsed = null;
        try {
          parsed = parseUbl(xml);
        } catch {
          parsed = null;
        }
        const own = properties.filter((p) => p.legalEntityId === e.id);
        const suggestion = suggestBooking(
          { supplierCui: parsed?.supplier.cui ?? m.issuerCif, text: [parsed?.notes.join(" "), parsed?.lines.map((l) => `${l.description} ${l.detail ?? ""}`).join(" ")].join(" "), delivery: parsed?.delivery ? [parsed.delivery.street, parsed.delivery.city].join(" ") : null },
          rules,
          own.length ? own : properties,
        );
        const [row] = await tx.insert(schema.einvoiceReceived).values({
          orgId, legalEntityId: e.id, messageId: m.id, uploadId: m.uploadId, environment: settings.environment, receivedAt: m.createdAt ? new Date(`${m.createdAt}+02:00`) : new Date(),
          supplierCui: parsed?.supplier.cui ?? m.issuerCif, supplierName: parsed?.supplier.name ?? null, number: parsed?.number ?? null, issueDate: parsed?.issueDate ?? null,
          dueDate: parsed?.dueDate ?? null, currency: parsed?.currency ?? null, net: parsed ? parsed.net.toFixed(2) : null, vat: parsed ? parsed.vat.toFixed(2) : null,
          total: parsed ? parsed.total.toFixed(2) : null, parsed, suggestion, xmlBlobId: xml ? await blob(tx, orgId, xml) : null, signedBlobId: await blob(tx, orgId, z),
        }).returning({ id: schema.einvoiceReceived.id });
        out.fetched += 1;
        if (parsed && suggestion.basis === "rule" && suggestion.autoBook && suggestion.propertyId) {
          await bookReceived(tx, orgId, null, row!.id, { propertyId: suggestion.propertyId, costLine: suggestion.costLine, recoverable: suggestion.recoverable, remember: false, autoBook: true });
          out.booked += 1;
        }
      } catch (err) {
        out.errors.push(`${m.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return out;
}

const LINE_NAMES: Record<CostLine, { code: string; ro: string; en: string; recoverable: boolean }> = {
  utilities: { code: "UTIL", ro: "Utilitati", en: "Utilities", recoverable: true },
  maintenance: { code: "MNT", ro: "Mentenanta", en: "Maintenance", recoverable: true },
  cleaning_security: { code: "CLN", ro: "Curatenie si paza", en: "Cleaning and security", recoverable: true },
  property_management: { code: "PM", ro: "Administrare", en: "Property management", recoverable: false },
  insurance: { code: "INS", ro: "Asigurare", en: "Insurance", recoverable: false },
  property_tax: { code: "TAX", ro: "Impozit pe cladiri", en: "Property tax", recoverable: false },
  marketing_leasing: { code: "MKT", ro: "Marketing si inchiriere", en: "Marketing and leasing", recoverable: false },
  other_opex: { code: "OTH", ro: "Alte costuri", en: "Other costs", recoverable: false },
};

/** The organization's category for a cost line, created on first use. */
export async function ensureCategory(tx: Tx, orgId: string, line: CostLine) {
  const meta = LINE_NAMES[line];
  const find = async () => (await tx.select().from(schema.expenseCategory).where(and(eq(schema.expenseCategory.pnlLine, line), isNull(schema.expenseCategory.deletedAt))))[0];
  const hit = (await find()) ?? (await tx.insert(schema.expenseCategory).values({ orgId, code: meta.code, nameRo: meta.ro, nameEn: meta.en, pnlLine: line, defaultRecoverable: meta.recoverable }).onConflictDoNothing().returning())[0]
    ?? (await tx.select().from(schema.expenseCategory).where(eq(schema.expenseCategory.code, meta.code)))[0];
  return hit!;
}

/**
 * Books a received invoice as a cost of a property. Remembering the choice makes the supplier's
 * next invoices arrive with it, or book themselves when `autoBook` is on.
 */
export async function bookReceived(tx: Tx, orgId: string, userId: string | null, id: string, o: { propertyId: string; costLine: CostLine; recoverable: boolean; remember: boolean; autoBook: boolean }) {
  const [r] = await tx.select().from(schema.einvoiceReceived).where(eq(schema.einvoiceReceived.id, id));
  if (!r) throw new Error("Invoice not found");
  if (r.status === "booked") return;
  const cat = await ensureCategory(tx, orgId, o.costLine);
  let supplierId: string | null = null;
  if (r.supplierCui) {
    const [sup] = await tx.select().from(schema.supplier).where(and(sql`regexp_replace(upper(coalesce(${schema.supplier.taxId}, '')), '^RO', '') = ${r.supplierCui}`, isNull(schema.supplier.deletedAt)));
    supplierId = sup?.id ?? (await tx.insert(schema.supplier).values({ orgId, name: r.supplierName ?? r.supplierCui, taxId: r.supplierCui }).returning({ id: schema.supplier.id }))[0]!.id;
  }
  const parsed = r.parsed as { period?: { from: string | null; to: string | null } | null; lines?: { from: string | null; to: string | null }[] } | null;
  const issue = r.issueDate ?? todayIso();
  const from = parsed?.period?.from ?? parsed?.lines?.find((l) => l.from)?.from ?? `${issue.slice(0, 7)}-01`;
  const to = parsed?.period?.to ?? parsed?.lines?.find((l) => l.to)?.to ?? addDays(`${addDays(`${issue.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
  const [exp] = await tx.insert(schema.expense).values({
    orgId, createdBy: userId, source: "efactura", externalId: `efactura:${r.messageId}`, propertyId: o.propertyId, supplierId, categoryId: cat.id,
    recoverable: o.recoverable, invoiceNo: r.number, invoiceDate: issue, serviceFrom: from, serviceTo: to < from ? from : to,
    netAmount: r.net ?? "0", vatAmount: r.vat ?? "0", currency: r.currency ?? "RON", dueDate: r.dueDate, paidOn: r.paidOn,
  }).onConflictDoNothing().returning({ id: schema.expense.id });
  await tx.update(schema.einvoiceReceived).set({ status: "booked", propertyId: o.propertyId, expenseIds: exp ? [exp.id] : [], bookedAt: new Date() }).where(eq(schema.einvoiceReceived.id, id));
  if (o.remember && r.supplierCui) {
    await tx.insert(schema.supplierRule).values({ orgId, supplierCui: r.supplierCui, supplierName: r.supplierName, propertyId: o.propertyId, costLine: o.costLine, recoverable: o.recoverable, autoBook: o.autoBook, used: 1 })
      .onConflictDoUpdate({ target: [schema.supplierRule.orgId, schema.supplierRule.supplierCui], set: { propertyId: o.propertyId, costLine: o.costLine, recoverable: o.recoverable, autoBook: o.autoBook, used: sql`${schema.supplierRule.used} + 1`, deletedAt: null } });
  } else if (r.supplierCui) {
    await tx.update(schema.supplierRule).set({ used: sql`${schema.supplierRule.used} + 1` }).where(eq(schema.supplierRule.supplierCui, r.supplierCui));
  }
}

// ---------------------------------------------------------------- the scheduled run

let running = false;

/** Statuses, then received invoices, for one organization. */
export async function syncOrganization(db: Db, orgId: string) {
  return withOrg(db, { orgId }, async (tx) => {
    const c = await loadConnection(tx);
    if (!c?.tokens) return null;
    const settings = await readEfacturaSettings(tx);
    const statuses = await refreshStatuses(tx, orgId);
    const received = await fetchReceived(tx, orgId);
    // Issued invoices waiting to go out, when the organization asked to send on issue.
    let sent = 0;
    if (settings.sendOnIssue) {
      const waiting = await tx.select({ id: schema.einvoice.id }).from(schema.einvoice).where(and(eq(schema.einvoice.status, "issued"), isNull(schema.einvoice.deletedAt)));
      for (const w of waiting) if ((await sendInvoice(tx, orgId, w.id)).ok) sent += 1;
    }
    await updateConnection(tx, c.id, { lastSyncAt: new Date().toISOString(), lastError: received.errors[0] ?? null });
    return { statuses, received, sent };
  });
}

/** Every organization with a working SPV connection and automatic sync on. */
export async function syncEfactura(db: Db) {
  if (running || !anafEnv().configured) return { orgs: 0, errors: [] as string[] };
  running = true;
  try {
    const orgs = await db.execute<{ id: string }>(sql`select app.list_org_ids() as id`);
    let count = 0;
    const errors: string[] = [];
    for (const o of orgs.rows) {
      try {
        const auto = await withOrg(db, { orgId: o.id }, async (tx) => (await readEfacturaSettings(tx)).autoSync && !!(await loadConnection(tx))?.tokens);
        if (!auto) continue;
        if (await syncOrganization(db, o.id)) count += 1;
      } catch (err) {
        errors.push(`${o.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { orgs: count, errors };
  } finally {
    running = false;
  }
}

/** Invoices whose 5-working-day deadline is near or past and that ANAF has not accepted. */
export async function deadlines(tx: Tx, asOf = todayIso()) {
  return tx.select({ id: schema.einvoice.id, number: schema.einvoice.number, deadline: schema.einvoice.deadline, status: schema.einvoice.status, total: schema.einvoice.total, currency: schema.einvoice.currency, tenantId: schema.einvoice.tenantId })
    .from(schema.einvoice)
    .where(and(inArray(schema.einvoice.status, ["issued", "rejected"]), isNull(schema.einvoice.deletedAt), sql`${schema.einvoice.deadline} <= ${addDays(asOf, 7)}`))
    .orderBy(schema.einvoice.deadline);
}

/**
 * Re-checks companies in ANAF's public register once a month: tenants (to catch one declared
 * inactive or struck off) and the organization's own companies. No SPV connection needed.
 */
export async function recheckRegister(db: Db, asOf = todayIso(), maxAgeDays = 30) {
  const { lookupCompanies } = await import("./anaf");
  const orgs = await db.execute<{ id: string }>(sql`select app.list_org_ids() as id`);
  let checked = 0;
  const errors: string[] = [];
  for (const o of orgs.rows) {
    try {
      await withOrg(db, { orgId: o.id }, async (tx) => {
        const cutoff = addDays(asOf, -maxAgeDays);
        const tenants = await tx.execute<{ id: string; tax_id: string; [k: string]: unknown }>(sql`
          select id, tax_id from tenant where deleted_at is null and kind = 'company' and tax_id is not null
            and (anaf_checked_on is null or anaf_checked_on < ${cutoff}) limit 400`);
        const entities = await tx.execute<{ id: string; tax_id: string; [k: string]: unknown }>(sql`
          select id, tax_id from legal_entity where deleted_at is null and tax_id is not null and (anaf_checked_on is null or anaf_checked_on < ${cutoff})`);
        const cuis = [...tenants.rows, ...entities.rows].map((r) => cuiDigits(r.tax_id)).filter((c): c is string => !!c);
        if (!cuis.length) return;
        const { found } = await lookupCompanies(cuis, asOf, { tx, orgId: o.id });
        const byCui = new Map(found.map((f) => [f.cui, f]));
        for (const t of tenants.rows) {
          const f = byCui.get(cuiDigits(t.tax_id) ?? "");
          if (f) await tx.update(schema.tenant).set({ anafProfile: f, anafCheckedOn: asOf }).where(eq(schema.tenant.id, t.id));
        }
        for (const e of entities.rows) {
          const f = byCui.get(cuiDigits(e.tax_id) ?? "");
          if (f) await tx.update(schema.legalEntity).set({ anafProfile: f, anafCheckedOn: asOf }).where(eq(schema.legalEntity.id, e.id));
        }
        checked += found.length;
      });
    } catch (err) {
      errors.push(`${o.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { checked, errors };
}

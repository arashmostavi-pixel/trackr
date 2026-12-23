/**
 * Writes validated rent-roll rows into the model. Re-importing the same file changes
 * nothing; a changed rent, area or end date becomes a new lease version, so history is kept.
 * Call inside `withOrg`.
 */
import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { schema, type Tx } from "@trackr/db";
import { fold } from "./parse";
import type { RentRollRow } from "./rentroll";

const s = schema;
const addDays = (v: string, n: number) => new Date(new Date(`${v}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const money = (n: number) => n.toFixed(2);
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

export interface ApplyResult {
  created: number;
  updated: number;
  unchanged: number;
  tenantsCreated: number;
  unitsCreated: number;
  vacantUnits: number;
  failed: { rowNo: number; message: string }[];
}

const USE_BY_TYPE: Record<string, (typeof s.unitUse.enumValues)[number]> = {
  office: "office", retail: "retail", industrial: "industrial", residential: "apartment",
};

/** A stable key per row so the same line of the same file always lands on the same lease. */
export function rowKeys(rows: RentRollRow[]): Map<number, string> {
  const seen = new Map<string, number>();
  const out = new Map<number, string>();
  for (const r of rows) {
    if (r.unitCode) {
      out.set(r.rowNo, `u:${fold(r.unitCode)}`);
      continue;
    }
    const tenant = r.vacant ? "vacant" : (r.taxId ?? fold(r.tenantName));
    const n = (seen.get(tenant) ?? 0) + 1;
    seen.set(tenant, n);
    out.set(r.rowNo, `t:${tenant}#${n}`);
  }
  return out;
}

export async function applyRentRoll(
  tx: Tx,
  opts: { orgId: string; propertyId: string; rows: RentRollRow[]; asOf: string; batchId?: string },
): Promise<ApplyResult> {
  const { orgId, propertyId, rows, asOf } = opts;
  const result: ApplyResult = { created: 0, updated: 0, unchanged: 0, tenantsCreated: 0, unitsCreated: 0, vacantUnits: 0, failed: [] };

  const [property] = await tx.select().from(s.property).where(eq(s.property.id, propertyId));
  if (!property) throw new Error("Property not found");
  const useType = USE_BY_TYPE[property.type] ?? "other";

  // A building and a floor to hang imported units on, until floors are assigned by hand.
  let [building] = await tx.select().from(s.building).where(and(eq(s.building.propertyId, propertyId), isNull(s.building.deletedAt)));
  if (!building) [building] = await tx.insert(s.building).values({ orgId, propertyId, name: "Main building" }).returning();
  let [floor] = await tx.select().from(s.floor).where(and(eq(s.floor.buildingId, building!.id), isNull(s.floor.deletedAt))).orderBy(s.floor.level);
  if (!floor) [floor] = await tx.insert(s.floor).values({ orgId, buildingId: building!.id, level: 0, label: "Unassigned", sortOrder: 0 }).returning();

  const tenants = await tx.select().from(s.tenant).where(isNull(s.tenant.deletedAt));
  const tenantByTax = new Map(tenants.filter((t) => t.taxId).map((t) => [t.taxId!, t.id]));
  const tenantByName = new Map(tenants.map((t) => [fold(t.name), t.id]));
  const units = await tx.select().from(s.unit).where(and(eq(s.unit.propertyId, propertyId), isNull(s.unit.deletedAt)));
  const unitByCode = new Map(units.map((u) => [fold(u.code), u.id]));
  const keys = rowKeys(rows);

  for (const row of rows) {
    const key = keys.get(row.rowNo)!;
    const reference = `imp:${propertyId.slice(0, 8)}:${key}`;
    try {
      // Each row is its own savepoint: one bad row does not undo the others.
      await tx.transaction(async (sp) => {
        if (row.vacant) {
          // Empty space: make sure the unit and its area exist; there is no tenant and no lease.
          const vCode = row.unitCode ?? `VAC-${createHash("sha1").update(key).digest("hex").slice(0, 6).toUpperCase()}`;
          let vUnit = unitByCode.get(fold(vCode));
          if (!vUnit) {
            const [u] = await sp.insert(s.unit).values({ orgId, propertyId, floorId: floor!.id, code: vCode, useType, lettable: true, positionIndex: unitByCode.size }).returning({ id: s.unit.id });
            vUnit = u!.id;
            unitByCode.set(fold(vCode), vUnit);
            result.unitsCreated += 1;
            await sp.insert(s.unitArea).values({ orgId, unitId: vUnit, glaSqm: money(row.area), validFrom: asOf });
          }
          result.vacantUnits += 1;
          return;
        }

        // tenant
        let tenantId = (row.taxId && tenantByTax.get(row.taxId)) || tenantByName.get(fold(row.tenantName));
        if (!tenantId) {
          const [t] = await sp.insert(s.tenant).values({
            orgId, name: row.tenantName, taxId: row.taxId, kind: row.naturalPerson ? "natural_person" : "company",
          }).returning({ id: s.tenant.id });
          tenantId = t!.id;
          if (row.taxId) tenantByTax.set(row.taxId, tenantId);
          tenantByName.set(fold(row.tenantName), tenantId);
          result.tenantsCreated += 1;
        }

        // unit
        const code = row.unitCode ?? `IMP-${createHash("sha1").update(key).digest("hex").slice(0, 6).toUpperCase()}`;
        let unitId = unitByCode.get(fold(code));
        if (!unitId) {
          const [u] = await sp.insert(s.unit).values({
            orgId, propertyId, floorId: floor!.id, code, useType, lettable: true, positionIndex: unitByCode.size,
          }).returning({ id: s.unit.id });
          unitId = u!.id;
          unitByCode.set(fold(code), unitId);
          result.unitsCreated += 1;
        }
        const [areaRow] = await sp.select().from(s.unitArea)
          .where(and(eq(s.unitArea.unitId, unitId), isNull(s.unitArea.validTo), isNull(s.unitArea.deletedAt)));
        if (!areaRow) {
          const from = row.start && row.start < asOf ? row.start : asOf;
          await sp.insert(s.unitArea).values({ orgId, unitId, glaSqm: money(row.area), validFrom: from });
        } else if (!same(Number(areaRow.glaSqm), row.area)) {
          if (areaRow.validFrom >= asOf) {
            await sp.update(s.unitArea).set({ glaSqm: money(row.area) }).where(eq(s.unitArea.id, areaRow.id));
          } else {
            await sp.update(s.unitArea).set({ validTo: addDays(asOf, -1) }).where(eq(s.unitArea.id, areaRow.id));
            await sp.insert(s.unitArea).values({ orgId, unitId, glaSqm: money(row.area), validFrom: asOf });
          }
        }

        // lease
        // The lease for this row: same key and same tenant. A unit now let to someone else gets a new lease
        // (reference suffixed with the tenant), and the previous tenant's lease is left as it was.
        const candidates = await sp.select().from(s.lease)
          .where(and(sql`(${s.lease.reference} = ${reference} or ${s.lease.reference} like ${`${reference}~%`})`, isNull(s.lease.deletedAt)));
        const lease = candidates.find((l) => l.tenantId === tenantId);
        const newReference = candidates.length ? `${reference}~${tenantId.slice(0, 8)}` : reference;
        // No start date in the file: the lease is treated as running since the first day of the
        // import month, so that month's rent is expected in full.
        const from = row.start ?? `${asOf.slice(0, 7)}-01`;
        if (!lease) {
          const [l] = await sp.insert(s.lease).values({
            orgId, tenantId, legalEntityId: property.legalEntityId, reference: newReference,
            type: property.type === "residential" || row.naturalPerson ? "residential" : "commercial",
            status: row.end < asOf ? "ended" : "active", startDate: row.start, endDate: row.end,
            contractCurrency: row.currency, invoiceCurrency: "RON", vatPct: row.vatPct == null ? null : row.vatPct.toFixed(2),
          }).returning({ id: s.lease.id });
          const [v] = await sp.insert(s.leaseVersion).values({
            orgId, leaseId: l!.id, versionNo: 1, effectiveFrom: from, endDate: row.end, reason: "original",
          }).returning({ id: s.leaseVersion.id });
          await sp.insert(s.leaseUnit).values({ orgId, leaseVersionId: v!.id, unitId, areaSqm: money(row.area), fromDate: from, toDate: row.end });
          await sp.insert(s.rentStep).values({ orgId, leaseVersionId: v!.id, fromDate: from, toDate: row.end, amountPerMonth: money(row.rent), currency: row.currency, kind: "base" });
          if (row.serviceCharge > 0) {
            await sp.insert(s.serviceChargeTerm).values({ orgId, leaseVersionId: v!.id, method: "fixed", amountPerMonth: money(row.serviceCharge), currency: row.currency });
          }
          await leaseExtras(sp, orgId, l!.id, tenantId, row, asOf);
          result.created += 1;
          return;
        }

        const [cur] = await sp.select().from(s.leaseVersion).where(eq(s.leaseVersion.leaseId, lease.id)).orderBy(sql`${s.leaseVersion.versionNo} desc`).limit(1);
        const [lu] = await sp.select().from(s.leaseUnit).where(and(eq(s.leaseUnit.leaseVersionId, cur!.id), isNull(s.leaseUnit.deletedAt)));
        const [step] = await sp.select().from(s.rentStep).where(and(eq(s.rentStep.leaseVersionId, cur!.id), isNull(s.rentStep.deletedAt))).orderBy(sql`${s.rentStep.fromDate} desc`).limit(1);
        const [sc] = await sp.select().from(s.serviceChargeTerm).where(and(eq(s.serviceChargeTerm.leaseVersionId, cur!.id), isNull(s.serviceChargeTerm.deletedAt)));
        const endSame = lease.endDate === row.end;
        const termsSame = same(Number(step?.amountPerMonth ?? 0), row.rent) && same(Number(lu?.areaSqm ?? 0), row.area) && same(Number(sc?.amountPerMonth ?? 0), row.serviceCharge);
        const vatWanted = row.vatPct == null ? null : row.vatPct.toFixed(2);
        const vatSame = row.vatPct == null || Number(lease.vatPct ?? Number.NaN) === row.vatPct;
        const extrasChanged = await leaseExtras(sp, orgId, lease.id, tenantId, row, asOf);
        if (endSame && termsSame) {
          if (vatSame) {
            if (extrasChanged) result.updated += 1;
            else result.unchanged += 1;
          } else {
            // A VAT change is a billing setting, not a new lease version.
            await sp.update(s.lease).set({ vatPct: vatWanted }).where(eq(s.lease.id, lease.id));
            result.updated += 1;
          }
          return;
        }

        // Close the current version the day before and open a new one from the import date.
        const cut = addDays(asOf, -1);
        let versionId = cur!.id;
        if (cur!.effectiveFrom >= asOf) {
          // Imported again on the same day: correct the version in place rather than stacking versions.
          await sp.update(s.leaseVersion).set({ endDate: row.end }).where(eq(s.leaseVersion.id, cur!.id));
          await sp.update(s.leaseUnit).set({ deletedAt: new Date(), toDate: lu!.fromDate }).where(eq(s.leaseUnit.leaseVersionId, cur!.id));
          await sp.update(s.rentStep).set({ deletedAt: new Date() }).where(eq(s.rentStep.leaseVersionId, cur!.id));
          await sp.update(s.serviceChargeTerm).set({ deletedAt: new Date() }).where(eq(s.serviceChargeTerm.leaseVersionId, cur!.id));
        } else {
          await sp.update(s.leaseUnit).set({ toDate: cut }).where(and(eq(s.leaseUnit.leaseVersionId, cur!.id), sql`${s.leaseUnit.toDate} >= ${asOf}`));
          await sp.update(s.rentStep).set({ toDate: cut }).where(and(eq(s.rentStep.leaseVersionId, cur!.id), sql`(${s.rentStep.toDate} is null or ${s.rentStep.toDate} >= ${asOf})`));
          const [v] = await sp.insert(s.leaseVersion).values({
            orgId, leaseId: lease.id, versionNo: cur!.versionNo + 1, effectiveFrom: asOf, endDate: row.end,
            reason: termsSame ? "extension" : "amendment",
          }).returning({ id: s.leaseVersion.id });
          versionId = v!.id;
        }
        const newFrom = cur!.effectiveFrom >= asOf ? cur!.effectiveFrom : asOf;
        await sp.insert(s.leaseUnit).values({ orgId, leaseVersionId: versionId, unitId, areaSqm: money(row.area), fromDate: newFrom, toDate: row.end });
        await sp.insert(s.rentStep).values({ orgId, leaseVersionId: versionId, fromDate: newFrom, toDate: row.end, amountPerMonth: money(row.rent), currency: row.currency, kind: termsSame ? "base" : "stepped" });
        if (row.serviceCharge > 0) {
          await sp.insert(s.serviceChargeTerm).values({ orgId, leaseVersionId: versionId, method: "fixed", amountPerMonth: money(row.serviceCharge), currency: row.currency });
        }
        await sp.update(s.lease).set({ endDate: row.end, status: row.end < asOf ? "ended" : "active", ...(vatSame ? {} : { vatPct: vatWanted }) }).where(eq(s.lease.id, lease.id));
        result.updated += 1;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
      result.failed.push({
        rowNo: row.rowNo,
        message: /lease_unit_no_overlap/.test(msg + cause)
          ? "This unit is already let for an overlapping period. End the current lease first: open the property, then the unit, then Change lease. You can also split the unit."
          : cause || msg,
      });
    }
  }
  return result;
}

/**
 * The risk columns of a rent-roll row: the tenant's credit grade and sector, the tenant's break
 * date and the deposit or guarantee held. Only filled cells change anything. Returns whether
 * anything changed.
 */
async function leaseExtras(sp: Tx, orgId: string, leaseId: string, tenantId: string, row: RentRollRow, asOf: string): Promise<boolean> {
  let changed = false;
  if (row.creditGrade != null || row.sector) {
    const [t] = await sp.select().from(s.tenant).where(eq(s.tenant.id, tenantId));
    const set: Partial<typeof s.tenant.$inferInsert> = {};
    if (row.creditGrade != null && t!.creditGrade !== row.creditGrade) Object.assign(set, { creditGrade: row.creditGrade, creditGradeOn: asOf, creditSource: t!.creditSource ?? "rent roll" });
    if (row.sector && t!.sectorCode !== row.sector) set.sectorCode = row.sector;
    if (Object.keys(set).length) {
      await sp.update(s.tenant).set(set).where(eq(s.tenant.id, tenantId));
      changed = true;
    }
  }
  if (row.email || row.phone) {
    // One contact per address: a rent roll re-imported does not add the same person twice.
    const cs = await sp.select().from(s.contact).where(and(eq(s.contact.tenantId, tenantId), isNull(s.contact.deletedAt)));
    const hit = cs.find((c) => (row.email && c.email === row.email) || (!row.email && row.phone && c.phone === row.phone));
    const name = row.contactName ?? hit?.name ?? row.tenantName;
    if (!hit) {
      await sp.insert(s.contact).values({ orgId, tenantId, name, email: row.email ?? null, phone: row.phone ?? null, isPrimary: cs.length === 0 });
      changed = true;
    } else if ((row.phone && hit.phone !== row.phone) || (row.contactName && hit.name !== row.contactName)) {
      await sp.update(s.contact).set({ phone: row.phone ?? hit.phone, name }).where(eq(s.contact.id, hit.id));
      changed = true;
    }
  }
  if (row.breakDate) {
    const opts = await sp.select({ id: s.leaseOption.id, date: s.leaseOption.exerciseDate, status: s.leaseOption.status })
      .from(s.leaseOption).innerJoin(s.leaseVersion, eq(s.leaseVersion.id, s.leaseOption.leaseVersionId))
      .where(and(eq(s.leaseVersion.leaseId, leaseId), eq(s.leaseOption.kind, "break"), isNull(s.leaseOption.deletedAt)));
    if (!opts.some((o) => o.date === row.breakDate)) {
      const open = opts.find((o) => o.status === "open");
      if (open) await sp.update(s.leaseOption).set({ exerciseDate: row.breakDate }).where(eq(s.leaseOption.id, open.id));
      else {
        const [v] = await sp.select().from(s.leaseVersion).where(and(eq(s.leaseVersion.leaseId, leaseId), isNull(s.leaseVersion.deletedAt))).orderBy(sql`${s.leaseVersion.versionNo} desc`).limit(1);
        await sp.insert(s.leaseOption).values({ orgId, leaseVersionId: v!.id, kind: "break", party: "tenant", exerciseDate: row.breakDate });
      }
      changed = true;
    }
  }
  for (const [kind, amount] of [["cash_deposit", row.deposit], ["bank_guarantee", row.guarantee]] as const) {
    if (amount == null) continue;
    const [hit] = await sp.select().from(s.leaseSecurity).where(and(eq(s.leaseSecurity.leaseId, leaseId), eq(s.leaseSecurity.kind, kind), isNull(s.leaseSecurity.deletedAt)));
    if (!hit) {
      if (amount <= 0) continue;
      await sp.insert(s.leaseSecurity).values({ orgId, leaseId, kind, amount: money(amount), currency: row.currency });
      changed = true;
    } else if (!same(Number(hit.amount), amount) || hit.currency !== row.currency) {
      await sp.update(s.leaseSecurity).set({ amount: money(amount), currency: row.currency }).where(eq(s.leaseSecurity.id, hit.id));
      changed = true;
    }
  }
  return changed;
}

/**
 * What the leases say should be charged for one month: rent and fixed service charge per let unit.
 * A lease that starts or ends inside the month is charged for its days only.
 */
const wantedCharges = (first: string) => sql`
    with active as (
      select l.id as lease_id, lu.unit_id, l.contract_currency as ccy, l.payment_terms_days as terms,
             coalesce(l.vat_pct, case when l.type = 'residential' then 0 else (select o.commercial_vat_pct from organization o limit 1) end) as vat,
             lu.area_sqm / nullif(sum(lu.area_sqm) over (partition by lu.lease_version_id), 0) as share,
             greatest(${first}::date, lu.from_date) as d_from,
             least((${first}::date + interval '1 month' - interval '1 day')::date, greatest(l.end_date, lu.to_date)) as d_to,
             (select rs.amount_per_month from rent_step rs
               where rs.lease_version_id = lu.lease_version_id and rs.from_date <= greatest(${first}::date, lu.from_date)
                 and (rs.to_date is null or rs.to_date >= greatest(${first}::date, lu.from_date)) and rs.deleted_at is null
               order by rs.from_date desc limit 1) as rent,
             (select sct.amount_per_month from service_charge_term sct
               where sct.lease_version_id = lu.lease_version_id and sct.method = 'fixed' and sct.deleted_at is null limit 1) as sc
      from lease_unit lu
      join lease_version v on v.id = lu.lease_version_id
      join lease l on l.id = v.lease_id
      where lu.from_date <= (${first}::date + interval '1 month' - interval '1 day')::date and lu.to_date >= ${first}::date
        and lu.deleted_at is null and l.deleted_at is null and l.status = 'active'
        -- terms changed inside the month: the month stays on the terms it started with
        and (lu.from_date <= ${first}::date or not exists (
          select 1 from lease_unit x join lease_version xv on xv.id = x.lease_version_id
          where xv.lease_id = l.id and x.unit_id = lu.unit_id and x.deleted_at is null and x.from_date < lu.from_date and x.to_date >= ${first}::date))
    ), part as (
      select *, (d_to - d_from + 1)::numeric / extract(day from (${first}::date + interval '1 month' - interval '1 day'))::numeric as days from active
    ), wanted as (
      select lease_id, unit_id, ccy, terms, vat, d_from, d_to, 'rent'::charge_type as type, round(rent * share * days, 2) as amount from part where rent > 0
      union all
      select lease_id, unit_id, ccy, terms, vat, d_from, d_to, 'service_charge'::charge_type, round(sc * share * days, 2) from part where sc > 0
    ), missing as (
      select * from wanted w
      where amount > 0 and not exists (
        select 1 from charge c
        where c.lease_id = w.lease_id and c.type = w.type and date_trunc('month', c.period_from) = ${first}::date
          and (c.unit_id = w.unit_id or c.unit_id is null) and c.deleted_at is null)
    )`;

/** Charges the leases call for in a month that do not exist yet, without writing anything. */
export async function missingCharges(tx: Tx, month: string): Promise<{ charges: number; leases: number; totals: { currency: string; amount: number }[] }> {
  const r = await tx.execute<{ currency: string; n: number; leases: number; amount: number }>(sql`${wantedCharges(`${month.slice(0, 7)}-01`)}
    select ccy as currency, count(*)::int as n, count(distinct lease_id)::int as leases, sum(amount + round(amount * vat / 100, 2))::float8 as amount from missing group by ccy order by ccy`);
  return { charges: r.rows.reduce((a, x) => a + x.n, 0), leases: r.rows.reduce((a, x) => a + x.leases, 0), totals: r.rows.map((x) => ({ currency: x.currency, amount: x.amount })) };
}

/**
 * Creates the expected rent and service charges of a month for every active lease that has none
 * yet. Existing charges are never changed, so it is safe to run any number of times.
 */
export async function ensureCharges(tx: Tx, orgId: string, month: string): Promise<number> {
  const first = `${month.slice(0, 7)}-01`;
  const r = await tx.execute(sql`${wantedCharges(first)}
    insert into charge (org_id, source, external_id, lease_id, unit_id, type, period_from, period_to, due_date, net_amount, vat_amount, currency)
    select ${orgId}::uuid, 'api', 'auto:' || lease_id || ':' || unit_id || ':' || ${month.slice(0, 7)} || ':' || type,
           lease_id, unit_id, type, d_from, d_to, d_from + least(terms, 27), amount, round(amount * vat / 100, 2), ccy
    from missing
    on conflict on constraint charge_source_external_uq do nothing`);
  // Charges generated earlier for this month that nobody has paid yet follow a VAT change.
  await tx.execute(sql`
    update charge c
    set vat_amount = round(c.net_amount * coalesce(l.vat_pct, case when l.type = 'residential' then 0 else (select o.commercial_vat_pct from organization o limit 1) end) / 100, 2)
    from lease l
    where l.id = c.lease_id and c.source = 'api' and c.external_id like 'auto:%' and date_trunc('month', c.period_from) = ${first}::date
      and not exists (select 1 from einvoice i where c.id = any(i.charge_ids) and i.deleted_at is null and i.status <> 'cancelled')
      and c.deleted_at is null
      and not exists (select 1 from payment_allocation a where a.charge_id = c.id and a.deleted_at is null)`);
  return r.rowCount ?? 0;
}

/**
 * Changes a running lease from a date: a new end date (extension or early end), a new monthly rent,
 * or both. History is kept: the current version is closed the day before and a new version starts,
 * except when the current version itself starts on or after that date, which is corrected in place.
 */
export async function amendLease(
  tx: Tx,
  opts: { orgId: string; leaseId: string; from: string; end?: string | null; rent?: number | null; asOf: string; areas?: Record<string, number> },
): Promise<{ versionNo: number; versionId: string }> {
  const { orgId, leaseId, from } = opts;
  const [lease] = await tx.select().from(s.lease).where(and(eq(s.lease.id, leaseId), isNull(s.lease.deletedAt)));
  if (!lease) throw new Error("Lease not found");
  const [cur] = await tx.select().from(s.leaseVersion).where(and(eq(s.leaseVersion.leaseId, leaseId), isNull(s.leaseVersion.deletedAt))).orderBy(sql`${s.leaseVersion.versionNo} desc`).limit(1);
  if (!cur) throw new Error("Lease has no terms");
  const end = opts.end ?? lease.endDate;
  if (end < from) throw new Error("The end date must be on or after the date the change applies from.");
  const lus = await tx.select().from(s.leaseUnit).where(and(eq(s.leaseUnit.leaseVersionId, cur.id), isNull(s.leaseUnit.deletedAt)));
  const steps = await tx.select().from(s.rentStep).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt))).orderBy(sql`${s.rentStep.fromDate} desc`);
  const scs = await tx.select().from(s.serviceChargeTerm).where(and(eq(s.serviceChargeTerm.leaseVersionId, cur.id), isNull(s.serviceChargeTerm.deletedAt)));
  const rentNow = steps.find((x) => x.fromDate <= from && (x.toDate == null || x.toDate >= from)) ?? steps[0];
  const rent = opts.rent ?? Number(rentNow?.amountPerMonth ?? 0);
  const currency = rentNow?.currency ?? lease.contractCurrency;
  const rentChanged = opts.rent != null && !same(rent, Number(rentNow?.amountPerMonth ?? 0));
  if (!lus.length) throw new Error("Lease has no units");
  const reason = !rentChanged && end > lease.endDate ? "extension" : "amendment";
  let versionId = cur.id;
  let versionNo = cur.versionNo;
  const start = cur.effectiveFrom >= from ? cur.effectiveFrom : from;
  if (cur.effectiveFrom >= from) {
    // The current version starts on or after the change: correct it in place.
    await tx.update(s.leaseVersion).set({ endDate: end }).where(eq(s.leaseVersion.id, cur.id));
    await tx.update(s.leaseUnit).set({ toDate: end }).where(and(eq(s.leaseUnit.leaseVersionId, cur.id), isNull(s.leaseUnit.deletedAt)));
    for (const [unitId, a] of Object.entries(opts.areas ?? {}))
      await tx.update(s.leaseUnit).set({ areaSqm: money(a) }).where(and(eq(s.leaseUnit.leaseVersionId, cur.id), eq(s.leaseUnit.unitId, unitId), isNull(s.leaseUnit.deletedAt)));
    await tx.update(s.rentStep).set({ deletedAt: new Date() }).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt)));
    await tx.insert(s.rentStep).values({ orgId, leaseVersionId: cur.id, fromDate: start, toDate: end, amountPerMonth: money(rent), currency, kind: rentChanged ? "stepped" : "base" });
    await tx.update(s.lease).set({ endDate: end, status: end < opts.asOf ? "ended" : "active" }).where(eq(s.lease.id, leaseId));
    return { versionNo, versionId };
  } else {
    const cut = addDays(from, -1);
    await tx.update(s.leaseUnit).set({ toDate: cut }).where(and(eq(s.leaseUnit.leaseVersionId, cur.id), isNull(s.leaseUnit.deletedAt), sql`${s.leaseUnit.toDate} >= ${from}`));
    await tx.update(s.rentStep).set({ toDate: cut }).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt), sql`(${s.rentStep.toDate} is null or ${s.rentStep.toDate} >= ${from})`));
    await tx.update(s.rentStep).set({ deletedAt: new Date() }).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt), sql`${s.rentStep.fromDate} > ${cut}`));
    const [v] = await tx.insert(s.leaseVersion).values({ orgId, leaseId, versionNo: cur.versionNo + 1, effectiveFrom: from, endDate: end, reason }).returning({ id: s.leaseVersion.id });
    versionId = v!.id;
    versionNo = cur.versionNo + 1;
  }
  for (const lu of lus) {
    const a = opts.areas?.[lu.unitId];
    await tx.insert(s.leaseUnit).values({ orgId, leaseVersionId: versionId, unitId: lu.unitId, areaSqm: a == null ? lu.areaSqm : money(a), fromDate: start, toDate: end });
  }
  await tx.insert(s.rentStep).values({ orgId, leaseVersionId: versionId, fromDate: start, toDate: end, amountPerMonth: money(rent), currency, kind: rentChanged ? "stepped" : "base" });
  for (const sc of scs) await tx.insert(s.serviceChargeTerm).values({ orgId, leaseVersionId: versionId, method: sc.method, amountPerMonth: sc.amountPerMonth, currency: sc.currency });
  await tx.update(s.lease).set({ endDate: end, status: end < opts.asOf ? "ended" : "active" }).where(eq(s.lease.id, leaseId));
  return { versionNo, versionId };
}

// ---------- units added or split in the app ----------

const DUP = "Another unit in this property already has that name.";
const isDup = (e: unknown) => /unique|duplicate/i.test(`${(e as Error)?.message} ${((e as Error)?.cause as Error | undefined)?.message ?? ""}`);

/** True when another unit of the property already has this name (case and spaces ignored). */
export async function unitCodeTaken(tx: Tx, propertyId: string, code: string, exceptUnitId?: string) {
  const rows = await tx.select({ id: s.unit.id, code: s.unit.code }).from(s.unit).where(and(eq(s.unit.propertyId, propertyId), isNull(s.unit.deletedAt)));
  return rows.some((r) => r.id !== exceptUnitId && fold(r.code) === fold(code));
}

/** Sets a unit's area from a date, keeping the earlier area in the history. */
export async function setUnitArea(tx: Tx, orgId: string, unitId: string, area: number, from: string) {
  const [cur] = await tx.select().from(s.unitArea).where(and(eq(s.unitArea.unitId, unitId), isNull(s.unitArea.validTo), isNull(s.unitArea.deletedAt)));
  if (cur && same(Number(cur.glaSqm), area)) return;
  if (!cur) {
    await tx.insert(s.unitArea).values({ orgId, unitId, glaSqm: money(area), validFrom: from });
  } else if (cur.validFrom >= from) {
    await tx.update(s.unitArea).set({ glaSqm: money(area) }).where(eq(s.unitArea.id, cur.id));
  } else {
    await tx.update(s.unitArea).set({ validTo: addDays(from, -1) }).where(eq(s.unitArea.id, cur.id));
    await tx.insert(s.unitArea).values({ orgId, unitId, glaSqm: money(area), validFrom: from });
  }
}

/** The floor a new unit goes on: an existing one, or a new one created by its name and level. */
async function floorFor(tx: Tx, orgId: string, propertyId: string, floor: { id?: string | null; label?: string | null; level?: number | null }) {
  if (floor.id) {
    const [f] = await tx.execute<{ id: string }>(sql`select f.id from floor f join building b on b.id = f.building_id
      where f.id = ${floor.id}::uuid and b.property_id = ${propertyId}::uuid and f.deleted_at is null`).then((r) => r.rows);
    if (!f) throw new Error("Floor not found");
    return f.id;
  }
  let [building] = await tx.select().from(s.building).where(and(eq(s.building.propertyId, propertyId), isNull(s.building.deletedAt)));
  if (!building) [building] = await tx.insert(s.building).values({ orgId, propertyId, name: "Main building" }).returning();
  const label = floor.label?.trim() || "Unassigned";
  const [hit] = await tx.select().from(s.floor).where(and(eq(s.floor.buildingId, building!.id), eq(s.floor.label, label), isNull(s.floor.deletedAt)));
  if (hit) return hit.id;
  const level = floor.level ?? 0;
  const [f] = await tx.insert(s.floor).values({ orgId, buildingId: building!.id, level, label, sortOrder: level }).returning({ id: s.floor.id });
  return f!.id;
}

export type UnitUse = (typeof s.unitUse.enumValues)[number];

/** Adds a unit to a property (for example space the imported Excel did not list). */
export async function addUnit(
  tx: Tx,
  opts: { orgId: string; propertyId: string; code: string; area: number; useType?: UnitUse | null; lettable?: boolean; floorId?: string | null; floorLabel?: string | null; floorLevel?: number | null; from: string; ervPerSqm?: number | null; currency?: string },
): Promise<string> {
  const { orgId, propertyId } = opts;
  const code = opts.code.trim();
  if (!code) throw new Error("The unit needs a name.");
  if (!(opts.area > 0)) throw new Error("The area must be above zero.");
  const [property] = await tx.select().from(s.property).where(and(eq(s.property.id, propertyId), isNull(s.property.deletedAt)));
  if (!property) throw new Error("Property not found");
  if (await unitCodeTaken(tx, propertyId, code)) throw new Error(DUP);
  const floorId = await floorFor(tx, orgId, propertyId, { id: opts.floorId, label: opts.floorLabel, level: opts.floorLevel });
  const [pos] = await tx.execute<{ n: number }>(sql`select coalesce(max(position_index), -1)::int + 1 as n from unit where floor_id = ${floorId}::uuid and deleted_at is null`).then((r) => r.rows);
  try {
    return await tx.transaction(async (sp) => {
      const [u] = await sp.insert(s.unit).values({
        orgId, propertyId, floorId, code, useType: opts.useType ?? USE_BY_TYPE[property.type] ?? "other", lettable: opts.lettable ?? true, positionIndex: pos?.n ?? 0,
      }).returning({ id: s.unit.id });
      await sp.insert(s.unitArea).values({ orgId, unitId: u!.id, glaSqm: money(opts.area), validFrom: opts.from });
      if (opts.ervPerSqm != null && opts.ervPerSqm > 0)
        await sp.insert(s.marketRent).values({ orgId, propertyId, unitId: u!.id, ervPerSqmMonth: money(opts.ervPerSqm), currency: opts.currency ?? "EUR", validFrom: opts.from, source: "manual" });
      return u!.id;
    });
  } catch (e) {
    throw isDup(e) ? new Error(DUP) : e;
  }
}

/**
 * Splits a unit in two from a date: the unit keeps its name and `keepArea`; a new unit `newCode`
 * gets `newArea` (by default the rest) and starts empty. A lease on the unit carries on with the
 * smaller area, and with a new rent if one is given. Areas, leases and rents before the date stay
 * as they were.
 */
export async function splitUnit(
  tx: Tx,
  opts: { orgId: string; unitId: string; from: string; keepArea: number; newCode: string; newArea?: number | null; newRent?: number | null; asOf: string },
): Promise<{ newUnitId: string; leaseChanged: boolean }> {
  const { orgId, unitId, from } = opts;
  const [u] = await tx.select().from(s.unit).where(and(eq(s.unit.id, unitId), isNull(s.unit.deletedAt)));
  if (!u) throw new Error("Unit not found");
  const [cur] = await tx.select().from(s.unitArea).where(and(eq(s.unitArea.unitId, unitId), isNull(s.unitArea.validTo), isNull(s.unitArea.deletedAt)));
  const total = Number(cur?.glaSqm ?? 0);
  if (!(opts.keepArea > 0)) throw new Error("Enter the area that stays in this unit.");
  const newArea = opts.newArea ?? total - opts.keepArea;
  if (!(newArea > 0)) throw new Error(`The new unit needs an area. This unit has ${total} sqm; keep less than that.`);
  if (!opts.newCode.trim() || (await unitCodeTaken(tx, u.propertyId, opts.newCode))) throw new Error("Give the new unit a name no other unit in this property has.");
  // Units after this one on the floor move one place to the right, so the new part sits beside it.
  await tx.execute(sql`update unit set position_index = position_index + 1 where floor_id = ${u.floorId}::uuid and position_index > ${u.positionIndex} and deleted_at is null`);
  let newUnitId: string;
  try {
    newUnitId = await tx.transaction(async (sp) => {
      const [n] = await sp.insert(s.unit).values({ orgId, propertyId: u.propertyId, floorId: u.floorId, code: opts.newCode.trim(), useType: u.useType, lettable: u.lettable, positionIndex: u.positionIndex + 1 }).returning({ id: s.unit.id });
      await sp.insert(s.unitArea).values({ orgId, unitId: n!.id, glaSqm: money(newArea), validFrom: from });
      return n!.id;
    });
  } catch (e) {
    throw isDup(e) ? new Error(DUP) : e;
  }
  await setUnitArea(tx, orgId, unitId, opts.keepArea, from);
  const [erv] = await tx.select().from(s.marketRent).where(and(eq(s.marketRent.unitId, unitId), isNull(s.marketRent.deletedAt))).orderBy(sql`${s.marketRent.validFrom} desc`).limit(1);
  if (erv) await tx.insert(s.marketRent).values({ orgId, propertyId: u.propertyId, unitId: newUnitId, ervPerSqmMonth: erv.ervPerSqmMonth, currency: erv.currency, validFrom: from, source: "manual" });
  // Leases on the unit on or after the date take the smaller area.
  const leases = await tx.execute<{ lease_id: string }>(sql`
    select distinct v.lease_id from lease_unit lu join lease_version v on v.id = lu.lease_version_id and v.deleted_at is null
    join lease l on l.id = v.lease_id and l.deleted_at is null
    where lu.unit_id = ${unitId}::uuid and lu.deleted_at is null and lu.to_date >= ${from}::date`).then((r) => r.rows);
  for (const l of leases) await amendLease(tx, { orgId, leaseId: l.lease_id, from, rent: opts.newRent ?? null, asOf: opts.asOf, areas: { [unitId]: opts.keepArea } });
  return { newUnitId, leaseChanged: leases.length > 0 };
}

/** Removes a unit that was never let. A unit with lease history is kept: mark it as not lettable instead. */
export async function removeUnit(tx: Tx, unitId: string) {
  const [used] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from lease_unit where unit_id = ${unitId}::uuid and deleted_at is null`).then((r) => r.rows);
  if ((used?.n ?? 0) > 0) throw new Error('This unit has lease history, so it is kept. Untick "Can be let" to take it out of occupancy instead.');
  const now = new Date();
  await tx.update(s.unitArea).set({ deletedAt: now }).where(eq(s.unitArea.unitId, unitId));
  await tx.update(s.marketRent).set({ deletedAt: now }).where(eq(s.marketRent.unitId, unitId));
  await tx.update(s.unit).set({ deletedAt: now }).where(eq(s.unit.id, unitId));
}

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
        const [lease] = await sp.select().from(s.lease).where(and(eq(s.lease.reference, reference), isNull(s.lease.deletedAt)));
        // No start date in the file: the lease is treated as running since the first day of the
        // import month, so that month's rent is expected in full.
        const from = row.start ?? `${asOf.slice(0, 7)}-01`;
        if (!lease) {
          const [l] = await sp.insert(s.lease).values({
            orgId, tenantId, legalEntityId: property.legalEntityId, reference,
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
        if (endSame && termsSame) {
          if (vatSame) {
            result.unchanged += 1;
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
        message: /lease_unit_no_overlap/.test(msg + cause) ? "This unit is already let to another tenant for an overlapping period" : cause || msg,
      });
    }
  }
  return result;
}

/**
 * Creates the expected rent and service-charge charges for one month, for every lease
 * in force on its first day. Idempotent: a charge that exists is left alone.
 * VAT: the lease's own rate, else 0 for residential and the organization default for commercial.
 */
export async function ensureCharges(tx: Tx, orgId: string, month: string): Promise<number> {
  const first = `${month.slice(0, 7)}-01`;
  const r = await tx.execute(sql`
    with active as (
      select l.id as lease_id, lu.unit_id, l.contract_currency as ccy, l.payment_terms_days as terms,
             coalesce(l.vat_pct, case when l.type = 'residential' then 0 else (select o.commercial_vat_pct from organization o limit 1) end) as vat,
             lu.area_sqm / nullif(sum(lu.area_sqm) over (partition by lu.lease_version_id), 0) as share,
             (select rs.amount_per_month from rent_step rs
               where rs.lease_version_id = lu.lease_version_id and rs.from_date <= ${first}::date
                 and (rs.to_date is null or rs.to_date >= ${first}::date) and rs.deleted_at is null
               order by rs.from_date desc limit 1) as rent,
             (select sct.amount_per_month from service_charge_term sct
               where sct.lease_version_id = lu.lease_version_id and sct.method = 'fixed' and sct.deleted_at is null limit 1) as sc
      from lease_unit lu
      join lease_version v on v.id = lu.lease_version_id
      join lease l on l.id = v.lease_id
      where lu.from_date <= ${first}::date and lu.to_date >= ${first}::date
        and lu.deleted_at is null and l.deleted_at is null and l.status = 'active'
    ), wanted as (
      select lease_id, unit_id, ccy, terms, vat, 'rent'::charge_type as type, round(rent * share, 2) as amount from active where rent > 0
      union all
      select lease_id, unit_id, ccy, terms, vat, 'service_charge'::charge_type, round(sc * share, 2) from active where sc > 0
    )
    insert into charge (org_id, source, external_id, lease_id, unit_id, type, period_from, period_to, due_date, net_amount, vat_amount, currency)
    select ${orgId}::uuid, 'api', 'auto:' || lease_id || ':' || unit_id || ':' || ${month.slice(0, 7)} || ':' || type,
           lease_id, unit_id, type, ${first}::date, (${first}::date + interval '1 month' - interval '1 day')::date,
           ${first}::date + least(terms, 27), amount, round(amount * vat / 100, 2), ccy
    from wanted w
    where not exists (
      select 1 from charge c
      where c.lease_id = w.lease_id and c.type = w.type and c.period_from = ${first}::date
        and (c.unit_id = w.unit_id or c.unit_id is null) and c.deleted_at is null)
    on conflict on constraint charge_source_external_uq do nothing`);
  // Charges generated earlier for this month that nobody has paid yet follow a VAT change.
  await tx.execute(sql`
    update charge c
    set vat_amount = round(c.net_amount * coalesce(l.vat_pct, case when l.type = 'residential' then 0 else (select o.commercial_vat_pct from organization o limit 1) end) / 100, 2)
    from lease l
    where l.id = c.lease_id and c.source = 'api' and c.external_id like 'auto:%' and c.period_from = ${first}::date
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
  opts: { orgId: string; leaseId: string; from: string; end?: string | null; rent?: number | null; asOf: string },
): Promise<{ versionNo: number }> {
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
  const reason = !rentChanged && end > lease.endDate ? "extension" : "amendment";
  let versionId = cur.id;
  let versionNo = cur.versionNo;
  const start = cur.effectiveFrom >= from ? cur.effectiveFrom : from;
  if (cur.effectiveFrom >= from) {
    // The current version starts on or after the change: correct it in place.
    await tx.update(s.leaseVersion).set({ endDate: end }).where(eq(s.leaseVersion.id, cur.id));
    await tx.update(s.leaseUnit).set({ toDate: end }).where(and(eq(s.leaseUnit.leaseVersionId, cur.id), isNull(s.leaseUnit.deletedAt)));
    await tx.update(s.rentStep).set({ deletedAt: new Date() }).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt)));
    await tx.insert(s.rentStep).values({ orgId, leaseVersionId: cur.id, fromDate: start, toDate: end, amountPerMonth: money(rent), currency, kind: rentChanged ? "stepped" : "base" });
    await tx.update(s.lease).set({ endDate: end, status: end < opts.asOf ? "ended" : "active" }).where(eq(s.lease.id, leaseId));
    return { versionNo };
  } else {
    const cut = addDays(from, -1);
    await tx.update(s.leaseUnit).set({ toDate: cut }).where(and(eq(s.leaseUnit.leaseVersionId, cur.id), isNull(s.leaseUnit.deletedAt), sql`${s.leaseUnit.toDate} >= ${from}`));
    await tx.update(s.rentStep).set({ toDate: cut }).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt), sql`(${s.rentStep.toDate} is null or ${s.rentStep.toDate} >= ${from})`));
    await tx.update(s.rentStep).set({ deletedAt: new Date() }).where(and(eq(s.rentStep.leaseVersionId, cur.id), isNull(s.rentStep.deletedAt), sql`${s.rentStep.fromDate} > ${cut}`));
    const [v] = await tx.insert(s.leaseVersion).values({ orgId, leaseId, versionNo: cur.versionNo + 1, effectiveFrom: from, endDate: end, reason }).returning({ id: s.leaseVersion.id });
    versionId = v!.id;
    versionNo = cur.versionNo + 1;
  }
  for (const lu of lus) await tx.insert(s.leaseUnit).values({ orgId, leaseVersionId: versionId, unitId: lu.unitId, areaSqm: lu.areaSqm, fromDate: start, toDate: end });
  await tx.insert(s.rentStep).values({ orgId, leaseVersionId: versionId, fromDate: start, toDate: end, amountPerMonth: money(rent), currency, kind: rentChanged ? "stepped" : "base" });
  for (const sc of scs) await tx.insert(s.serviceChargeTerm).values({ orgId, leaseVersionId: versionId, method: sc.method, amountPerMonth: sc.amountPerMonth, currency: sc.currency });
  await tx.update(s.lease).set({ endDate: end, status: end < opts.asOf ? "ended" : "active" }).where(eq(s.lease.id, leaseId));
  return { versionNo };
}

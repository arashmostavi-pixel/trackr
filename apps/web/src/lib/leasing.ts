import { schema, type Tx } from "@trackr/db";
import { today } from "@trackr/domain";
import { amendLease, ensureCharges } from "@trackr/importer";
import { and, eq, isNull, sql } from "drizzle-orm";

export const RENEWAL_STAGES = ["none", "contacted", "negotiating", "heads_of_terms", "signed", "lost"] as const;
export type RenewalStage = (typeof RENEWAL_STAGES)[number];

/** Records where a lease renewal stands: the one place every page reads it from. */
export async function writeRenewalStage(tx: Tx, orgId: string, leaseId: string, stage: RenewalStage) {
  const where = and(eq(schema.leasingActivity.leaseId, leaseId), eq(schema.leasingActivity.kind, "renewal"), isNull(schema.leasingActivity.deletedAt));
  const [hit] = await tx.select().from(schema.leasingActivity).where(where);
  if (hit) await tx.update(schema.leasingActivity).set({ stage, updatedOn: today() }).where(eq(schema.leasingActivity.id, hit.id));
  else await tx.insert(schema.leasingActivity).values({ orgId, leaseId, kind: "renewal", stage, updatedOn: today() });
}

/** The lease number people see. Names Nerva made for its own matching during an import stay hidden. */
export const leaseNumber = (reference: string | null | undefined) => (reference && !/^(imp|auto):/.test(reference) ? reference : null);


/** The day a tenant may next leave early, or null. */
export async function openBreak(tx: Tx, leaseId: string): Promise<string | null> {
  const r = await tx.execute<{ d: string | null }>(sql`
    select min(o.exercise_date)::text as d from lease_option o join lease_version v on v.id = o.lease_version_id
    where v.lease_id = ${leaseId}::uuid and o.kind = 'break' and o.party in ('tenant', 'mutual') and o.status = 'open' and o.deleted_at is null and o.exercise_date > ${today()}::date`);
  return r.rows[0]?.d ?? null;
}

/**
 * Records new terms: end date, rent, the tenant's break option, or any of them together. `breakOn`
 * undefined leaves the break as it is, null removes it. The renewal is then over: its stage
 * starts again for the next time the lease comes to an end.
 */
export async function recordLeaseTerms(tx: Tx, o: { orgId: string; leaseId: string; from: string; end: string | null; rent: number | null; breakOn?: string | null; ro: boolean }) {
  const [lease] = await tx.select().from(schema.lease).where(and(eq(schema.lease.id, o.leaseId), isNull(schema.lease.deletedAt)));
  if (!lease) throw new Error(o.ro ? "Contractul nu există." : "Lease not found");
  const end = o.end ?? lease.endDate;
  const was = await openBreak(tx, o.leaseId);
  const moves = o.breakOn !== undefined && o.breakOn !== was;
  if (moves && o.breakOn && (o.breakOn <= today() || o.breakOn >= end)) throw new Error(o.ro ? "Data rezilierii trebuie să fie după azi și înainte de sfârșitul contractului." : "The break date must fall after today and before the lease ends.");
  // Ending before the change date: the change applies from the new end date.
  if (o.end || o.rent != null) await amendLease(tx, { orgId: o.orgId, leaseId: o.leaseId, from: end < o.from ? end : o.from, end: o.end, rent: o.rent, asOf: today() });
  if (moves) {
    await tx.execute(sql`update lease_option set status = 'lapsed' where kind = 'break' and party in ('tenant', 'mutual') and status = 'open' and deleted_at is null and exercise_date > ${today()}::date
      and lease_version_id in (select id from lease_version where lease_id = ${o.leaseId}::uuid)`);
    if (o.breakOn) {
      const [v] = await tx.select({ id: schema.leaseVersion.id }).from(schema.leaseVersion).where(and(eq(schema.leaseVersion.leaseId, o.leaseId), isNull(schema.leaseVersion.deletedAt))).orderBy(sql`${schema.leaseVersion.versionNo} desc`).limit(1);
      await tx.insert(schema.leaseOption).values({ orgId: o.orgId, leaseVersionId: v!.id, kind: "break", party: "tenant", exerciseDate: o.breakOn });
    }
  }
  if (end > lease.endDate || (moves && (!o.breakOn || o.breakOn > (was ?? "")))) await writeRenewalStage(tx, o.orgId, o.leaseId, "none");
  // Rent charges for this month follow the new terms.
  await ensureCharges(tx, o.orgId, today().slice(0, 7));
}

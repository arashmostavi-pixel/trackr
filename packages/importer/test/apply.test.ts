import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, databaseUrl, schema, withOrg } from "@trackr/db";
import { amendLease, applyRentRoll, type RentRollRow } from "../src";

describe("changing a lease in the app", () => {
  const { db, pool } = createDb(databaseUrl("app"));
  const ctx = { orgId: randomUUID(), userId: randomUUID() };
  afterAll(() => pool.end());
  const run = <T,>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(db, ctx, fn);
  const n = async (q: ReturnType<typeof sql>) => Number((await run((tx) => tx.execute<{ n: number }>(q))).rows[0]!.n);
  const rentOn = (d: string) => n(sql`select rs.amount_per_month::float8 n from rent_step rs join lease_version v on v.id = rs.lease_version_id
    where rs.deleted_at is null and rs.from_date <= ${d}::date and (rs.to_date is null or rs.to_date >= ${d}::date)`);

  it("extends, changes rent from a date and ends early, keeping history", async () => {
    const leaseId = await run(async (tx) => {
      await tx.insert(schema.appUser).values({ id: ctx.userId, email: `${ctx.userId}@example.test`, name: "Amend" });
      await tx.insert(schema.organization).values({ id: ctx.orgId, name: "Amend test" });
      const [p] = await tx.insert(schema.property).values({ orgId: ctx.orgId, name: "P", type: "office" }).returning();
      const row: RentRollRow = { rowNo: 1, tenantName: "Alfa SRL", taxId: null, naturalPerson: false, unitCode: "U1", area: 100, rent: 1000, serviceCharge: 200, currency: "EUR", start: "2025-01-01", end: "2027-12-31", vatPct: null, comment: null };
      await applyRentRoll(tx, { orgId: ctx.orgId, propertyId: p!.id, rows: [row], asOf: "2026-01-10" });
      const [l] = await tx.select().from(schema.lease);
      return l!.id;
    });
    await run((tx) => amendLease(tx, { orgId: ctx.orgId, leaseId, from: "2026-12-01", end: "2030-12-31", asOf: "2026-12-09" }));
    expect(await rentOn("2029-06-01")).toBe(1000);
    await run((tx) => amendLease(tx, { orgId: ctx.orgId, leaseId, from: "2027-01-01", rent: 1200, asOf: "2026-12-09" }));
    expect([await rentOn("2026-12-15"), await rentOn("2027-02-01")]).toEqual([1000, 1200]);
    expect(await n(sql`select count(*)::int n from lease_version`)).toBe(3);
    expect(await n(sql`select count(*)::int n from service_charge_term where deleted_at is null`)).toBe(3);
    // Ending early: the lease stops at the new date and the unit is free after it.
    await run((tx) => amendLease(tx, { orgId: ctx.orgId, leaseId, from: "2027-01-01", end: "2028-06-30", asOf: "2026-12-09" }));
    expect(await n(sql`select count(*)::int n from lease where end_date = '2028-06-30'`)).toBe(1);
    expect(await n(sql`select count(*)::int n from lease_unit where deleted_at is null and to_date > '2028-06-30'`)).toBe(0);
    expect(await rentOn("2027-03-01")).toBe(1200);
    await expect(run((tx) => amendLease(tx, { orgId: ctx.orgId, leaseId, from: "2027-01-01", end: "2026-01-01", asOf: "2026-12-09" }))).rejects.toThrow(/end date/);
  });
});

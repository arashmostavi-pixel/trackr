import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, databaseUrl, schema, withOrg } from "@trackr/db";
import { addUnit, amendLease, applyRentRoll, removeUnit, type RentRollRow, splitUnit } from "../src";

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

  it("splits a let unit: the tenant keeps part at a new rent, the rest is a new empty unit that can be let to someone else", async () => {
    const o = { orgId: randomUUID() };
    const c2 = { orgId: o.orgId, userId: ctx.userId };
    const run2 = <T,>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(db, c2, fn);
    const row = (tenant: string, unit: string, area: number, rent: number, start: string): RentRollRow => ({ rowNo: 1, tenantName: tenant, taxId: null, naturalPerson: false, unitCode: unit, area, rent, serviceCharge: 0, currency: "EUR", start, end: "2029-12-31", vatPct: null, comment: null });
    const { propertyId, unitId } = await run2(async (tx) => {
      await tx.insert(schema.organization).values({ id: o.orgId, name: "Split test" });
      const [p] = await tx.insert(schema.property).values({ orgId: o.orgId, name: "Split P", type: "office" }).returning();
      await applyRentRoll(tx, { orgId: o.orgId, propertyId: p!.id, rows: [row("Beta SRL", "B1", 400, 4000, "2025-01-01")], asOf: "2026-01-10" });
      const [u] = await tx.select().from(schema.unit);
      return { propertyId: p!.id, unitId: u!.id };
    });
    const res = await run2((tx) => splitUnit(tx, { orgId: o.orgId, unitId, from: "2027-01-01", keepArea: 250, newCode: "B1-b", newRent: 2600, asOf: "2026-12-11" }));
    expect(res.leaseChanged).toBe(true);
    const q = <T extends Record<string, unknown>>(s: ReturnType<typeof sql>) => run2(async (tx) => (await tx.execute<T>(s)).rows);
    const areaOn = async (code: string, d: string) => Number((await q<{ a: number }>(sql`select ua.gla_sqm::float8 a from unit_area ua join unit u on u.id = ua.unit_id
      where u.code = ${code} and ua.deleted_at is null and ua.valid_from <= ${d}::date and (ua.valid_to is null or ua.valid_to >= ${d}::date)`))[0]?.a ?? 0);
    expect([await areaOn("B1", "2026-12-15"), await areaOn("B1", "2027-02-01"), await areaOn("B1-b", "2027-02-01"), await areaOn("B1-b", "2026-12-15")]).toEqual([400, 250, 150, 0]);
    const leased = await q<{ area: number; rent: number }>(sql`select lu.area_sqm::float8 area, rs.amount_per_month::float8 rent from lease_unit lu
      join rent_step rs on rs.lease_version_id = lu.lease_version_id and rs.deleted_at is null
      where lu.deleted_at is null and lu.from_date <= '2027-02-01' and lu.to_date >= '2027-02-01'`);
    expect(leased).toEqual([{ area: 250, rent: 2600 }]);
    // The new part is let to another tenant through the same path an import uses.
    const let2 = await run2((tx) => applyRentRoll(tx, { orgId: o.orgId, propertyId, rows: [row("Gama SRL", "B1-b", 150, 1500, "2027-01-01")], asOf: "2026-12-11" }));
    expect(let2).toMatchObject({ created: 1, failed: [] });
    // Re-import of the original unit with a new tenant while Beta still holds it: refused, Beta's lease untouched.
    const clash = await run2((tx) => applyRentRoll(tx, { orgId: o.orgId, propertyId, rows: [row("Delta SRL", "B1", 250, 2000, "2027-03-01")], asOf: "2026-12-11" }));
    expect(clash.failed[0]!.message).toMatch(/already let/);
    expect((await q<{ n: number }>(sql`select count(*)::int n from lease l join tenant t on t.id = l.tenant_id where t.name = 'Beta SRL'`))[0]!.n).toBe(1);
    // A new tenant after Beta's lease ends gets its own lease; Beta's stays with Beta.
    await run2(async (tx) => {
      const [b] = await tx.execute<{ id: string }>(sql`select l.id from lease l join tenant t on t.id = l.tenant_id where t.name = 'Beta SRL'`).then((r) => r.rows);
      await amendLease(tx, { orgId: o.orgId, leaseId: b!.id, from: "2027-01-01", end: "2027-06-30", asOf: "2026-12-11" });
    });
    const after = await run2((tx) => applyRentRoll(tx, { orgId: o.orgId, propertyId, rows: [row("Delta SRL", "B1", 250, 2000, "2027-07-01")], asOf: "2026-12-11" }));
    expect(after).toMatchObject({ created: 1, updated: 0, failed: [] });
    const owners = await q<{ name: string; end_date: string }>(sql`select t.name, l.end_date::text from lease l join tenant t on t.id = l.tenant_id order by t.name`);
    expect(owners).toEqual([{ name: "Beta SRL", end_date: "2027-06-30" }, { name: "Delta SRL", end_date: "2029-12-31" }, { name: "Gama SRL", end_date: "2029-12-31" }]);
  });

  it("adds a unit missing from the Excel, refuses a duplicate name, and removes only units never let", async () => {
    const o = { orgId: randomUUID() };
    const run3 = <T,>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(db, { orgId: o.orgId, userId: ctx.userId }, fn);
    const propertyId = await run3(async (tx) => {
      await tx.insert(schema.organization).values({ id: o.orgId, name: "Add test" });
      const [p] = await tx.insert(schema.property).values({ orgId: o.orgId, name: "Add P", type: "retail" }).returning();
      return p!.id;
    });
    const id = await run3((tx) => addUnit(tx, { orgId: o.orgId, propertyId, code: "S-07", area: 85.5, floorLabel: "Etaj 1", floorLevel: 1, from: "2026-12-11", ervPerSqm: 18 }));
    const [u] = await run3((tx) => tx.select().from(schema.unit));
    expect(u).toMatchObject({ id, code: "S-07", useType: "retail", lettable: true });
    await expect(run3((tx) => addUnit(tx, { orgId: o.orgId, propertyId, code: "s-07", area: 10, from: "2026-12-11" }))).rejects.toThrow(/already has that name/);
    await expect(run3((tx) => addUnit(tx, { orgId: o.orgId, propertyId, code: "S-08", area: 0, from: "2026-12-11" }))).rejects.toThrow(/above zero/);
    await run3((tx) => removeUnit(tx, id));
    expect(await run3((tx) => tx.execute(sql`select count(*)::int n from unit where deleted_at is null`).then((r) => r.rows[0]))).toEqual({ n: 0 });
  });
});

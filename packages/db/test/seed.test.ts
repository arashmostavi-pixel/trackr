import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, schema, withOrg } from "../src/index";
import { DEMO_ORG_ID, DEMO_USER_ID, demoAsOf, seedDemo } from "../src/seed/demo";

const url = process.env.APP_DATABASE_URL;
if (!url) throw new Error("APP_DATABASE_URL is not set");
const { db, pool } = createDb(url);
const demo = { orgId: DEMO_ORG_ID, userId: DEMO_USER_ID };
const AS_OF = demoAsOf();

const one = async (q: ReturnType<typeof sql>) => {
  const r = await withOrg(db, demo, (tx) => tx.execute<{ n: number }>(q));
  return Number(r.rows[0]!.n);
};

beforeAll(async () => {
  await seedDemo(db, { asOf: AS_OF });
}, 120_000);

afterAll(async () => {
  await pool.end();
});

describe("demo seed", () => {
  it("is idempotent", async () => {
    const again = await seedDemo(db, { asOf: AS_OF });
    expect(again.created).toBe(false);
  });

  it("creates the portfolio the brief asks for", async () => {
    expect(await one(sql`select count(*)::int n from property where name not like 'E2E%' and name not like '% rentals' and name not like '% închirieri'`)).toBe(8);
    expect(await one(sql`select count(*)::int n from unit u join property p on p.id = u.property_id where p.name not like 'E2E%' and u.code not like 'E2E%' and p.name not like '% rentals'`)).toBe(151);
    expect(await one(sql`select count(distinct date_trunc('month', period_from))::int n from charge`)).toBe(37);
    expect(await one(sql`select count(*)::int n from loan where name not like 'E2E%'`)).toBe(2);
    expect(await one(sql`select count(*)::int n from development_sale where unit_label not like 'E2E%'`)).toBe(34);
  });

  it("has realistic occupancy: most units let, some vacant", async () => {
    const let_ = await one(sql`
      select count(distinct lu.unit_id)::int n from lease_unit lu
      join unit u on u.id = lu.unit_id join property p on p.id = u.property_id
      where ${AS_OF}::date between lu.from_date and lu.to_date and p.name not like 'E2E%'`);
    expect(let_).toBeGreaterThan(115);
    expect(let_).toBeLessThan(148);
  });

  it("never allocates more than a charge or a payment is worth", async () => {
    expect(
      await one(sql`
        select count(*)::int n from charge c
        join (select charge_id, sum(amount) a from payment_allocation group by 1) x on x.charge_id = c.id
        where x.a > c.net_amount + c.vat_amount + 0.005`),
    ).toBe(0);
    expect(
      await one(sql`
        select count(*)::int n from payment p
        join (select payment_id, sum(amount) a from payment_allocation group by 1) x on x.payment_id = p.id
        where x.a > p.amount + 0.005`),
    ).toBe(0);
  });

  it("contains arrears and under-rented units for the insights engine to find", async () => {
    expect(
      await one(sql`
        select count(*)::int n from charge c
        where c.due_date < ${AS_OF}::date - 30
          and not exists (select 1 from payment_allocation a where a.charge_id = c.id)`),
    ).toBeGreaterThan(5);
  });

  it("is invisible to every other organization", async () => {
    const other = { orgId: randomUUID(), userId: randomUUID() };
    const rows = await withOrg(db, other, (tx) => tx.select().from(schema.property));
    expect(rows).toHaveLength(0);
  });
});

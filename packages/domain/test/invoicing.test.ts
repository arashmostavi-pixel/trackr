import { createDb, databaseUrl, type Db, schema, type Tx, withOrg } from "@trackr/db";
import { DEMO_ORG_ID } from "@trackr/db/seed";
import { ensureCharges, missingCharges } from "@trackr/importer";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDataset } from "../src/loader";
import { invoicePaid } from "../src/jobs/bank";
import { chargesFollowInvoice, createStorno, issueInvoice, prepareDrafts } from "../src/jobs/efactura";

let db: Db;
let close: () => Promise<void>;
beforeAll(() => { const c = createDb(databaseUrl("app")); db = c.db; close = () => c.pool.end(); });
afterAll(() => close());

class Undo extends Error {}
/** Runs against the demo organization and puts everything back. */
async function trial(fn: (tx: Tx) => Promise<void>) {
  await withOrg(db, { orgId: DEMO_ORG_ID }, async (tx) => { await fn(tx); throw new Undo(); }).catch((e) => { if (!(e instanceof Undo)) throw e; });
}
const chargesOf = (tx: Tx, ids: string[]) => tx.execute<{ id: string; due: string; own: string | null; [k: string]: unknown }>(sql`select id, due_date::text as due, lease_due_date::text as own from charge where id = any(${`{${ids.join(",")}}`}::uuid[]) order by id`).then((r) => r.rows);

describe("an invoice and its charges", () => {
  it("drafts change nothing; an issued invoice is unpaid and moves its charges' due date from its own date on", async () => {
    await trial(async (tx) => {
      const [m] = (await tx.execute<{ m: string; [k: string]: unknown }>(sql`select to_char(max(period_from), 'YYYY-MM') as m from charge where deleted_at is null`)).rows;
      const issue = `${m!.m}-23`;
      await tx.execute(sql`insert into fx_rate (rate_date, currency, ron_per_unit) values (${issue}::date, 'EUR', 5) on conflict do nothing`).catch(() => undefined);
      const r = await prepareDrafts(tx, DEMO_ORG_ID, null, m!.m, issue);
      expect(r.created).toBeGreaterThan(50);
      const drafts = await tx.select().from(schema.einvoice).where(eq(schema.einvoice.status, "draft"));
      // One whose charges nobody has touched.
      // A draft changes nothing: every charge keeps the date in its lease.
      expect((await chargesOf(tx, drafts.flatMap((d) => d.chargeIds))).every((c) => c.own == null)).toBe(true);
      const eve = `${m!.m}-22`;
      const open = async (day: string) => (await loadDataset(tx, day)).openCharges.sort((a, b) => a.chargeId.localeCompare(b.chargeId));
      const before = await open(eve);
      const lateOn = async (day: string, ids: string[]) => (await loadDataset(tx, day)).openCharges.filter((c) => ids.includes(c.chargeId)).length;
      let picked: (typeof drafts)[number] | undefined;
      for (const d of drafts) {
        const [n] = (await tx.execute<{ n: number; [k: string]: unknown }>(sql`select count(*)::int as n from payment_allocation where charge_id = any(${`{${d.chargeIds.join(",")}}`}::uuid[]) and deleted_at is null`)).rows;
        if (n!.n === 0) { const x = await issueInvoice(tx, DEMO_ORG_ID, d.id, undefined, issue); if (x.ok) { picked = d; break; } }
      }
      expect(picked).toBeDefined();
      expect((await invoicePaid(tx, [picked!.id])).get(picked!.id)).toBe(0);
      const after = await chargesOf(tx, picked!.chargeIds);
      expect(after.every((c) => c.due === picked!.dueDate && c.own != null && c.own < c.due)).toBe(true);
      // The invoice counts from its own date: the days before it keep their figures.
      expect(await open(eve)).toEqual(before);
      expect(await lateOn(issue, picked!.chargeIds)).toBe(0);
      // Numbers and dates run in the same order, and a date written in the past changes no past report.
      const other = drafts.find((d) => d.id !== picked!.id && d.legalEntityId === picked!.legalEntityId)!;
      expect(await issueInvoice(tx, DEMO_ORG_ID, other.id, eve, issue)).toMatchObject({ ok: false, issues: [{ rule: "order" }] });
      await tx.update(schema.einvoice).set({ issueDate: eve }).where(eq(schema.einvoice.id, picked!.id));
      expect(await open(eve)).toEqual(before);
      const st = await createStorno(tx, DEMO_ORG_ID, null, picked!.id, issue);
      expect((await issueInvoice(tx, DEMO_ORG_ID, st, undefined, issue)).ok).toBe(true);
      const back = await chargesOf(tx, picked!.chargeIds);
      expect(back.map((c) => c.due)).toEqual(after.map((c) => c.own));
      expect(back.every((c) => c.own == null)).toBe(true);
    });
  });
  it("moving a due date twice still remembers the lease's own", async () => {
    await trial(async (tx) => {
      const [c] = (await tx.execute<{ id: string; due: string; [k: string]: unknown }>(sql`select id, due_date::text as due from charge where deleted_at is null limit 1`)).rows;
      await chargesFollowInvoice(tx, [c!.id], "2030-01-10");
      await chargesFollowInvoice(tx, [c!.id], "2030-02-10");
      expect((await chargesOf(tx, [c!.id]))[0]).toMatchObject({ due: "2030-02-10", own: c!.due });
      await chargesFollowInvoice(tx, [c!.id], null);
      expect((await chargesOf(tx, [c!.id]))[0]).toMatchObject({ due: c!.due, own: null });
    });
  });
});

describe("the month's charges", () => {
  it("says how many are missing, prepares them once, and charges a part month by the day", async () => {
    await trial(async (tx) => {
      const [m] = (await tx.execute<{ m: string; f: string; [k: string]: unknown }>(sql`select to_char(max(period_from) + interval '1 month', 'YYYY-MM') as m, (max(period_from) + interval '1 month')::date::text as f from charge where deleted_at is null`)).rows;
      // A lease in force on the first: end it on the 10th.
      const [l] = (await tx.execute<{ lease: string; unit: string; rent: number; days: number; [k: string]: unknown }>(sql`
        select l.id as lease, lu.unit_id as unit, (select rs.amount_per_month::float8 from rent_step rs where rs.lease_version_id = v.id and rs.deleted_at is null and rs.from_date <= ${m!.f}::date order by rs.from_date desc limit 1) as rent,
               extract(day from ${m!.f}::date + interval '1 month' - interval '1 day')::int as days
        from lease l join lease_version v on v.lease_id = l.id join lease_unit lu on lu.lease_version_id = v.id
        where l.status = 'active' and lu.from_date <= ${m!.f}::date and lu.to_date > ${m!.f}::date + 60 and l.end_date = lu.to_date
          and (select count(*) from lease_unit x where x.lease_version_id = v.id) = 1 limit 1`)).rows;
      await tx.execute(sql`update lease_unit set to_date = ${m!.f}::date + 9 where unit_id = ${l!.unit}::uuid and to_date > ${m!.f}::date`);
      await tx.execute(sql`update lease set end_date = ${m!.f}::date + 9 where id = ${l!.lease}::uuid`);
      const before = await missingCharges(tx, m!.m);
      expect(before.charges).toBeGreaterThan(100);
      expect(await ensureCharges(tx, DEMO_ORG_ID, m!.m)).toBe(before.charges);
      expect((await missingCharges(tx, m!.m)).charges).toBe(0);
      expect(await ensureCharges(tx, DEMO_ORG_ID, m!.m)).toBe(0);
      const [c] = (await tx.execute<{ net: number; to: string; [k: string]: unknown }>(sql`select net_amount::float8 as net, period_to::text as to from charge where lease_id = ${l!.lease}::uuid and type = 'rent' and period_from = ${m!.f}::date and deleted_at is null`)).rows;
      expect(c!.net).toBeCloseTo((l!.rent * 10) / l!.days, 1);
      expect(c!.to.slice(8)).toBe("10");
    });
  });
});

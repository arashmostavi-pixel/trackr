/** End to end on the demo portfolio: loader, dashboard, insights, snapshots, and the 5,000-unit budget. */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withOrg } from "@trackr/db";
import { DEMO_ORG_ID, DEMO_USER_ID, demoAsOf, seedDemo } from "@trackr/db/seed";
import {
  computeDashboard, type Dashboard, type Dataset, forwardMonths, loadDataset, parseBnrXml, refreshOrganization, RULES, runNightly,
  resolveParams, runInsights, trailingMonths, unitViews,
} from "../src/index";

const url = process.env.APP_DATABASE_URL;
if (!url) throw new Error("APP_DATABASE_URL is not set");
const { db, pool } = createDb(url);
const demo = { orgId: DEMO_ORG_ID, userId: DEMO_USER_ID };
const AS_OF = demoAsOf();

let ds: Dataset;
let dash: Dashboard;

beforeAll(async () => {
  await seedDemo(db, { asOf: AS_OF });
  ds = await withOrg(db, demo, (tx) => loadDataset(tx, AS_OF));
  dash = computeDashboard(ds);
}, 120_000);

afterAll(async () => {
  await pool.end();
});

describe("dashboard on the demo portfolio", () => {
  it("agrees with direct SQL on the basics", async () => {
    const r = await withOrg(db, demo, (tx) =>
      tx.execute<{ let_gla: number; gla: number; rent: number }>(sql`
        select (select sum(ua.gla_sqm)::float8 from unit u join unit_area ua on ua.unit_id = u.id) as gla,
               (select sum(lu.area_sqm)::float8 from lease_unit lu
                 where ${AS_OF}::date between lu.from_date and lu.to_date) as let_gla,
               (select sum(rs.amount_per_month)::float8 from lease_unit lu
                 join rent_step rs on rs.lease_version_id = lu.lease_version_id
                  and ${AS_OF}::date between rs.from_date and rs.to_date
                 where ${AS_OF}::date between lu.from_date and lu.to_date) as rent`),
    );
    const row = r.rows[0]!;
    expect(dash.portfolio.lettableGla).toBeCloseTo(row.gla, 2);
    expect(dash.portfolio.letGla).toBeCloseTo(row.let_gla, 2);
    expect(dash.portfolio.passingRent).toBeCloseTo(row.rent * 12, 2);
    expect(dash.portfolio.occPhysical).toBeCloseTo(row.let_gla / row.gla, 6);
  });

  it("produces plausible portfolio numbers", () => {
    const k = dash.portfolio;
    expect(k.propertyCount).toBeGreaterThanOrEqual(8);
    expect(k.gav).toBeGreaterThan(50_000_000);
    expect(k.occPhysical).toBeGreaterThan(0.8);
    expect(k.occEconomic).toBeLessThanOrEqual(1);
    expect(k.netYield).toBeGreaterThan(0.04);
    expect(k.netYield).toBeLessThan(0.1);
    expect(k.waultExpiry).toBeGreaterThan(0.5);
    expect(k.waultBreak!).toBeLessThanOrEqual(k.waultExpiry!);
    expect(k.collectionRate).toBeGreaterThan(0.9);
    expect(k.collectionRate).toBeLessThanOrEqual(1);
    expect(k.ltv).toBeGreaterThan(0.3);
    expect(k.ltv).toBeLessThan(0.65);
    expect(k.dscr).toBeGreaterThan(1);
    expect(k.arrears.total).toBeGreaterThan(0);
  });

  it("property figures add up to the portfolio", () => {
    const sum = (f: (k: Dashboard["portfolio"]) => number) => dash.properties.reduce((a, p) => a + f(p.kpis), 0);
    expect(sum((k) => k.passingRent)).toBeCloseTo(dash.portfolio.passingRent, 2);
    expect(sum((k) => k.noiTtm)).toBeCloseTo(dash.portfolio.noiTtm, 2);
    expect(sum((k) => k.arrears.total)).toBeCloseTo(dash.portfolio.arrears.total, 2);
    expect(sum((k) => k.gav ?? 0)).toBeCloseTo(dash.portfolio.gav!, 2);
  });

  it("leaves the development out of occupancy but keeps it in value", () => {
    const dev = dash.properties.find((p) => p.type === "development")!;
    expect(dev.kpis.units).toBe(0);
    expect(dev.kpis.occPhysical).toBeNull();
    expect(dev.kpis.gav).toBeGreaterThan(0);
  });

  it("has 36 months of P&L, 12 months of forward cash flow and a full expiry profile", () => {
    expect(dash.pnl).toHaveLength(36);
    expect(dash.pnl.at(-1)!.month).toBe(trailingMonths(AS_OF, 1)[0]);
    expect(dash.pnl.every((p) => p.noi > 0)).toBe(true);
    expect(dash.cashFlow).toHaveLength(12);
    expect(dash.cashFlow[0]!.month).toBe(forwardMonths(AS_OF, 1)[0]);
    // No renewals are assumed, so contracted rent can only fall over the year.
    expect(dash.cashFlow.at(-1)!.rent).toBeLessThan(dash.cashFlow[0]!.rent);
    expect(dash.expiryProfile.reduce((a, b) => a + b.expiryPct, 0)).toBeCloseTo(1, 6);
    expect(dash.topTenants).toHaveLength(10);
    expect(dash.covenants).toHaveLength(4);
  });

  it("classifies every unit for the stacking plan", () => {
    const views = unitViews(ds);
    expect(views.length).toBeGreaterThanOrEqual(151);
    const count = (s: string) => views.filter((v) => v.status === s).length;
    expect(count("vacant")).toBe(dash.portfolio.vacantUnits);
    expect(count("under_rented")).toBeGreaterThan(0);
    expect(count("expiring")).toBeGreaterThan(0);
    expect(count("arrears")).toBeGreaterThan(0);
  });
});

describe("insights engine", () => {
  it("finds every kind of issue seeded into the demo data, ranked by impact", () => {
    const findings = runInsights(ds, [], dash);
    const keys = new Set(findings.map((f) => f.ruleKey));
    for (const k of ["lease_expiring", "under_rented", "long_vacant", "payment_worsening", "covenant_headroom"]) {
      expect(keys.has(k), k).toBe(true);
    }
    const unpinned = findings.filter((f) => !f.pinned).map((f) => f.impactPerYear ?? 0);
    expect(unpinned).toEqual([...unpinned].sort((a, b) => b - a));
    expect(findings[0]!.pinned).toBe(true);
    expect(findings.every((f) => f.impactPerYear == null || f.impactPerYear >= 0)).toBe(true);
  });

  it("respects per-organization thresholds and switches", () => {
    const base = runInsights(ds, [], dash).filter((f) => f.ruleKey === "under_rented").length;
    const strict = runInsights(ds, [{ ruleKey: "under_rented", enabled: true, params: { thresholdPct: 5 } }], dash);
    expect(strict.filter((f) => f.ruleKey === "under_rented").length).toBeGreaterThan(base);
    const off = runInsights(ds, [{ ruleKey: "under_rented", enabled: false, params: {} }], dash);
    expect(off.some((f) => f.ruleKey === "under_rented")).toBe(false);
  });

  it("falls back to the default when a stored threshold is invalid", () => {
    const rule = RULES.find((r) => r.key === "under_rented")!;
    expect(resolveParams(rule, { thresholdPct: "abc" })).toEqual({ thresholdPct: 15 });
    expect(resolveParams(rule, { thresholdPct: 9999 })).toEqual({ thresholdPct: 15 });
    expect(resolveParams(rule, { thresholdPct: 25 })).toEqual({ thresholdPct: 25 });
  });

  it("stores snapshots and findings, and keeps a dismissed finding dismissed", async () => {
    const first = await refreshOrganization(db, DEMO_ORG_ID, AS_OF);
    expect(first.snapshots).toBeGreaterThan(200);
    expect(first.total).toBeGreaterThan(10);

    await withOrg(db, demo, (tx) =>
      tx.execute(sql`update insight_finding set status = 'dismissed'
                     where id = (select id from insight_finding where rule_key = 'under_rented' order by id limit 1)`),
    );
    const second = await refreshOrganization(db, DEMO_ORG_ID, AS_OF);
    expect(second.opened).toBe(0);
    const r = await withOrg(db, demo, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from insight_finding where status = 'dismissed'`),
    );
    expect(r.rows[0]!.n).toBeGreaterThanOrEqual(1);
  });
});

describe("organizations that record no payments", () => {
  it("show no collection or arrears figures and raise no payment findings, instead of calling everyone late", () => {
    const quiet: Dataset = { ...ds, tracksPayments: false, openCharges: [], payStats: [] };
    const d = computeDashboard(quiet);
    expect(d.portfolio.collectionRate).toBeNull();
    expect(d.portfolio.dso).toBeNull();
    expect(d.portfolio.arrears.total).toBe(0);
    expect(unitViews(quiet).some((u) => u.status === "arrears")).toBe(false);
    expect(runInsights(quiet, [], d).some((f) => f.ruleKey === "payment_worsening")).toBe(false);
    // Everything that does not depend on payments is unchanged.
    expect(d.portfolio.passingRent).toBe(dash.portfolio.passingRent);
    expect(d.portfolio.noiTtm).toBe(dash.portfolio.noiTtm);
  });
});

describe("nightly job", () => {
  it("refreshes every organization and reports failures without stopping", async () => {
    const out = await runNightly(db, AS_OF);
    expect(out.errors).toEqual([]);
    expect(out.results.some((r) => r.orgId === DEMO_ORG_ID && r.snapshots > 200)).toBe(true);
    // The demo data already has this month's charges, so the job adds none for it.
    expect(out.results.find((r) => r.orgId === DEMO_ORG_ID)!.charges).toBe(0);
  });
});

describe("BNR feed parser", () => {
  it("reads rates and applies multipliers, with or without a namespace prefix", () => {
    const xml = `<?xml version="1.0"?><DataSet xmlns="http://www.bnr.ro/xsd"><Body><Subject>Reference rates</Subject>
      <Cube date="2026-05-29"><Rate currency="EUR">5.0460</Rate><Rate currency="HUF" multiplier="100">1.2760</Rate>
      <Rate currency="USD">4.3521</Rate></Cube></Body></DataSet>`;
    expect(parseBnrXml(xml)).toEqual([
      { rateDate: "2026-05-29", currency: "EUR", ronPerUnit: 5.046 },
      { rateDate: "2026-05-29", currency: "HUF", ronPerUnit: 0.01276 },
      { rateDate: "2026-05-29", currency: "USD", ronPerUnit: 4.3521 },
    ]);
    expect(parseBnrXml(xml.replaceAll("<Cube", "<ns:Cube").replaceAll("</Cube", "</ns:Cube"))).toHaveLength(3);
    expect(parseBnrXml("<html>maintenance</html>")).toEqual([]);
  });
});

describe("performance", () => {
  it("computes a 5,000-unit dashboard and its insights well inside the 2-second budget", () => {
    // Scale the demo dataset 34x in memory (151 units -> 5,134), keeping every relationship intact.
    const copies = 34;
    const big: Dataset = { ...ds, properties: [], units: [], leases: [], openCharges: [], income: [], expenses: [], billing: [], payStats: [], budgets: [], capex: [], loans: [] };
    for (let i = 0; i < copies; i++) {
      const s = (id: string) => `${id}#${i}`;
      big.properties.push(...ds.properties.map((p) => ({ ...p, id: s(p.id) })));
      big.units.push(...ds.units.map((u) => ({ ...u, id: s(u.id), propertyId: s(u.propertyId) })));
      big.leases.push(...ds.leases.map((l) => ({ ...l, leaseId: s(l.leaseId), unitId: s(l.unitId), propertyId: s(l.propertyId), tenantId: s(l.tenantId), tenantGroupId: s(l.tenantGroupId) })));
      big.openCharges.push(...ds.openCharges.map((c) => ({ ...c, chargeId: s(c.chargeId), leaseId: s(c.leaseId), propertyId: s(c.propertyId), tenantId: s(c.tenantId) })));
      big.income.push(...ds.income.map((x) => ({ ...x, propertyId: s(x.propertyId) })));
      big.expenses.push(...ds.expenses.map((x) => ({ ...x, propertyId: s(x.propertyId) })));
      big.billing.push(...ds.billing.map((x) => ({ ...x, propertyId: s(x.propertyId) })));
      big.payStats.push(...ds.payStats.map((x) => ({ ...x, tenantId: s(x.tenantId), propertyId: s(x.propertyId) })));
      big.budgets.push(...ds.budgets.map((x) => ({ ...x, propertyId: s(x.propertyId) })));
      big.loans.push(...ds.loans.map((l) => ({ ...l, id: s(l.id), propertyIds: l.propertyIds.map(s) })));
    }
    expect(big.units.length).toBeGreaterThan(5000);
    const t0 = performance.now();
    const d = computeDashboard(big);
    const findings = runInsights(big, [], d);
    const ms = performance.now() - t0;
    expect(d.portfolio.units).toBeGreaterThan(5000);
    expect(findings.length).toBeGreaterThan(100);
    expect(ms).toBeLessThan(2000);
  });
});

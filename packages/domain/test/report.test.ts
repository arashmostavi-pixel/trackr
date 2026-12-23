/** Worked examples for the ranked to-do list, the data checks and the monthly report. */
import { describe, expect, it } from "vitest";
import { dataChecks, dataCompleteness } from "../src/data-checks";
import { trailingMonths } from "../src/dates";
import { computeDashboard } from "../src/compute";
import { groupFindings, urgencyCounts, urgencyOf } from "../src/insights/priority";
import type { Finding } from "../src/insights/types";
import { monthlyReport, reportMonth } from "../src/report";
import type { Dataset } from "../src/types";

const asOf = "2026-12-15";

/**
 * One office building worth 10,000,000, valued 30 June 2026, with three 1,000 sqm units.
 * U1: T1 pays 30,000 a month to 31 Mar 2027. U2: T2 pays 20,000 a month to 2031, break 30 Sep 2027.
 * U3: empty, no market rent. 12 months of 50,000 rent and 10,000 costs; budget NOI 45,000 a month for 2026.
 * T1 owes one 30,000 charge due 1 Sep 2026 (105 days late).
 */
function dataset(): Dataset {
  const months = trailingMonths(asOf, 24);
  const unit = (id: string, pos: number, erv: number | null) => ({ id, propertyId: "P1", floorId: "F1", floorLevel: 0, floorLabel: "Ground", code: id, useType: "office", lettable: true, positionIndex: pos, gla: 1000, ervPerSqm: erv, vacantSince: id === "U3" ? "2025-06-01" : null });
  const lease = (id: string, unitId: string, tenant: string, rent: number, end: string, breakDate: string | null) => ({
    leaseId: id, reference: id, unitId, propertyId: "P1", tenantId: tenant, tenantName: tenant, tenantGroupId: tenant, sector: "J", leaseType: "commercial",
    start: "2024-01-01", end, breakDate, area: 1000, passingRent: rent, contractedRent: rent, serviceCharge: 0, renewalStage: null,
  });
  return {
    asOf, currency: "EUR", tracksPayments: true,
    properties: [{ id: "P1", name: "Office A", type: "office", status: "operating", city: "București", value: 10_000_000, valueDate: "2026-06-30", valueIsFallback: false, totalCost: 8_000_000 }],
    units: [unit("U1", 0, 25), unit("U2", 1, 25), unit("U3", 2, null)],
    leases: [lease("LA", "U1", "T1", 30_000, "2027-03-31", null), lease("LB", "U2", "T2", 20_000, "2031-12-31", "2027-09-30")],
    openCharges: [{ chargeId: "c1", leaseId: "LA", propertyId: "P1", tenantId: "T1", dueDate: "2026-09-01", gross: 30_000, paid: 0 }],
    income: months.map((month) => ({ propertyId: "P1", month, line: "rental_income" as const, amount: 50_000 })),
    expenses: months.map((month) => ({ propertyId: "P1", month, line: "maintenance" as const, amount: 10_000, recoverable: false })),
    billing: months.map((month) => ({ propertyId: "P1", month, billed: 50_000, collected: 47_500 })),
    payStats: [],
    budgets: months.filter((x) => x.startsWith("2026")).flatMap((month) => [
      { propertyId: "P1", month, line: "rental_income" as const, amount: 55_000 },
      { propertyId: "P1", month, line: "maintenance" as const, amount: 10_000 },
    ]),
    loans: [], capex: [],
  };
}

const f = (ruleKey: string, impact: number | null, evidence: Finding["evidence"], propertyId: string | null = "P1", extra: Partial<Finding> = {}): Finding => ({
  ruleKey, ruleVersion: 1, entityType: "unit", entityId: `${ruleKey}-${impact}-${JSON.stringify(evidence)}`, propertyId, impactPerYear: impact,
  impactClass: ["lease_expiring", "payment_worsening", "covenant_headroom"].includes(ruleKey) ? "risk" : "opportunity", subject: "x", evidence, ...extra,
});

describe("urgency", () => {
  it("a covenant with 6% headroom is 'now'; with 14% it is 'soon'", () => {
    expect(urgencyOf(f("covenant_headroom", null, { headroom: 0.06 }), asOf).urgency).toBe("now");
    expect(urgencyOf(f("covenant_headroom", null, { headroom: 0.14 }), asOf).urgency).toBe("soon");
  });
  it("a lease ending in 106 days is 'now', in 289 days 'soon', in 2 years 'later'", () => {
    expect(urgencyOf(f("lease_expiring", 1, { endsOn: "2027-03-31" }), asOf).urgency).toBe("now");
    expect(urgencyOf(f("lease_expiring", 1, { endsOn: "2027-09-30" }), asOf).urgency).toBe("soon");
    expect(urgencyOf(f("lease_expiring", 1, { endsOn: "2028-12-31" }), asOf).urgency).toBe("later");
  });
  it("an apartment lease ending in 45 days is 'soon', in 106 days 'later'", () => {
    expect(urgencyOf(f("lease_expiring", 1, { endsOn: "2027-01-29", residential: 1 }), asOf).urgency).toBe("soon");
    expect(urgencyOf(f("lease_expiring", 1, { endsOn: "2027-03-31", residential: 1 }), asOf).urgency).toBe("later");
  });
  it("unpaid months, or arrears of a quarter of a year's rent, are 'now'; slower payment alone is 'soon'", () => {
    expect(urgencyOf(f("payment_worsening", 1, { unpaidMonths: 2, arrears: 1, annualRent: 100 }), asOf).urgency).toBe("now");
    expect(urgencyOf(f("payment_worsening", 1, { unpaidMonths: 0, arrears: 30, annualRent: 100 }), asOf).urgency).toBe("now");
    expect(urgencyOf(f("payment_worsening", 1, { unpaidMonths: 0, arrears: 10, annualRent: 100 }), asOf).urgency).toBe("soon");
  });
  it("benchmarks against peers have no deadline", () => {
    expect(urgencyOf(f("opex_above_peers", 50_000, {}), asOf).urgency).toBe("later");
  });
});

describe("grouping", () => {
  const list = [
    f("long_vacant", 70_000, { unit: "A" }),
    f("long_vacant", 60_000, { unit: "B" }),
    f("long_vacant", 50_000, { unit: "C" }, "P2"),
    f("opex_above_peers", 900_000, {}),
    f("lease_expiring", 120_000, { endsOn: "2027-02-01" }),
    f("covenant_headroom", null, { headroom: 0.08 }, null, { pinned: true }),
  ];
  const groups = groupFindings(list, asOf);

  it("bundles the same rule on the same property: two vacant units at P1 are one group of 130,000", () => {
    const g = groups.find((x) => x.key === "long_vacant|P1|soon")!;
    expect(g.findings).toHaveLength(2);
    expect(g.impactPerYear).toBe(130_000);
    expect(groups).toHaveLength(5);
  });
  it("keeps urgencies apart, so the words over a group are true for each line", () => {
    const g = groupFindings([f("lease_expiring", 1, { endsOn: "2027-02-01" }), f("lease_expiring", 2, { endsOn: "2027-11-01" })], asOf);
    expect(g.map((x) => [x.urgency, x.findings.length])).toEqual([["now", 1], ["soon", 1]]);
  });
  it("never adds a debt owed once to money a year", () => {
    const c = urgencyCounts(groupFindings([f("lease_expiring", 100, { endsOn: "2027-02-01" }), f("payment_worsening", 7, { unpaidMonths: 3 })], asOf));
    expect(c.now).toMatchObject({ impact: 100, owed: 7 });
  });
  it("ranks by urgency before money: the 900,000 cost benchmark comes last", () => {
    expect(groups.map((g) => g.ruleKey)).toEqual(["covenant_headroom", "lease_expiring", "long_vacant", "long_vacant", "opex_above_peers"]);
  });
  it("counts each band", () => {
    const c = urgencyCounts(groups);
    expect(c.now.groups).toBe(2);
    expect(c.soon.findings).toBe(3);
    expect(c.later.impact).toBe(900_000);
  });
});

describe("data checks", () => {
  it("flags the unit with no market rent only: valuation 168 days old, costs every month, a 2026 budget", () => {
    const ds = dataset();
    const c = dataChecks(ds);
    expect(c.map((x) => x.key)).toEqual(["erv_missing"]);
    expect(c[0]!.n).toBe(1);
    expect(dataCompleteness(ds, c)).toEqual({ clean: 0, total: 1 });
  });
  it("a valuation from 1 Oct 2025 (440 days) is stale; no costs for 3 months and no budget are gaps", () => {
    const ds = dataset();
    ds.properties[0]!.valueDate = "2025-10-01";
    ds.expenses = ds.expenses.filter((e) => e.month < "2026-09");
    ds.budgets = [];
    const keys = dataChecks(ds).map((x) => x.key);
    expect(keys).toEqual(["valuation_old", "costs_missing", "budget_missing", "erv_missing"]);
    const costs = dataChecks(ds).find((x) => x.key === "costs_missing")!;
    expect(costs.n).toBe(3);
    expect(costs.since).toBe("2026-08-01");
  });
});

describe("monthly report", () => {
  const ds = dataset();
  const r = monthlyReport(ds, computeDashboard(ds));
  it("covers November for a 15 December report, year to date January to November", () => {
    expect(reportMonth(asOf)).toBe("2026-11");
    expect(r.ytdMonths).toHaveLength(11);
  });
  it("NOI 40,000 a month against a budget of 45,000; 440,000 year to date against 495,000", () => {
    expect(r.portfolio.month).toEqual({ noi: 40_000, budget: 45_000 });
    expect(r.portfolio.ytd).toEqual({ noi: 440_000, budget: 495_000 });
    expect(r.portfolio.ttm.prior).toBe(480_000);
  });
  it("puts T1's lease end (Mar 2027) in Q1 2027 at 360,000 of 600,000 rent, and T2's break in Q3 2027", () => {
    const q1 = r.expiries.find((q) => q.label === "Q1 2027")!;
    expect(q1.rent).toBe(360_000);
    expect(q1.pct).toBeCloseTo(0.6, 10);
    expect(r.expiries.find((q) => q.label === "Q3 2027")!.leases).toBe(1);
    expect(r.expiries[0]!.label).toBe("Q4 2026");
  });
  it("lists the lease ending within six months, and T1 as a debtor with 30,000 over 60 days", () => {
    expect(r.upcoming.map((u) => u.leaseId)).toEqual(["LA"]);
    expect(r.debtors).toEqual([{ tenantId: "T1", tenantName: "T1", propertyId: "P1", arrears: 30_000, over60: 30_000 }]);
    expect(r.collections.month).toEqual({ billed: 50_000, collected: 47_500 });
  });
});

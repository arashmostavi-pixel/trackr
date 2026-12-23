/** Worked examples for the analysis section. Every expected number is worked out in the comments. */
import { describe, expect, it } from "vitest";
import { trailingMonths } from "../src/dates";
import { debtAnalysis, liquidityForecast, NO_SHOCK, performanceAttribution, portfolioOptimization, riskFactors, runScenario, SCENARIO_PRESETS } from "../src/analysis";
import type { Dataset, LoanRow } from "../src/types";

const asOf = "2026-12-13";

/**
 * One office building worth 10,000,000 with three 1,000 sqm units and market rent of 25 a sqm a month.
 * U1: tenant T1, 30,000 a month, grade 2, ends 2030, deposit 90,000.
 * U2: tenant T2, 20,000 a month, grade 4, ends 2031 but can break on 30 June 2027, no deposit.
 * U3: empty since 1 June 2025.
 * 12 months of 50,000 rent and 10,000 costs: NOI 480,000.
 * Loan: 6,000,000 bullet at 5% floating, half hedged, interest 75,000 a quarter, ends 1 March 2028.
 * Covenants: LTV at most 65%, ICR at least 2.0.
 */
function dataset(): Dataset {
  const months = trailingMonths(asOf, 12);
  const loan: LoanRow = {
    id: "L1", name: "Loan 1", lender: "Bank", maturity: "2028-03-01", facility: 6_000_000, propertyIds: ["P1"],
    schedule: [
      ...["2026-03-01", "2026-06-01", "2026-09-01", "2026-12-01", "2027-03-01", "2027-06-01", "2027-09-01", "2027-12-01"].map((date) => ({ date, principal: 0, interest: 75_000, balance: 6_000_000 })),
      { date: "2028-03-01", principal: 6_000_000, interest: 75_000, balance: 0 },
    ],
    covenants: [{ id: "c1", kind: "ltv", operator: "max", threshold: 0.65 }, { id: "c2", kind: "icr", operator: "min", threshold: 2 }],
    currency: "EUR", rateType: "floating", rate: 0.05, hedgedShare: 0.5, hedgeKind: "swap", hedgeEndsOn: "2028-03-01", amortisation: "bullet",
  };
  const unit = (id: string, pos: number) => ({ id, propertyId: "P1", floorId: "F1", floorLevel: 0, floorLabel: "Ground", code: id, useType: "office", lettable: true, positionIndex: pos, gla: 1000, ervPerSqm: 25, vacantSince: id === "U3" ? "2025-06-01" : null });
  const lease = (id: string, unitId: string, tenant: string, rent: number, end: string, breakDate: string | null, grade: number, security: number) => ({
    leaseId: id, reference: id, unitId, propertyId: "P1", tenantId: tenant, tenantName: tenant, tenantGroupId: tenant, sector: "J", leaseType: "commercial",
    start: "2024-01-01", end, breakDate, area: 1000, passingRent: rent, contractedRent: rent, serviceCharge: 0, renewalStage: null,
    contractCurrency: "EUR", creditGrade: grade, security,
  });
  return {
    asOf, currency: "EUR", tracksPayments: true,
    properties: [{
      id: "P1", name: "Office A", type: "office", status: "operating", city: "București", value: 10_000_000, valueDate: "2026-06-30", valueIsFallback: false, totalCost: 8_000_000,
      capRate: 0.075, yearBuilt: 2008,
      risk: { epc: "E", energyKwhSqmYear: 210, seismic: "RsII", floodZone: false, sumInsured: 9_000_000, insuranceEndsOn: "2027-01-31", fireSafetyPermit: true },
    }],
    units: [unit("U1", 0), unit("U2", 1), unit("U3", 2)],
    leases: [lease("LA", "U1", "T1", 30_000, "2030-12-31", null, 2, 90_000), lease("LB", "U2", "T2", 20_000, "2031-12-31", "2027-06-30", 4, 0)],
    openCharges: [],
    income: months.map((month) => ({ propertyId: "P1", month, line: "rental_income" as const, amount: 50_000 })),
    expenses: months.map((month) => ({ propertyId: "P1", month, line: "maintenance" as const, amount: 10_000, recoverable: false })),
    billing: [], payStats: [], budgets: [], loans: [loan], capex: [],
  };
}


describe("scenarios", () => {
  const ds = dataset();
  it("no change: NOI 480,000, value 10,000,000, debt 6,000,000, LTV 60%, ICR 480,000 / 300,000 = 1.6x", () => {
    const r = runScenario(ds, undefined, NO_SHOCK);
    expect(r.base.noi).toBeCloseTo(480_000, 6);
    expect(r.stressed.value).toBeCloseTo(10_000_000, 4);
    expect(r.base.ltv).toBeCloseTo(0.6, 10);
    expect(r.base.icr).toBeCloseTo(1.6, 10);
    expect(r.base.equity).toBeCloseTo(4_000_000, 4);
  });
  it("rents 10% lower: NOI 540,000 - 120,000 = 420,000; value follows NOI: 10m x 420/480 = 8,750,000; LTV 68.6%, ICR 1.4x", () => {
    const r = runScenario(ds, undefined, { ...NO_SHOCK, rent: -0.1 });
    expect(r.stressed.noi).toBeCloseTo(420_000, 6);
    expect(r.stressed.value).toBeCloseTo(8_750_000, 4);
    expect(r.stressed.ltv).toBeCloseTo(6 / 8.75, 10);
    expect(r.stressed.icr).toBeCloseTo(1.4, 10);
    expect(r.loans[0]!.stressed.breaches).toBe(2);
  });
  it("yields 0.5 points higher: 10m x 7.5% / 8% = 9,375,000", () => {
    expect(runScenario(ds, undefined, { ...NO_SHOCK, yieldShift: 0.005 }).stressed.value).toBeCloseTo(9_375_000, 4);
  });
  it("rates 1 point higher on the 3,000,000 not hedged: interest 330,000", () => {
    expect(runScenario(ds, undefined, { ...NO_SHOCK, rate: 0.01 }).stressed.interest).toBeCloseTo(330_000, 6);
  });
  it("the largest tenant leaves: T1's 30,000 of 50,000 rent goes, NOI 240,000 - 120,000 = 120,000", () => {
    const r = runScenario(ds, undefined, { ...NO_SHOCK, topTenants: 1 });
    expect(r.lostTenants.map((t) => t.key)).toEqual(["T1"]);
    expect(r.stressed.noi).toBeCloseTo(120_000, 6);
  });
  it("every preset leaves value, debt and the tests computable", () => {
    for (const p of SCENARIO_PRESETS) {
      const r = runScenario(ds, undefined, p.shock);
      expect(Number.isFinite(r.stressed.value)).toBe(true);
      expect(r.stressed.debt).toBeGreaterThan(0);
    }
  });
});

describe("risk factors", () => {
  it("orders factors by the loss of equity on the bad side; the largest tenant leaving is worst", () => {
    const f = riskFactors(dataset());
    expect(f.rows[0]!.key).toBe("topTenants");
    expect(f.leverageMultiple).toBeCloseTo(2.5, 10);
    expect(f.exposures.rentByCurrency).toEqual([{ key: "EUR", label: "EUR", amount: 600_000, pct: 1 }]);
  });
});

describe("liquidity", () => {
  const ds = dataset();
  it("12 months from 1,000,000: 12 x (50,000 rent - 10,000 costs) - 4 x 75,000 interest = +180,000", () => {
    const r = liquidityForecast(ds, undefined, { openingCash: 1_000_000, minimumCash: 0, months: 12, refinance: true, collectionStress: 0, rateRise: 0 });
    expect(r.months).toHaveLength(12);
    expect(r.months[0]!.month).toBe("2027-01");
    expect(r.months.at(-1)!.cash).toBeCloseTo(1_180_000, 4);
    expect(r.firstBelowMinimum).toBeNull();
  });
  it("the 6,000,000 due in March 2028 is refinanced up to 480,000 / (1.75 x 6.5%); the rest comes from cash", () => {
    const r = liquidityForecast(ds, undefined, { openingCash: 1_000_000, minimumCash: 0, months: 24, refinance: true, collectionStress: 0, rateRise: 0 });
    const mar = r.months.find((x) => x.month === "2028-03")!;
    expect(mar.balloon).toBeCloseTo(6_000_000, 4);
    expect(mar.refinanced).toBeCloseTo(480_000 / (1.75 * 0.065), 2);
    expect(r.firstBelowMinimum).toBe("2028-03");
  });
});

describe("attribution", () => {
  it("value 9.5m to 10m with 100,000 spent: income 480,000 / 9,550,000, capital 400,000 / 9,550,000", () => {
    const ds = dataset();
    const prev = dataset();
    prev.asOf = "2025-12-13";
    prev.properties[0]!.value = 9_500_000;
    prev.properties[0]!.totalCost = 7_900_000;
    const a = performanceAttribution(ds, prev);
    expect(a.rows[0]!.incomeReturn).toBeCloseTo(480_000 / 9_550_000, 10);
    expect(a.rows[0]!.capitalReturn).toBeCloseTo(400_000 / 9_550_000, 10);
    expect(a.total.totalReturn).toBeCloseTo(880_000 / 9_550_000, 10);
    expect(a.rows[0]!.weight).toBe(1);
  });
});

describe("debt", () => {
  it("distance to breach: value can fall 1 - 6 / (0.65 x 10) = 7.7% before the LTV covenant fails; ICR already fails", () => {
    const d = debtAnalysis(dataset());
    const l = d.loans[0]!;
    const ltv = l.tests.find((t) => t.kind === "ltv")!;
    expect(ltv.valueFall).toBeCloseTo(1 - 6 / 6.5, 10);
    const icr = l.tests.find((t) => t.kind === "icr")!;
    expect(icr.headroom!).toBeLessThan(0);
    expect(icr.noiFall).toBeCloseTo(1 - (2 * 300_000) / 480_000, 10);
    const dscr = l.tests.find((t) => t.kind === "dscr")!;
    expect(dscr.source).toBe("limit");
    expect(l.interestUp.up2).toBeCloseTo(300_000 + 3_000_000 * 0.02, 6);
    expect(d.ladder).toEqual([{ year: "2027", scheduled: 0, final: 0 }, { year: "2028", scheduled: 0, final: 6_000_000 }]);
  });
});

describe("optimisation", () => {
  it("1,000,000 of spare cash repays the 5% loan: 50,000 a year less interest, LTV 50%", () => {
    const o = portfolioOptimization(dataset(), undefined, undefined, { repayCash: 1_000_000 });
    expect(o.repayment.steps).toEqual([{ loanId: "L1", name: "Loan 1", amount: 1_000_000, why: "rate", interestSaved: 50_000 }]);
    expect(o.repayment.after.ltv).toBeCloseTo(0.5, 10);
  });
  it("letting the empty 1,000 sqm at 25 a month adds 300,000 a year, worth 300,000 / 7.5% = 4,000,000", () => {
    const o = portfolioOptimization(dataset());
    const v = o.opportunities.find((x) => x.kind === "let_vacant")!;
    expect(v.yearly).toBe(300_000);
    expect(v.valueUplift).toBeCloseTo(4_000_000, 4);
  });
});

describe("selling a property", () => {
  it("measures LTV on the buildings that secure loans, the same as everywhere else", () => {
    const ds = dataset();
    const o = portfolioOptimization(ds);
    expect(o.today.ltv).toBeCloseTo(runScenario(ds, undefined, NO_SHOCK).base.ltv!, 10);
    const secured = new Set(ds.loans.flatMap((l) => l.propertyIds));
    for (const s of o.sales) if (!secured.has(s.id)) expect(s.after.ltv).toBeCloseTo(o.today.ltv!, 10);
  });
});

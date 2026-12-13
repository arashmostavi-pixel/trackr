/** Worked examples for the Risks tab. Every expected number is worked out by hand in the comments. */
import { describe, expect, it } from "vitest";
import { trailingMonths } from "../src/dates";
import { mergeRiskSettings } from "../src/risk-settings";
import { actionPlan, balanceAtMaturity, monthsText, riskProfile, STRESS_PRESETS, stressTest, unitRisk, unhedgedBalance } from "../src/risk-profile";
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

describe("risk profile", () => {
  const ds = dataset();
  const p = riskProfile(ds);
  it("leverage: LTV 6,000,000 / 10,000,000 = 60%, close to the limit; ICR 1.6x, close to the limit", () => {
    expect(p.values.ltv).toBeCloseTo(0.6, 10);
    expect(p.levels.ltv).toBe("warn");
    expect(p.values.icr).toBeCloseTo(1.6, 10);
    expect(p.levels.icr).toBe("warn");
    expect(p.debt.ltvBand).toBe("60");
  });
  it("debt yield: 480,000 / 6,000,000 = 8%, at the line, so close to the limit", () => {
    expect(p.values.debtYield).toBeCloseTo(0.08, 10);
    expect(p.levels.debtYield).toBe("warn");
  });
  it("break-even occupancy: (120,000 costs + 300,000 interest) / (600,000 rent + 300,000 market rent of the empty unit) = 46.7%", () => {
    expect(p.values.breakEven).toBeCloseTo(420_000 / 900_000, 10);
    expect(p.levels.breakEven).toBe("good");
  });
  it("refinancing: the whole 6,000,000 is due at maturity; a new loan at 6.5% and ICR 1.75 covers 480,000 / (1.75 x 0.065) = 4,219,780", () => {
    expect(balanceAtMaturity(ds.loans[0]!)).toBe(6_000_000);
    const l = p.debt.loans[0]!;
    expect(l.testRate).toBeCloseTo(0.065, 10);
    expect(l.maxNewLoan).toBeCloseTo(480_000 / (1.75 * 0.065), 4);
    expect(l.binding).toBe("icr");
    expect(l.equityNeeded).toBeCloseTo(6_000_000 - 480_000 / (1.75 * 0.065), 4);
    // the gap is known 15 months ahead: a target missed, not an emergency
    expect(p.levels.refiGap).toBe("warn");
    expect(p.values.due24).toBe(1);
    expect(p.levels.due24).toBe("warn");
  });
  it("rates: half of 6,000,000 floats unhedged; +2 points adds 60,000 interest, ICR 480,000 / 360,000 = 1.33x", () => {
    expect(unhedgedBalance(ds.loans[0]!, asOf)).toBe(3_000_000);
    expect(p.values.unhedged).toBeCloseTo(0.5, 10);
    expect(p.levels.unhedged).toBe("warn");
    expect(p.values.icrPlus200).toBeCloseTo(480_000 / 360_000, 10);
    expect(p.values.fxMismatch).toBe(0);
  });
  it("expected loss: T2's break in 6.5 months, office assumptions 65% renewal, 9 months empty, 3 rent-free, 15% letting cost", () => {
    const months = 199 / 30.4375; // 13 December 2026 to 30 June 2027
    const voidLoss = 0.35 * (12 - months) * 20_000; // only 5.5 of the 9 empty months fall within the next 12
    const letting = 0.35 * (0.15 * 25_000 * 12 + 3 * 25_000); // re-let at market rent of 25,000 a month
    const creditT2 = 0.04 * 12 * 20_000; // grade 4: 4% x (3 months unpaid + 9 empty) x rent, no deposit
    const creditT1 = 0.003 * (12 * 30_000 - 90_000); // grade 2: 0.3% x the same, less the 90,000 deposit
    expect(p.income.expected.void).toBeCloseTo(voidLoss, 4);
    expect(p.income.expected.letting).toBeCloseTo(letting, 4);
    expect(p.income.expected.credit).toBeCloseTo(creditT2 + creditT1, 4);
    expect(p.values.expectedLoss).toBeCloseTo((voidLoss + letting + creditT2 + creditT1) / 600_000, 10);
    // past the 5% target: a prompt to review, never red
    expect(p.levels.expectedLoss).toBe("warn");
    expect(p.income.atRisk.events).toBe(240_000);
    expect(p.values.weakTenants).toBeCloseTo(0.4, 10);
    expect(p.values.topTenant).toBeCloseTo(0.6, 10);
  });
  it("security: 90,000 held / 50,000 monthly rent = 1.8 months; T2's rent has none", () => {
    expect(p.values.securityMonths).toBeCloseTo(1.8, 10);
    expect(p.levels.securityMonths).toBe("warn");
    expect(p.income.noSecurityShare).toBeCloseTo(0.4, 10);
  });
  it("over-renting: U1 pays 30,000 against 25,000 market, 60,000 a year = 10% of rent", () => {
    expect(p.values.overRented).toBeCloseTo(0.1, 10);
    expect(p.levels.overRented).toBe("warn");
  });
  it("asset: one unit of three empty, and empty for more than a year", () => {
    expect(p.values.vacancy).toBeCloseTo(1 / 3, 10);
    expect(p.values.longVacancy).toBeCloseTo(1 / 3, 10);
    expect(p.levels.largestAsset).toBe("na");
  });
  it("yield +100 points: 10,000,000 x 7.5 / 8.5 = 8,823,529; LTV 68%", () => {
    const y = p.asset.yieldShift.find((s) => s.bp === 100)!;
    expect(y.value).toBeCloseTo(10_000_000 * 0.075 / 0.085, 2);
    expect(y.ltv).toBeCloseTo(6_000_000 / (10_000_000 * 0.075 / 0.085), 10);
  });
  it("physical: RsII, class E and insurance ending within 60 days are past target, not red", () => {
    expect(p.levels.seismic).toBe("warn");
    expect(p.levels.epc).toBe("warn");
    expect(p.levels.insurance).toBe("warn");
    expect(p.levels.flood).toBe("good");
  });
  it("RsI is red, an energy class F or G is only past target", () => {
    const d2 = dataset();
    d2.properties[0]!.risk = { ...d2.properties[0]!.risk!, seismic: "RsI", epc: "G" };
    const q = riskProfile(d2);
    expect(q.levels.seismic).toBe("bad");
    expect(q.levels.epc).toBe("warn");
  });
  it("a building from before 1978 with no survey counts as exposed", () => {
    const d2 = dataset();
    d2.properties[0]!.yearBuilt = 1965;
    d2.properties[0]!.risk = { ...d2.properties[0]!.risk!, seismic: null };
    expect(riskProfile(d2).levels.seismic).toBe("warn");
  });
  it("no risk data is 'no data', never green", () => {
    const d2 = dataset();
    d2.properties[0]!.risk = { epc: null, energyKwhSqmYear: null, seismic: null, floodZone: null, sumInsured: null, insuranceEndsOn: null, fireSafetyPermit: null };
    const q = riskProfile(d2);
    expect([q.levels.seismic, q.levels.epc, q.levels.insurance, q.levels.flood]).toEqual(["na", "na", "na", "na"]);
  });
});

describe("rules that do not apply", () => {
  it("one-year residential leases ending soon are not income at risk", () => {
    const d2 = dataset();
    for (const l of d2.leases) l.leaseType = "residential";
    const q = riskProfile(d2);
    expect(q.income.atRisk.events).toBe(0);
    // T2 is still graded 4, so its rent stays at risk for that reason
    expect(q.income.atRisk.weak).toBe(240_000);
    expect(q.values.waultBreak).toBeNull();
    expect(q.levels.waultBreak).toBe("good");
  });
  it("no debt means no debt risk: fine, not missing", () => {
    const d2 = dataset();
    d2.loans = [];
    const q = riskProfile(d2);
    expect(q.values.ltv).toBeNull();
    expect([q.levels.ltv, q.levels.refiGap, q.levels.unhedged]).toEqual(["good", "good", "good"]);
    expect(q.applies.debt).toBe(false);
  });
  it("a flood zone is past target, never red", () => {
    const d2 = dataset();
    d2.properties[0]!.risk = { ...d2.properties[0]!.risk!, floodZone: true };
    expect(riskProfile(d2).levels.flood).toBe("warn");
  });
  it("months are written out in both languages", () => {
    expect([1, 5, 24].map((n) => monthsText(n).en)).toEqual(["1 month", "5 months", "24 months"]);
    expect([1, 5, 24].map((n) => monthsText(n).ro)).toEqual(["1 lună", "5 luni", "24 de luni"]);
  });
});

describe("stress test", () => {
  it("moderate: NOI 480,000 - 10% of 600,000 rent - 5% of 120,000 costs = 414,000; value 8,500,000; both covenants breached", () => {
    const r = stressTest(dataset(), undefined, STRESS_PRESETS.moderate);
    expect(r.base.noi).toBe(480_000);
    expect(r.stressed.noi).toBeCloseTo(414_000, 6);
    expect(r.stressed.value).toBeCloseTo(8_500_000, 6);
    expect(r.stressed.ltv).toBeCloseTo(6 / 8.5, 10);
    // interest 300,000 + 3,000,000 unhedged x 1 point = 330,000
    expect(r.stressed.icr).toBeCloseTo(414_000 / 330_000, 10);
    expect(r.base.breaches).toBe(1);
    expect(r.stressed.breaches).toBe(2);
    // 6,000,000 - 65% x 8,500,000
    expect(r.stressed.equityToCure).toBeCloseTo(475_000, 4);
  });
});

describe("unit risk", () => {
  it("U2: break within 12 months, grade 4, no deposit", () => {
    const u = unitRisk(dataset(), "U2")!;
    expect(u.event).toBe("break");
    expect(u.shareOfProperty).toBeCloseTo(0.4, 10);
    expect(u.securityMonths).toBe(0);
    expect(u.notes.map((f) => f.level)).toEqual(["warn", "na"]);
    expect(u.plan?.status).toBe("now");
    expect(u.outlook?.chance).toBe(0.65);
  });
  it("U3: empty for 18 months, costing 25,000 of market rent a month", () => {
    const u = unitRisk(dataset(), "U3")!;
    expect(u.lease).toBeNull();
    expect(u.vacancyCostMonth).toBe(25_000);
    expect(u.notes[0]!.level).toBe("warn");
  });
});

describe("action plan", () => {
  it("a break 6.5 months away with no talks recorded is work to do now, not an alarm", () => {
    const ds = dataset();
    const plan = actionPlan(ds, riskProfile(ds));
    const lease = plan.find((i) => i.leaseId === "LB")!;
    expect(lease.status).toBe("now");
    expect(lease.severity).toBe("na");
    expect(lease.actBy).toBe("2026-06-30");
    expect(lease.next.en).toMatch(/Ask the tenant whether it plans to use the break/);
  });
  it("the recorded renewal stage moves the item: talks under way are on track, a tenant leaving needs a re-letting decision", () => {
    const ds = dataset();
    ds.leases[1]!.renewalStage = "negotiating";
    const p1 = riskProfile(ds);
    expect(actionPlan(ds, p1).find((i) => i.leaseId === "LB")!.status).toBe("on_track");
    expect(p1.income.outlooks.find((o) => o.leaseId === "LB")!.chance).toBe(0.75);
    ds.leases[1]!.renewalStage = "lost";
    const p2 = riskProfile(ds);
    const item = actionPlan(ds, p2).find((i) => i.leaseId === "LB")!;
    expect(item.status).toBe("decision");
    expect(item.severity).toBe("warn");
    expect(p2.income.expected.void).toBeGreaterThan(p1.income.expected.void);
  });
  it("the loan's refinancing is planned 12 months ahead, with the equity gap as the amount at stake", () => {
    const ds = dataset();
    const item = actionPlan(ds, riskProfile(ds)).find((i) => i.kind === "loan")!;
    expect(item.actBy).toBe("2027-03-01");
    expect(item.status).toBe("planned");
    expect(item.severity).toBe("warn");
    expect(item.impact).toBeCloseTo(6_000_000 - 480_000 / (1.75 * 0.065), 2);
  });
  it("an organization's own targets replace Trackr's", () => {
    const ds = dataset();
    const settings = mergeRiskSettings({ thresholds: { topTenant: { warn: 0.7 } }, leasing: { office: { renewal: 0.9 } } });
    const q = riskProfile(ds, undefined, { settings });
    expect(q.levels.topTenant).toBe("good");
    expect(q.income.outlooks.find((o) => o.leaseId === "LB")!.chance).toBe(0.9);
    expect(settings.leasing.office.downtime).toBe(9);
  });
});

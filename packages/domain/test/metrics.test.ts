/**
 * Worked examples. Each test is the documented definition applied to numbers small
 * enough to check by hand; METRICS.md refers to these.
 */
import { describe, expect, it } from "vitest";
import { addMonths, trailingMonths, yearsBetween } from "../src/dates";
import * as m from "../src/metrics";

const unit = (gla: number, rent: number | null, erv: number | null, lettable = true): m.OccUnit => ({
  gla, lettable, let: rent != null, passingRentMonth: rent ?? 0, ervMonth: erv,
});

describe("occupancy", () => {
  // Three lettable units: 100 sqm let at 1,000, 200 sqm let at 1,800, 100 sqm vacant with ERV 1,200.
  const units = [unit(100, 1000, 1100), unit(200, 1800, 2000), unit(100, null, 1200), unit(50, null, 400, false)];

  it("physical: let GLA / lettable GLA = 300 / 400 = 75%", () => {
    expect(m.physicalOccupancy(units)).toBeCloseTo(0.75, 10);
  });
  it("economic: passing / (passing + ERV of vacant) = 2,800 / 4,000 = 70%", () => {
    expect(m.economicOccupancy(units)).toBeCloseTo(0.7, 10);
    // An empty unit without a market rent is left out; alone, it leaves nothing to work with.
    const blind = { gla: 50, lettable: true, let: false, passingRentMonth: 0, ervMonth: null };
    expect(m.economicOccupancy([...units, blind])).toBeCloseTo(0.7, 10);
    expect(m.economicOccupancy([...units.filter((u) => u.let), blind])).toBeNull();
  });
  it("vacancy cost: ERV of vacant lettable units = 1,200 a month; non-lettable space is ignored", () => {
    expect(m.vacancyCostPerMonth(units)).toBe(1200);
  });
  it("is null, not zero, when there is no lettable area", () => {
    expect(m.physicalOccupancy([])).toBeNull();
  });
});

describe("reversion", () => {
  it("splits under- and over-rented: (1,100-1,000) and (2,000-1,800) under, (900-1,000) over, annualised", () => {
    const r = m.reversion([
      { passingRentMonth: 1000, ervMonth: 1100 },
      { passingRentMonth: 1800, ervMonth: 2000 },
      { passingRentMonth: 1000, ervMonth: 900 },
    ]);
    expect(r.underRented).toBe(3600); // (100 + 200) x 12
    expect(r.overRented).toBe(1200); // 100 x 12
    expect(r.net).toBe(2400);
    expect(r.netPct).toBeCloseTo(2400 / (3800 * 12), 10);
  });
});

describe("WAULT", () => {
  const asOf = "2026-01-01";
  const lines = [
    { rentMonth: 3000, end: addMonths(asOf, 24), breakDate: addMonths(asOf, 12) },
    { rentMonth: 1000, end: addMonths(asOf, 48), breakDate: null },
    { rentMonth: 1000, end: "2025-06-30", breakDate: null }, // expired, still in occupation
  ];
  const y = (months: number) => yearsBetween(asOf, addMonths(asOf, months));

  it("to expiry: (3,000 x 2y + 1,000 x 4y + 1,000 x 0) / 5,000 = 2.0 years", () => {
    expect(m.wault(lines, asOf, "expiry")).toBeCloseTo((3000 * y(24) + 1000 * y(48)) / 5000, 10);
    expect(m.wault(lines, asOf, "expiry")).toBeCloseTo(2.0, 2);
  });
  it("to break: the first lease counts 1 year, so (3,000 x 1 + 1,000 x 4) / 5,000 = 1.4 years", () => {
    expect(m.wault(lines, asOf, "break")).toBeCloseTo(1.4, 2);
  });
  it("expiry profile puts each lease in the year it ends and sums to 100%", () => {
    const p = m.expiryProfile(lines, asOf, "expiry");
    expect(p.map((b) => Math.round(b.pct * 100))).toEqual([20, 60, 0, 20, 0, 0]);
    expect(p.reduce((a, b) => a + b.pct, 0)).toBeCloseTo(1, 10);
  });
});

describe("concentration", () => {
  it("groups by tenant group and ranks by rent", () => {
    const s = m.shares([
      { key: "a", label: "A", rentMonth: 500 },
      { key: "b", label: "B", rentMonth: 300 },
      { key: "a", label: "A", rentMonth: 200 },
    ]);
    expect(s[0]).toMatchObject({ key: "a", rentAnnual: 8400, pct: 0.7 });
    expect(m.topNConcentration([{ key: "a", label: "A", rentMonth: 700 }, { key: "b", label: "B", rentMonth: 300 }], 1)).toBe(0.7);
  });
});

describe("collection", () => {
  it("rate = collected / billed = 9,000 / 10,000 = 90%", () => {
    expect(m.collectionRate([{ billed: 6000, collected: 6000 }, { billed: 4000, collected: 3000 }])).toBe(0.9);
  });
  it("arrears aging buckets the unpaid balance by days overdue", () => {
    const a = m.arrearsAging(
      [
        { dueDate: "2026-03-21", gross: 100, paid: 0 }, // 10 days
        { dueDate: "2026-02-14", gross: 200, paid: 50 }, // 45 days, 150 open
        { dueDate: "2026-01-15", gross: 300, paid: 0 }, // 75 days
        { dueDate: "2025-11-01", gross: 400, paid: 0 }, // 150 days
        { dueDate: "2026-04-10", gross: 500, paid: 0 }, // not yet due
        { dueDate: "2026-01-01", gross: 600, paid: 600 }, // settled
      ],
      "2026-03-31",
    );
    expect(a).toEqual({ d0_30: 100, d31_60: 150, d61_90: 300, d90plus: 400, total: 950 });
  });
  it("DSO = open receivables / billed in 90 days x 90 = 20,000 / 60,000 x 90 = 30 days", () => {
    expect(m.dso(20_000, 60_000)).toBe(30);
  });
});

describe("income, costs and yields", () => {
  // Rent 100,000; service charges billed 18,000; other 2,000; OPEX 30,000 of which 20,000 recoverable.
  const p = { rent: 100_000, serviceChargeIncome: 18_000, otherIncome: 2_000, opex: 30_000, recoverableOpex: 20_000 };

  it("NOI = 100,000 + 2,000 + 18,000 - 30,000 = 90,000", () => {
    expect(m.noi(p)).toBe(90_000);
  });
  it("OPEX ratio = 30,000 / 100,000 = 30%; recovery = 18,000 / 20,000 = 90%", () => {
    expect(m.opexRatio(p)).toBe(0.3);
    expect(m.serviceChargeRecovery(p)).toBe(0.9);
  });
  it("OPEX per sqm = 30,000 / 2,000 sqm = 15", () => {
    expect(m.opexPerSqm(30_000, 2_000)).toBe(15);
  });
  it("yields on a 1,500,000 valuation and 1,200,000 cost", () => {
    expect(m.grossYield(105_000, 1_500_000)).toBe(0.07);
    expect(m.netYield(105_000, 10_000, 1_500_000)).toBeCloseTo(0.063333, 5); // (105,000 - 10,000) / 1.5m
    expect(m.yieldOnCost(90_000, 1_200_000)).toBe(0.075);
  });
});

describe("debt", () => {
  it("LTV = 6m / 10m = 60%; DSCR = 900k / (300k + 300k) = 1.5; ICR = 900k / 300k = 3.0", () => {
    expect(m.ltv(6_000_000, 10_000_000)).toBe(0.6);
    expect(m.dscr(900_000, 300_000, 300_000)).toBe(1.5);
    expect(m.icr(900_000, 300_000)).toBe(3);
  });
  it("headroom is positive when safe, for both kinds of covenant", () => {
    expect(m.covenantHeadroom(0.54, 0.6, "max")).toBeCloseTo(0.1, 10); // LTV 54% against a 60% cap
    expect(m.covenantHeadroom(0.66, 0.6, "max")).toBeCloseTo(-0.1, 10); // breached
    expect(m.covenantHeadroom(1.5, 1.25, "min")).toBeCloseTo(0.2, 10); // DSCR 1.5 against a 1.25 floor
  });
  it("maturity ladder sums future principal by year", () => {
    const ladder = m.maturityLadder(
      [[{ date: "2025-12-31", principal: 10 }, { date: "2026-06-30", principal: 20 }, { date: "2027-06-30", principal: 70 }],
       [{ date: "2026-09-30", principal: 5 }]],
      "2026-01-01",
    );
    expect(ladder).toEqual([{ year: "2026", principal: 25 }, { year: "2027", principal: 70 }]);
  });
});

describe("periods", () => {
  it("trailing 12 months are the 12 full months before the as-of month", () => {
    const t = trailingMonths("2026-12-04", 12);
    expect(t[0]).toBe("2025-12");
    expect(t[11]).toBe("2026-11");
    expect(trailingMonths("2026-12-04", 12, 12)[11]).toBe("2025-11");
  });
  it("variance and change handle a zero base", () => {
    expect(m.variance(110, 100)).toEqual({ abs: 10, pct: 0.1 });
    expect(m.variance(5, 0).pct).toBeNull();
    expect(m.change(0.9, 0.8)?.abs).toBeCloseTo(0.1, 10);
    expect(m.change(null, 1)).toBeNull();
  });
});

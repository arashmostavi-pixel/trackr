import { describe, expect, it } from "vitest";
import { repriced, type SaleRow, salesSummary, stageDates } from "../src/sales";

const row = (id: string, stage: SaleRow["stage"], list: number, area: number | null, more: Partial<SaleRow> = {}): SaleRow => ({
  id, unitLabel: id, unitType: "apartment", stage, areaSqm: area, listPrice: list, agreedPrice: null, reservedOn: null, reservedUntil: null,
  preContractOn: null, signedOn: null, depositAmount: null, collected: 0, ...more,
});

describe("sales summary", () => {
  const asOf = "2026-12-09";
  const rows = [
    row("A1", "sold", 100_000, 50, { agreedPrice: 95_000, signedOn: "2026-10-01", collected: 95_000 }),
    row("A2", "pre_contract", 200_000, 80, { agreedPrice: 196_000, preContractOn: "2026-08-15", collected: 58_800 }),
    row("A3", "sold", 150_000, 60, { agreedPrice: 150_000, signedOn: "2025-01-10", collected: 150_000 }),
    row("A4", "reserved", 120_000, 60, { reservedOn: "2026-10-01", reservedUntil: "2026-11-30", depositAmount: 6_000, collected: 6_000 }),
    row("A5", "reserved", 110_000, 50, { reservedOn: "2026-10-20", reservedUntil: "2026-12-14", depositAmount: 8_000 }),
    row("A6", "available", 130_000, 65),
    row("A7", "withdrawn", 90_000, 45),
  ];
  const s = salesSummary(rows, asOf);

  it("counts stock and sales", () => {
    expect(s.byStage).toEqual({ available: 1, reserved: 2, pre_contract: 1, sold: 2, withdrawn: 1 });
    expect(s.stockUnits).toBe(3);
    expect(s.stockSqm).toBe(175);
    expect(s.stockValue).toBe(360_000);
    expect(s.soldValue).toBe(441_000); // agreed prices of sold and pre-contract units
    expect(s.soldShare).toBe(0.5); // 3 of 6 units for sale; the withdrawn one is out
    expect(s.grossDevelopmentValue).toBe(801_000);
  });

  it("works out prices per sqm and the discount from list", () => {
    expect(s.avgListPerSqm).toBeCloseTo(360_000 / 175);
    expect(s.avgSoldPerSqm).toBeCloseTo(441_000 / 190);
    expect(s.discount).toBeCloseTo(441_000 / 450_000 - 1); // -2%
  });

  it("measures pace over 6 months and months of stock left", () => {
    expect(s.pacePerMonth).toBeCloseTo(2 / 6); // A1 and A2; A3 was too long ago
    expect(s.monthsOfStock).toBeCloseTo(9);
    expect(s.toCollect).toBeCloseTo(441_000 - 95_000 - 58_800 - 150_000);
  });

  it("flags lapsed and soon-ending reservations and deposits above 5%", () => {
    expect(s.reservationsLapsed.map((r) => r.id)).toEqual(["A4"]);
    expect(s.reservationsExpiring.map((r) => r.id)).toEqual(["A5"]);
    expect(s.depositAboveCap.map((r) => r.id)).toEqual(["A5"]); // 8,000 > 5% of 110,000
  });

  it("handles an empty project", () => {
    const e = salesSummary([], asOf);
    expect(e).toMatchObject({ units: 0, soldShare: null, monthsOfStock: null, discount: null, avgListPerSqm: null });
  });
});

describe("stage changes", () => {
  const blank = { reservedOn: null, reservedUntil: null, preContractOn: null, signedOn: null };
  it("fills dates, keeps those already set, and clears them when back on the market", () => {
    expect(stageDates("reserved", blank, "2026-12-09")).toEqual({ reservedOn: "2026-12-09", reservedUntil: "2027-02-07", preContractOn: null, signedOn: null });
    expect(stageDates("sold", { ...blank, preContractOn: "2026-05-01" }, "2026-12-09")).toEqual({ ...blank, preContractOn: "2026-05-01", signedOn: "2026-12-09" });
    expect(stageDates("available", { reservedOn: "2026-01-01", reservedUntil: "2026-03-02", preContractOn: "2026-02-01", signedOn: null }, "2026-12-09")).toEqual(blank);
  });
  it("reprices to whole units", () => {
    expect(repriced(123_456, 3)).toBe(127_160);
    expect(repriced(100_000, -2.5)).toBe(97_500);
  });
});

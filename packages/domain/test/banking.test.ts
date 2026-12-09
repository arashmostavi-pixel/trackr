import { describe, expect, it } from "vitest";
import { bankFromIban, type BankTx, type Convert, isValidIban, nameTokens, type UnpaidCharge, proposeMatches } from "../src/banking";
import { allInRate, buildSchedule, paymentDates } from "../src/loan-schedule";

describe("loan schedule", () => {
  it("lists payment dates every period and ends on maturity", () => {
    expect(paymentDates("2027-03-15", "2028-03-15", 3)).toEqual(["2027-03-15", "2027-06-15", "2027-09-15", "2027-12-15", "2028-03-15"]);
    expect(paymentDates("2027-01-31", "2027-06-30", 1)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30"]);
  });

  it("linear: equal principal; interest on the falling balance; 1,000,000 at 6% over 4 quarters", () => {
    const s = buildSchedule({ amount: 1_000_000, ratePct: 6, firstPaymentDate: "2027-03-31", maturityDate: "2027-12-31", frequencyMonths: 3, type: "linear" });
    expect(s.map((l) => l.principal)).toEqual([250_000, 250_000, 250_000, 250_000]);
    expect(s.map((l) => l.interest)).toEqual([15_000, 11_250, 7_500, 3_750]); // balance x 6% x 3/12
    expect(s.at(-1)!.balance).toBe(0);
  });

  it("annuity: equal total payments; bullet: all principal at maturity", () => {
    const a = buildSchedule({ amount: 100_000, ratePct: 12, firstPaymentDate: "2027-01-31", maturityDate: "2027-12-31", frequencyMonths: 1, type: "annuity" });
    const totals = a.map((l) => Math.round(l.principal + l.interest));
    expect(new Set(totals.slice(0, -1)).size).toBe(1);
    expect(totals[0]).toBe(8885); // 100,000 x 1% / (1 - 1.01^-12)
    expect(Math.abs(totals.at(-1)! - totals[0]!)).toBeLessThanOrEqual(1);
    const b = buildSchedule({ amount: 500_000, ratePct: 5, firstPaymentDate: "2027-06-30", maturityDate: "2028-06-30", frequencyMonths: 6, type: "bullet" });
    expect(b.map((l) => l.principal)).toEqual([0, 0, 500_000]);
    expect(b.map((l) => l.interest)).toEqual([12_500, 12_500, 12_500]);
  });

  it("works out the all-in rate", () => {
    expect(allInRate({ rateType: "fixed", fixedRatePct: 5.5, marginPct: null, baseRatePct: null })).toBe(5.5);
    expect(allInRate({ rateType: "floating", fixedRatePct: null, marginPct: 2.75, baseRatePct: 2.1 })).toBeCloseTo(4.85);
    expect(allInRate({ rateType: "floating", fixedRatePct: null, marginPct: null, baseRatePct: 2 })).toBeNull();
  });
});

describe("bank details", () => {
  it("checks IBANs and names the bank", () => {
    expect(isValidIban("RO49 AAAA 1B31 0075 9384 0000")).toBe(true);
    expect(isValidIban("RO49AAAA1B31007593840001")).toBe(false);
    expect(isValidIban("RO49AAAA1B3100759384")).toBe(false);
    expect(bankFromIban("RO66 BTRL 0000 0000 0000 0001")).toBe("Banca Transilvania");
    expect(bankFromIban("DE89370400440532013000")).toBeNull();
  });
  it("keeps the words of a name that identify it", () => {
    expect(nameTokens("ALFA FARM S.R.L.")).toEqual(["alfa", "farm"]);
    expect(nameTokens("Beta Retail SA")).toEqual(["beta", "retail"]);
  });
});

describe("matching receipts to unpaid rent", () => {
  // EUR charges paid in RON at 5 RON per EUR.
  const convert: Convert = (amount, from, to) => (from === to ? amount : from === "EUR" && to === "RON" ? amount * 5 : amount / 5);
  const charge = (id: string, tenant: string, period: string, open: number, taxId: string | null = null): UnpaidCharge => ({
    chargeId: id, tenantId: tenant, tenantName: tenant === "t1" ? "Alfa Farm SRL" : tenant === "t2" ? "Beta Retail SA" : "Gama Soft SRL",
    tenantTaxId: taxId, periodFrom: period, dueDate: `${period.slice(0, 8)}10`, open, currency: "EUR",
  });
  const tx = (id: string, amount: number, name: string | null, ref: string | null = null, iban: string | null = null): BankTx => ({
    id, bookedOn: "2026-12-12", amount, currency: "RON", counterpartyName: name, counterpartyIban: iban, reference: ref,
  });
  const open = [
    charge("c1", "t1", "2026-11-01", 2380),
    charge("c2", "t1", "2026-12-01", 2380),
    charge("c3", "t2", "2026-12-01", 12_100, "90000022"),
    charge("c4", "t2", "2026-12-01", 484, "90000022"),
    charge("c5", "t3", "2026-12-01", 1000),
  ];

  it("matches by name and exact amount, oldest charge first", () => {
    const [p] = proposeMatches({ transactions: [tx("x1", 11_900, "ALFA FARM S.R.L.")], openCharges: open, knownIbans: new Map(), convert });
    expect(p).toMatchObject({ tenantId: "t1", how: "name", fit: "exact", allocations: [{ chargeId: "c1", amount: 2380 }] });
    expect(p!.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it("matches a whole month by tax ID in the payment details", () => {
    const [p] = proposeMatches({ transactions: [tx("x2", 62_920, "SC BETA", "Plata fact 123 CUI 90000022")], openCharges: open, knownIbans: new Map(), convert });
    expect(p).toMatchObject({ tenantId: "t2", how: "tax_id", fit: "month" });
    expect(p!.allocations.map((a) => a.chargeId).sort()).toEqual(["c3", "c4"]);
    expect(p!.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it("covers several months oldest first, and splits a short payment", () => {
    const [two] = proposeMatches({ transactions: [tx("x3", 23_800, "Alfa Farm")], openCharges: open, knownIbans: new Map(), convert });
    expect(two).toMatchObject({ fit: "oldest_first", allocations: [{ chargeId: "c1", amount: 2380 }, { chargeId: "c2", amount: 2380 }] });
    const [part] = proposeMatches({ transactions: [tx("x4", 5000, "Alfa Farm")], openCharges: open, knownIbans: new Map(), convert });
    expect(part).toMatchObject({ fit: "partial", allocations: [{ chargeId: "c1", amount: 1000 }] });
    expect(part!.confidence).toBeLessThan(0.85);
  });

  it("recognises a payer by an IBAN they paid from before, whatever the name", () => {
    const iban = "RO49AAAA1B31007593840000";
    const [p] = proposeMatches({ transactions: [tx("x5", 5000, "Some Other Name", null, iban)], openCharges: open, knownIbans: new Map([["t3", new Set([iban])]]), convert });
    expect(p).toMatchObject({ tenantId: "t3", how: "iban", fit: "exact" });
  });

  it("does not use the same charge twice, and ignores money going out and strangers", () => {
    const ps = proposeMatches({
      transactions: [tx("a", 11_900, "Alfa Farm"), tx("b", 11_900, "Alfa Farm"), tx("c", 11_900, "Alfa Farm"), tx("d", -500, "Alfa Farm"), tx("e", 999, "Unknown SRL")],
      openCharges: open, knownIbans: new Map(), convert,
    });
    expect(ps.map((p) => p.allocations.map((a) => a.chargeId).join(","))).toEqual(["c1", "c2"]);
  });

  it("skips pairs a person rejected and can be told who paid", () => {
    const [p] = proposeMatches({ transactions: [tx("x1", 11_900, "ALFA FARM SRL")], openCharges: open, knownIbans: new Map(), convert, rejected: new Set(["x1|c1"]) });
    expect(p!.allocations[0]!.chargeId).toBe("c2");
    const [q] = proposeMatches({ transactions: [tx("x9", 5000, "Cash deposit")], openCharges: open, knownIbans: new Map(), convert, onlyTenantId: "t3" });
    expect(q).toMatchObject({ tenantId: "t3", fit: "exact" });
  });
});

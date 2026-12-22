import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { autoKind, type BankTx, type Bill, type Convert, invoicePattern, isAutomatic, payerKey, proposeBills, proposeMatches, SURE, type UnpaidCharge } from "../src/banking";
import { feedEnv, feedToken, parseFeed, withoutDoubles } from "../src/jobs/bank-feed";

const convert: Convert = (a, f, t) => (f === t ? a : f === "EUR" && t === "RON" ? a * 5 : a / 5);
const tx = (o: Partial<BankTx>): BankTx => ({ id: "t1", bookedOn: "2026-12-10", amount: 0, currency: "RON", counterpartyName: null, counterpartyIban: null, reference: null, ...o });
const inv = (number: string, rate: number | null = 5.1) => ({ id: `i-${number}`, number, currency: "RON", rate });
const charge = (o: Partial<UnpaidCharge>): UnpaidCharge => ({ chargeId: "c1", tenantId: "a", tenantName: "Alfa Farm SRL", tenantTaxId: "12345674", periodFrom: "2026-12-01", dueDate: "2026-12-10", open: 1000, currency: "EUR", ...o });
const run = (transactions: BankTx[], openCharges: UnpaidCharge[], knownIbans = new Map<string, Set<string>>()) => proposeMatches({ transactions, openCharges, knownIbans, convert });

describe("invoice numbers in payment details", () => {
  const hit = (number: string, text: string) => invoicePattern(number)!.test(text);
  it("finds them however they are typed", () => {
    for (const t of ["plata co0042", "co 42 chirie", "factura seria co nr 0042", "c v factco0042"]) expect(hit("CO0042", t), t).toBe(true);
    expect(hit("FCT-2026-118", "plata fct 2026 118")).toBe(true);
  });
  it("does not take other numbers for them", () => {
    for (const t of ["co 421", "co 1042", "taco 0042x", "chirie 42", "eco 42"]) expect(hit("CO0042", t), t).toBe(false);
    expect(hit("2026", "chirie decembrie 2026")).toBe(false);
    expect(hit("2026", "factura nr 2026")).toBe(true);
    expect(invoicePattern("ABC")).toBeNull();
  });
});

describe("money in", () => {
  it("matches by invoice number at the invoice's own rate", () => {
    // 1,000 EUR at 5.10 on the invoice is 5,100 RON; at the month's rate (5.00) it would miss.
    const [p] = run([tx({ amount: 5100, reference: "c/v factura CO 42" })], [charge({ invoice: inv("CO0042") }), charge({ chargeId: "c2", tenantId: "b", tenantName: "Beta", tenantTaxId: null })]);
    expect(p).toMatchObject({ tenantId: "a", how: "invoice", fit: "invoice", invoices: ["CO0042"], allocations: [{ chargeId: "c1", amount: 1000 }] });
    expect(p!.confidence).toBeGreaterThanOrEqual(SURE);
    expect(isAutomatic(p!)).toBe(true);
  });
  it("adds up an invoice with several charges and several invoices in one payment", () => {
    const cs = [charge({ invoice: inv("CO0042") }), charge({ chargeId: "c2", open: 200, invoice: inv("CO0042") }), charge({ chargeId: "c3", open: 300, periodFrom: "2026-11-01", dueDate: "2026-11-10", invoice: inv("CO0030") })];
    expect(run([tx({ amount: 6120, counterpartyName: "ALFA FARM" })], cs)[0]).toMatchObject({ how: "name", fit: "invoice", allocations: [{ chargeId: "c1" }, { chargeId: "c2" }] });
    expect(run([tx({ amount: 7650, reference: "CO0042, CO0030" })], cs)[0]).toMatchObject({ how: "invoice", fit: "invoice" });
  });
  it("a matching name with the exact amount can be confirmed in bulk but is never booked without asking", () => {
    const [p] = run([tx({ amount: 5100, counterpartyName: "ALFA FARM SRL" })], [charge({ invoice: inv("CO0042") })]);
    expect(p!.confidence).toBeGreaterThanOrEqual(SURE);
    expect(isAutomatic(p!)).toBe(false);
  });
  it("puts a part payment on the invoice it names, not on the oldest", () => {
    const [p] = run([tx({ amount: 510, reference: "avans CO0042" })], [charge({ chargeId: "old", periodFrom: "2026-10-01", dueDate: "2026-10-10", invoice: inv("CO0010") }), charge({ invoice: inv("CO0042") })]);
    expect(p).toMatchObject({ fit: "partial", allocations: [{ chargeId: "c1", amount: 100 }] });
    expect(p!.confidence).toBeLessThan(SURE);
  });
  it("lets the payment that names an invoice claim it first", () => {
    const ps = run([tx({ id: "vague", bookedOn: "2026-12-01", amount: 5100, counterpartyName: "Alfa Farm" }), tx({ id: "named", amount: 5100, reference: "CO0042" })], [charge({ invoice: inv("CO0042") })]);
    expect(ps.map((p) => p.txId)).toEqual(["named"]);
  });
  it("asks when the account belongs to another tenant", () => {
    const known = new Map([["b", new Set(["RO1"])]]);
    const [p] = run([tx({ amount: 5100, reference: "CO0042", counterpartyIban: "RO1" })], [charge({ invoice: inv("CO0042") }), charge({ chargeId: "c2", tenantId: "b", tenantName: "Beta", tenantTaxId: null, open: 7 })], known);
    expect(p!.tenantId).toBe("a");
    expect(p!.confidence).toBeLessThan(SURE);
  });
  it("suggests an unknown payer only when one tenant owes that exact amount, never as sure", () => {
    const beta = charge({ chargeId: "c2", tenantId: "b", tenantName: "Beta", tenantTaxId: null });
    expect(run([tx({ amount: 5000, counterpartyName: "POPESCU ION" })], [charge({})])[0]).toMatchObject({ how: "amount", tenantId: "a" });
    expect(run([tx({ amount: 5000, counterpartyName: "POPESCU ION" })], [charge({})])[0]!.confidence).toBeLessThan(SURE);
    expect(run([tx({ amount: 5000, counterpartyName: "POPESCU ION" })], [charge({}), beta])).toEqual([]);
    expect(run([tx({ amount: 4990, counterpartyName: "POPESCU ION" })], [charge({})])).toEqual([]);
  });
});

describe("money out", () => {
  const bill = (o: Partial<Bill>): Bill => ({ kind: "received", id: "b1", supplierName: "Energie Exemplu SA", supplierTaxId: "12345674", number: "ENR1001", issueDate: "2026-12-01", open: 1512.5, currency: "RON", iban: "RO49AAAA1B31007593840000", ...o });
  const go = (t: Partial<BankTx>, bills: Bill[], rejected?: Set<string>) => proposeBills({ transactions: [tx(t)], bills, knownIbans: new Map(), convert, rejected });
  it("uses the account printed on the invoice, and the number", () => {
    expect(go({ amount: -1512.5, counterpartyIban: "RO49 AAAA 1B31 0075 9384 0000" }, [bill({})])[0]).toMatchObject({ how: "iban", fit: "exact", bills: [{ id: "b1", amount: 1512.5 }] });
    const p = go({ amount: -1512.5, counterpartyName: "Energie Exemplu", reference: "ENR 1002" }, [bill({}), bill({ id: "b2", number: "ENR1002" })])[0]!;
    expect(p).toMatchObject({ how: "invoice", bills: [{ id: "b2" }] });
    expect(isAutomatic(p)).toBe(true);
  });
  it("adds several invoices and takes a named part payment", () => {
    const two = [bill({ open: 100 }), bill({ id: "b2", number: "ENR1002", open: 250 })];
    expect(go({ amount: -350, counterpartyName: "ENERGIE EXEMPLU SA" }, two)[0]).toMatchObject({ fit: "several", bills: [{ id: "b1" }, { id: "b2" }] });
    expect(go({ amount: -50, counterpartyName: "ENERGIE EXEMPLU SA", reference: "partial ENR1002" }, two)[0]).toMatchObject({ fit: "partial", bills: [{ id: "b2", amount: 50 }] });
  });
  it("leaves out rejected pairs, later invoices and money in", () => {
    expect(go({ amount: -1512.5, counterpartyName: "Energie Exemplu" }, [bill({})], new Set(["t1|b1"]))).toEqual([]);
    expect(go({ amount: -1512.5, counterpartyName: "Energie Exemplu" }, [bill({ issueDate: "2026-12-30" })])).toEqual([]);
    expect(go({ amount: 1512.5, counterpartyName: "Energie Exemplu" }, [bill({})])).toEqual([]);
  });
  it("sets own transfers and bank fees aside", () => {
    expect(autoKind(tx({ amount: -9000, counterpartyIban: "RO1" }), new Set(["RO1"]))).toBe("own_transfer");
    expect(autoKind(tx({ amount: -12.5, reference: "Comision plata OP" }), new Set())).toBe("bank_fee");
    expect(autoKind(tx({ amount: 12.5, reference: "Comision" }), new Set())).toBeNull();
    expect(payerKey({ counterpartyIban: null, counterpartyName: "Ana Pop" })).toBe("name:ana pop");
  });
});

describe("live feed", () => {
  const raw = (o: object = {}) => ({ entry_reference: "E1", status: "BOOK", credit_debit_indicator: "CRDT", booking_date: "2026-12-10", transaction_amount: { amount: "100.00", currency: "RON" }, debtor: { name: "Alfa" }, debtor_account: { iban: "RO49 AAAA" }, creditor: { name: "Us" }, remittance_information: ["CO0042", "chirie"], ...o });
  it("reads booked lines with the right sign and party", () => {
    expect(parseFeed([raw()])[0]).toEqual({ externalId: "eb:E1", bookedOn: "2026-12-10", amount: 100, currency: "RON", counterpartyName: "Alfa", counterpartyIban: "RO49AAAA", reference: "CO0042 chirie" });
    expect(parseFeed([raw({ credit_debit_indicator: "DBIT" })])[0]).toMatchObject({ amount: -100, counterpartyName: "Us" });
    expect(parseFeed([raw({ status: "PDNG" }), raw(), raw()])).toHaveLength(1);
    const twins = parseFeed([raw({ entry_reference: null }), raw({ entry_reference: null })]);
    expect(new Set(twins.map((t) => t.externalId)).size).toBe(2);
  });
  it("does not double an account that had statements uploaded", () => {
    const l = (externalId: string, amount = 100) => ({ externalId, bookedOn: "2026-12-10", amount });
    expect(withoutDoubles([l("eb:1"), l("eb:2")], [l("st:x")]).map((x) => x.externalId)).toEqual(["eb:2"]);
    expect(withoutDoubles([l("eb:1"), l("eb:2")], [l("st:x"), l("eb:2")])).toEqual([]);
    expect(withoutDoubles([l("st:x"), l("st:y", 5)], [l("eb:1")]).map((x) => x.externalId)).toEqual(["st:y"]);
  });
  it("signs its token with the application key, given as PEM or base64", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    for (const k of [pem, pem.replace(/\n/g, "\\n"), Buffer.from(pem).toString("base64")]) {
      const env = feedEnv({ ENABLEBANKING_APP_ID: "app", ENABLEBANKING_PRIVATE_KEY: k, BETTER_AUTH_URL: "https://t.test" });
      expect(env).toMatchObject({ configured: true, redirectUri: "https://t.test/api/bank/callback" });
      const [h, b, s] = feedToken(env).split(".");
      expect(verify("RSA-SHA256", Buffer.from(`${h}.${b}`), publicKey, Buffer.from(s!, "base64url"))).toBe(true);
      expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ typ: "JWT", alg: "RS256", kid: "app" });
    }
    expect(feedEnv({}).configured).toBe(false);
    expect(feedEnv({ ENABLEBANKING_APP_ID: "a", ENABLEBANKING_PRIVATE_KEY: "nope" })).toMatchObject({ configured: false, problem: expect.stringContaining("PEM".toLowerCase()) });
  });
});

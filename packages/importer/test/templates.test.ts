import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, databaseUrl, schema, withOrg } from "@trackr/db";
import {
  applyRentRoll, costLineOf, ensureCharges, guessMapping, type ImportContext, parseMonth, parsePct, templateOf, toSheet, validateRows,
} from "../src/index";

const { db, pool } = createDb(databaseUrl("app"));
const ctx0 = { orgId: randomUUID(), userId: randomUUID() };
let propA = "";
let propB = "";
let ictx: ImportContext;

const run = <T,>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(db, ctx0, fn);
const count = async (q: ReturnType<typeof sql>) => Number((await run((tx) => tx.execute<{ n: number }>(q))).rows[0]!.n);
const sheetOf = (rows: (string | number | null)[][]) => toSheet(rows);

beforeAll(async () => {
  await run(async (tx) => {
    await tx.insert(schema.appUser).values({ id: ctx0.userId, email: `${ctx0.userId}@example.test`, name: "Templates" });
    await tx.insert(schema.organization).values({ id: ctx0.orgId, name: "Template test" });
    const [a] = await tx.insert(schema.property).values({ orgId: ctx0.orgId, name: "Clădirea A", type: "office" }).returning();
    const [b] = await tx.insert(schema.property).values({ orgId: ctx0.orgId, name: "Clădirea B", type: "residential" }).returning();
    propA = a!.id;
    propB = b!.id;
  });
  ictx = { defaultCurrency: "EUR", defaultPropertyId: null, properties: [{ id: propA, name: "Clădirea A" }, { id: propB, name: "Clădirea B" }], loans: [] };
});

afterAll(() => pool.end());

describe("field parsers", () => {
  it("reads months and percentages the way people type them", () => {
    expect([parseMonth(3), parseMonth("03"), parseMonth("martie"), parseMonth("Mar"), parseMonth("2027-03"), parseMonth("03.2027")]).toEqual([3, 3, 3, 3, 3, 3]);
    expect([parseMonth(13), parseMonth("xyz")]).toEqual([null, null]);
    expect([parsePct("21%"), parsePct(21), parsePct(0.21), parsePct("9,5%"), parsePct(150)]).toEqual([21, 21, 21, 9.5, null]);
  });
  it("places a free-text category on a P&L line by its name", () => {
    expect(costLineOf("Utilități - energie")).toBe("utilities");
    expect(costLineOf("Pază și curățenie")).toBe("cleaning_security");
    expect(costLineOf("Asigurare clădire")).toBe("insurance");
    expect(costLineOf("Impozit pe clădiri")).toBe("property_tax");
    expect(costLineOf("Consultanță juridică")).toBe("other_opex");
  });
});

describe("valuations", () => {
  const t = templateOf("valuations")!;
  const grid = [
    ["Proprietate", "Data evaluării", "Valoare", "Tip", "Evaluator", "Cap rate"],
    ["Clădirea A", "31.12.2025", "4.800.000", "externa", "Evaluator SRL", "7,5%"],
    ["clădirea a", "31.12.2026", 5_100_000, null, null, null],
    ["Clădirea C", "31.12.2026", 1_000_000, null, null, null],
    ["Total", null, 10_900_000, null, null, null],
  ];

  it("maps by name, resolves properties case-insensitively and reports unknown ones", () => {
    const sheet = sheetOf(grid);
    const mapping = t.guess(sheet.headers);
    expect(mapping).toMatchObject({ property: 0, valuationDate: 1, value: 2, kind: 3, valuer: 4, capRate: 5 });
    const v = t.validate(sheet, mapping, ictx);
    expect(v.rows).toHaveLength(2);
    expect(v.rows[0]).toMatchObject({ propertyId: propA, value: 4_800_000, kind: "external", capRate: 0.075 });
    expect(v.rows[1]).toMatchObject({ propertyId: propA, kind: "external" });
    expect(v.issues.map((i) => i.rowNo)).toEqual([4]);
    expect(v.issues[0]!.message).toMatch(/Clădirea C.*does not exist/);
    expect(v.skipped).toBe(1);
  });

  it("creates, then changes nothing, then updates a corrected value", async () => {
    const sheet = sheetOf(grid);
    const rows = t.validate(sheet, t.guess(sheet.headers), ictx).rows;
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows, asOf: "2027-01-10", ctx: ictx }))).toMatchObject({ created: 2, updated: 0, unchanged: 0, failed: [] });
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows, asOf: "2027-01-10", ctx: ictx }))).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    const fixed = rows.map((r, i) => (i === 1 ? { ...r, value: 5_200_000 } : r));
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: fixed, asOf: "2027-01-10", ctx: ictx }))).toMatchObject({ created: 0, updated: 1, unchanged: 1 });
    expect(await count(sql`select max(value)::float8 n from valuation`)).toBe(5_200_000);
  });

  it("uses the property chosen on the upload form when the file has no property column", () => {
    const sheet = sheetOf([["Data", "Valoare"], ["31.12.2026", 900_000]]);
    expect(t.validate(sheet, t.guess(sheet.headers), ictx).issues[0]!.message).toMatch(/No property/);
    const v = t.validate(sheet, t.guess(sheet.headers), { ...ictx, defaultPropertyId: propB });
    expect(v.rows[0]).toMatchObject({ propertyId: propB, value: 900_000 });
  });
});

describe("expenses", () => {
  const t = templateOf("expenses")!;
  const grid = [
    ["Valuta", "RON"],
    [],
    ["Proprietate", "Furnizor", "CUI furnizor", "Număr factură", "Data facturii", "Categorie", "Valoare fără TVA", "TVA", "Recuperabil", "Natura"],
    ["Clădirea A", "Energie Demo SA", "RO90000014", "E-100", "15.11.2026", "Utilități energie", "1.250,50", "262,61", null, null],
    ["Clădirea A", "Energie Demo SA", "RO90000014", "E-100", "15.11.2026", "Pază", 800, 168, "nu", null],
    ["Clădirea B", "Asig Demo", null, "A-7", "03.01.2026", "Asigurare clădire", 1200, 0, null, null],
    ["Clădirea B", "Constructor Demo", null, "C-1", "20.11.2026", "Renovare fațadă", 40_000, 8400, null, "investitie"],
    ["Clădirea A", "X", null, "X-1", "data greșită", "Diverse", 10, 0, null, null],
  ];

  it("validates, defaults the service period to the invoice month and the currency to the file's", () => {
    const sheet = sheetOf(grid);
    const v = t.validate(sheet, t.guess(sheet.headers), ictx);
    expect(v.rows).toHaveLength(4);
    expect(v.rows[0]).toMatchObject({ netAmount: 1250.5, vatAmount: 262.61, currency: "RON", serviceFrom: "2026-11-01", serviceTo: "2026-11-30", nature: "opex", supplierTaxId: "90000014" });
    expect(v.rows[3]).toMatchObject({ nature: "capex" });
    expect(v.issues).toHaveLength(1);
    expect(v.issues[0]).toMatchObject({ rowNo: 8, column: "Data facturii" });
  });

  it("creates categories and suppliers once, keeps the recoverable default, and is idempotent", async () => {
    const sheet = sheetOf(grid);
    const rows = t.validate(sheet, t.guess(sheet.headers), ictx).rows;
    const first = await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows, asOf: "2026-12-01", ctx: ictx }));
    expect(first).toMatchObject({ created: 4, updated: 0, unchanged: 0, categoriesCreated: 4, suppliersCreated: 3, failed: [] });
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ created: 0, unchanged: 4, categoriesCreated: 0, suppliersCreated: 0 });
    expect(await count(sql`select count(*)::int n from expense_category where pnl_line = 'utilities' and default_recoverable`)).toBe(1);
    // utilities default to recoverable; security was marked "nu" in the file
    expect(await count(sql`select count(*)::int n from expense where recoverable`)).toBe(1);
    expect(await count(sql`select count(*)::int n from expense where nature = 'capex'`)).toBe(1);
  });
});

describe("budgets", () => {
  const t = templateOf("budgets")!;
  it("fills an approved budget per property and year, and updates a line in place", async () => {
    const grid = [
      ["Proprietate", "An", "Luna", "Linie", "Sumă"],
      ["Clădirea A", 2027, "ianuarie", "Chirii", 85_000],
      ["Clădirea A", 2027, 2, "Chirii", 85_000],
      ["Clădirea A", 2027, "2027-01", "Utilități", -12_000],
      ["Clădirea A", 2027, 1, "Ceva necunoscut", 1],
    ];
    const sheet = sheetOf(grid);
    const v = t.validate(sheet, t.guess(sheet.headers), ictx);
    expect(v.rows.map((r) => [r.month, r.line, r.amount])).toEqual([[1, "rental_income", 85_000], [2, "rental_income", 85_000], [1, "utilities", 12_000]]);
    expect(v.issues).toHaveLength(1);
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ created: 3, budgetsCreated: 1 });
    const changed = v.rows.map((r, i) => (i === 0 ? { ...r, amount: 90_000 } : r));
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: changed, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ created: 0, updated: 1, unchanged: 2, budgetsCreated: 0 });
    expect(await count(sql`select count(*)::int n from budget where status = 'approved'`)).toBe(1);
  });
});

describe("loans and their schedule", () => {
  it("creates a loan with security and covenants, then imports its schedule", async () => {
    const loans = templateOf("loans")!;
    const sheet = sheetOf([
      ["Denumire credit", "Bancă", "Valoare facilitate", "Scadență finală", "Marjă", "Proprietăți ipotecate", "LTV maxim", "DSCR minim"],
      ["Credit A", "Banca Demo", 3_000_000, "15.03.2031", "2,75%", "Clădirea A; Clădirea B", "60%", 1.25],
      ["Credit B", "Banca Demo", 100, "15.03.2031", null, "Clădirea Z", null, null],
    ]);
    const v = loans.validate(sheet, loans.guess(sheet.headers), ictx);
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({ rateType: "floating", marginPct: 2.75, ltvMax: 60, dscrMin: 1.25 });
    expect(v.issues[0]!.message).toMatch(/Clădirea Z/);
    expect(await run((tx) => loans.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ created: 1 });
    expect(await run((tx) => loans.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ created: 0, unchanged: 1 });
    expect(await count(sql`select count(*)::int n from loan_property`)).toBe(2);
    expect(await count(sql`select threshold::float8 n from loan_covenant where kind = 'ltv'`)).toBe(0.6);

    const loanId = (await run((tx) => tx.select().from(schema.loan)))[0]!.id;
    const schedule = templateOf("loan_schedule")!;
    const s2 = sheetOf([
      ["Denumire credit", "Data plății", "Principal", "Dobândă", "Sold după plată"],
      ["credit a", "15.04.2027", 25_000, 9_800, 2_975_000],
      ["credit a", "15.07.2027", 25_000, 9_700, 2_950_000],
      ["Credit X", "15.07.2027", 1, 1, 1],
    ]);
    const lv = schedule.validate(s2, schedule.guess(s2.headers), { ...ictx, loans: [{ id: loanId, name: "Credit A" }] });
    expect(lv.rows).toHaveLength(2);
    expect(lv.issues).toHaveLength(1);
    expect(await run((tx) => schedule.apply(tx, { orgId: ctx0.orgId, rows: lv.rows, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ created: 2 });
    expect(await run((tx) => schedule.apply(tx, { orgId: ctx0.orgId, rows: lv.rows, asOf: "2026-12-01", ctx: ictx }))).toMatchObject({ unchanged: 2 });
  });
});

describe("VAT on generated charges", () => {
  it("uses the lease rate, else 0% for residential and the organization default for commercial", async () => {
    const grid = [
      ["Nume chirias", "Suprafata", "Chirie lunara", "Mentenanta", "Data expirare", "Cota TVA"],
      ["Comercial Implicit SRL", 100, 1000, 100, "31.12.2028", null],
      ["Comercial Scutit SRL", 50, 500, null, "31.12.2028", "0%"],
    ];
    const sheet = sheetOf(grid);
    const office = validateRows(sheet, guessMapping(sheet.headers), { defaultCurrency: "EUR" });
    expect(office.rows.map((r) => r.vatPct)).toEqual([null, 0]);
    const resi = validateRows(sheetOf([grid[0]!, ["Ion Exemplu", 60, 400, null, "31.12.2027", null]]), guessMapping(grid[0] as string[]), { defaultCurrency: "EUR" });
    await run(async (tx) => {
      await applyRentRoll(tx, { orgId: ctx0.orgId, propertyId: propA, rows: office.rows, asOf: "2026-12-05" });
      await applyRentRoll(tx, { orgId: ctx0.orgId, propertyId: propB, rows: resi.rows, asOf: "2026-12-05" });
      await tx.update(schema.lease).set({ type: "residential" }).where(sql`tenant_id in (select id from tenant where name = 'Ion Exemplu')`);
    });
    expect(await run((tx) => ensureCharges(tx, ctx0.orgId, "2026-12"))).toBe(4);
    const vat = async (tenant: string, type: string) =>
      count(sql`select c.vat_amount::float8 n from charge c join lease l on l.id = c.lease_id join tenant t on t.id = l.tenant_id where t.name = ${tenant} and c.type = ${type}`);
    expect(await vat("Comercial Implicit SRL", "rent")).toBe(210);
    expect(await vat("Comercial Implicit SRL", "service_charge")).toBe(21);
    expect(await vat("Comercial Scutit SRL", "rent")).toBe(0);
    expect(await vat("Ion Exemplu", "rent")).toBe(0);

    // A changed default reaches this month's unpaid generated charges on the next run.
    await run((tx) => tx.update(schema.organization).set({ commercialVatPct: "19" }));
    await run((tx) => ensureCharges(tx, ctx0.orgId, "2026-12"));
    expect(await vat("Comercial Implicit SRL", "rent")).toBe(190);
  });
});

describe("bank statements", () => {
  it("reads money in and out columns, keeps repeated lines, and re-imports without duplicates", async () => {
    const t = templateOf("bank_statement")!;
    const [acc] = await run((tx) => tx.insert(schema.bankAccount).values({ orgId: ctx0.orgId, iban: "RO49AAAA1B31007593840000", currency: "RON" }).returning());
    const grid = [
      ["Data tranzactie", "Data valuta", "Descriere", "Debit", "Credit", "Sold"],
      ["12.12.2026", "12.12.2026", "Incasare ALFA FARM SRL chirie dec", null, "11.900,00", "50.000,00"],
      ["12.12.2026", "12.12.2026", "Comision", "5,00", null, "49.995,00"],
      ["12.12.2026", "12.12.2026", "Comision", "5,00", null, "49.990,00"],
      ["13.12.2026", "13.12.2026", "Fara suma", null, null, "49.990,00"],
    ];
    const sheet = sheetOf(grid);
    const mapping = t.guess(sheet.headers);
    expect(mapping).toMatchObject({ bookedOn: 0, reference: 2, debit: 3, credit: 4 });
    expect(t.missing(mapping)).toEqual([]);
    const c = { ...ictx, bankAccounts: [{ id: acc!.id, iban: acc!.iban, currency: "RON" }], defaultBankAccountId: acc!.id };
    const v = t.validate(sheet, mapping, c);
    expect(v.rows.map((r) => r.amount)).toEqual([11_900, -5, -5]);
    expect(new Set(v.rows.map((r) => r.externalId)).size).toBe(3);
    expect(v.issues).toHaveLength(1);
    expect(t.validate(sheet, mapping, { ...c, defaultBankAccountId: null }).issues[0]!.message).toMatch(/bank account/);
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-14", ctx: c }))).toMatchObject({ created: 3, unchanged: 0 });
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-14", ctx: c }))).toMatchObject({ created: 0, unchanged: 3 });
  });
});

describe("units for sale", () => {
  it("imports a price list into a new development, keeps status on re-import and drops personal ID numbers", async () => {
    const t = templateOf("sales_inventory")!;
    const [dev] = await run((tx) => tx.insert(schema.property).values({ orgId: ctx0.orgId, name: "Ansamblul Nord", type: "residential" }).returning());
    const grid: (string | number | null)[][] = [
      ["Nr. apartament", "Tip", "Etaj", "Nr camere", "Suprafata utila", "Pret lista", "Status", "Cumparator", "Pret vanzare"],
      ["A1", "apartament", "1", 2, "54,2", "140.000", "disponibil", null, null],
      ["A2", "garsoniera", "1", 1, 38, 98000, "rezervat", "Ion Pop 1850101123456", null],
      ["A3", "apartament", "2", 3, 76.5, 190000, "vandut", "Maria Ionescu", 185000],
      ["P1", "loc parcare", "-1", null, 12.5, 12000, null, null, null],
      ["A1", "apartament", "1", 2, 54, 140000, null, null, null],
    ];
    const sheet = sheetOf(grid);
    const mapping = t.guess(sheet.headers);
    expect(mapping).toMatchObject({ unit: 0, unitType: 1, floor: 2, rooms: 3, areaSqm: 4, listPrice: 5, status: 6, buyer: 7, agreedPrice: 8 });
    const c = { ...ictx, defaultPropertyId: dev!.id };
    const v = t.validate(sheet, mapping, c);
    expect(v.rows).toHaveLength(4);
    expect(v.issues[0]!.message).toMatch(/twice/);
    expect(v.rows.find((r) => r.unit === "A2")!.buyer).toBe("Ion Pop");
    expect(v.rows.find((r) => r.unit === "P1")!.unitType).toBe("parking");
    expect(v.rows.find((r) => r.unit === "A2")!.unitType).toBe("apartment");
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-09", ctx: c }))).toMatchObject({ created: 4, failed: [] });
    const sales = await run((tx) => tx.select().from(schema.developmentSale));
    const a2 = sales.find((x) => x.unitLabel === "A2")!;
    expect(a2).toMatchObject({ stage: "reserved", reservedOn: "2026-12-09", reservedUntil: "2027-02-07", unitType: "apartment" });
    expect(sales.find((x) => x.unitLabel === "A3")).toMatchObject({ stage: "sold", agreedPrice: "185000.00", signedOn: "2026-12-09" });
    expect((await run((tx) => tx.select().from(schema.property).where(sql`id = ${dev!.id}`)))[0]!.type).toBe("development");

    // Re-import without a status column: stages stay, a new price is taken.
    const again = sheetOf([["Unitate", "Pret lista"], ["A1", 145000], ["A2", 98000], ["A3", 190000], ["P1", 12000]]);
    const v2 = t.validate(again, t.guess(again.headers), c);
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: v2.rows, asOf: "2026-12-10", ctx: c }))).toMatchObject({ created: 0, updated: 1, unchanged: 3 });
    const after = await run((tx) => tx.select().from(schema.developmentSale));
    expect(after.find((x) => x.unitLabel === "A2")!.stage).toBe("reserved");
    expect(after.find((x) => x.unitLabel === "A1")!.listPrice).toBe("145000.00");
  });

  it("refuses to turn a rented building into a development", async () => {
    const t = templateOf("sales_inventory")!;
    await run(async (tx) => {
      const [b] = await tx.insert(schema.building).values({ orgId: ctx0.orgId, propertyId: propA, name: "B" }).returning();
      const [f] = await tx.insert(schema.floor).values({ orgId: ctx0.orgId, buildingId: b!.id, level: 0, label: "P" }).returning();
      await tx.insert(schema.unit).values({ orgId: ctx0.orgId, propertyId: propA, floorId: f!.id, code: "X1", useType: "office" });
    });
    const sheet = sheetOf([["Unitate", "Pret"], ["Z1", 100000]]);
    const c = { ...ictx, defaultPropertyId: propA };
    const v = t.validate(sheet, t.guess(sheet.headers), c);
    const res = await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows: v.rows, asOf: "2026-12-09", ctx: c }));
    expect(res.failed[0]!.message).toMatch(/rental property/);
  });
});

describe("property risk profile", () => {
  const t = templateOf("property_risk")!;
  const grid = [
    ["Proprietate", "Clasa energetică", "Consum energie", "Clasa de risc seismic", "Anul construcției", "Zonă inundabilă", "Sumă asigurată", "Data expirării asigurării", "Autorizație ISU"],
    ["Clădirea A", "c", 145, "RsII", 1975, "nu", "9.000.000", "31.12.2027", "da"],
    ["Clădirea B", "H", null, null, null, null, null, null, null],
    ["Clădirea B", null, null, "bulina rosie", null, "da", null, null, null],
  ];
  it("reads classes the way people write them and refuses an unknown energy class", () => {
    const sheet = sheetOf(grid);
    const mapping = t.guess(sheet.headers);
    expect(mapping).toMatchObject({ property: 0, epcClass: 1, energy: 2, seismicClass: 3, yearBuilt: 4, floodZone: 5, sumInsured: 6, insuranceEndsOn: 7, fireSafetyPermit: 8 });
    const v = t.validate(sheet, mapping, ictx);
    expect(v.rows).toHaveLength(2);
    expect(v.rows[0]).toMatchObject({ propertyId: propA, epcClass: "C", energy: 145, seismicClass: "RsII", yearBuilt: 1975, floodZone: false, sumInsured: 9_000_000, insuranceEndsOn: "2027-12-31", fireSafetyPermit: true });
    expect(v.rows[1]).toMatchObject({ propertyId: propB, seismicClass: "RsI", floodZone: true, epcClass: null });
    expect(v.issues[0]!.message).toMatch(/Energy class "H"/);
  });
  it("updates, then changes nothing; empty cells keep what is there", async () => {
    const sheet = sheetOf(grid);
    const rows = t.validate(sheet, t.guess(sheet.headers), ictx).rows;
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows, asOf: "2027-01-10", ctx: ictx }))).toMatchObject({ updated: 2, failed: [] });
    expect(await run((tx) => t.apply(tx, { orgId: ctx0.orgId, rows, asOf: "2027-01-10", ctx: ictx }))).toMatchObject({ updated: 0, unchanged: 2 });
    const [a] = await run((tx) => tx.select().from(schema.property).where(sql`id = ${propA}`));
    expect(a).toMatchObject({ epcClass: "C", seismicClass: "RsII", floodZone: false, fireSafetyPermit: true, yearBuilt: 1975 });
  });
});

describe("rent roll risk columns", () => {
  it("reads break date, deposit, guarantee, credit grade and sector", () => {
    const sheet = sheetOf([
      ["Chiriaș", "CUI", "Suprafață", "Chirie lunară", "Data sfârșit", "Data reziliere", "Garanție bancară", "Garanție", "Nota de credit", "Domeniu"],
      ["Alfa SRL", "RO123", 100, 2000, "31.12.2030", "30.06.2028", 6000, null, 2, "Retail"],
      ["Beta SRL", null, 80, 1500, "31.12.2029", "31.12.2031", null, 3000, 7, null],
    ]);
    const mapping = guessMapping(sheet.headers);
    expect(mapping).toMatchObject({ breakDate: 5, guarantee: 6, deposit: 7, creditGrade: 8, sector: 9 });
    const v = validateRows(sheet, mapping);
    expect(v.rows[0]).toMatchObject({ breakDate: "2028-06-30", guarantee: 6000, deposit: null, creditGrade: 2, sector: "Retail" });
    expect(v.issues.some((i) => i.code === "bad_grade")).toBe(true);
    expect(v.issues.some((i) => i.code === "break_after_end")).toBe(true);
  });
});

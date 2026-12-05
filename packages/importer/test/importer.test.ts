import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import ExcelJS from "exceljs";
import { afterAll, describe, expect, it } from "vitest";
import { createDb, schema, withOrg } from "@trackr/db";
import {
  applyRentRoll, ensureCharges, guessMapping, isValidCui, issuesToCsv, missingRequired, normalizeTaxId, parseCsv,
  parseDate, parseNumber, parsePeriod, readGrid, toSheet, UnsupportedFileError, validateRows,
} from "../src/index";

describe("cell parsers", () => {
  it("reads numbers typed with units, currency and either decimal separator", () => {
    expect(parseNumber("108MP")).toBe(108);
    expect(parseNumber("926.52 MP.")).toBe(926.52);
    expect(parseNumber("13507.83 EUR")).toBe(13507.83);
    expect(parseNumber("5,18")).toBe(5.18);
    expect(parseNumber("1.234,56")).toBe(1234.56);
    expect(parseNumber("1,234.56")).toBe(1234.56);
    expect(parseNumber("12,500")).toBe(12500);
    expect(parseNumber(23)).toBe(23);
    expect(parseNumber("n/a")).toBeNull();
    expect(parseNumber("")).toBeNull();
  });

  it("reads dates in the usual shapes and refuses impossible ones", () => {
    expect(parseDate("31.12.2026")).toBe("2026-12-31");
    expect(parseDate("1/2/2027")).toBe("2027-02-01");
    expect(parseDate("2027-02-01")).toBe("2027-02-01");
    expect(parseDate(new Date("2026-05-29T00:00:00Z"))).toBe("2026-05-29");
    expect(parseDate(46171)).toBe("2026-05-29"); // Excel serial
    expect(parseDate("31.02.2026")).toBeNull();
    expect(parseDate("312.12.20231")).toBeNull();
  });

  it("reads a lease period from one cell, and never guesses at a typo", () => {
    expect(parsePeriod("28.06.2025-27.06.2031")).toEqual({ start: "2025-06-28", end: "2031-06-27" });
    expect(parsePeriod("01.11.2021 - 31.10.2035")).toEqual({ start: "2021-11-01", end: "2035-10-31" });
    expect(parsePeriod("31.12.2026")).toEqual({ start: null, end: "2026-12-31" });
    expect(parsePeriod("2025-01-01 - 2027-12-31")).toEqual({ start: "2025-01-01", end: "2027-12-31" });
    expect(parsePeriod("30.01.2007-312.12.20231")).toBeNull();
    expect(parsePeriod("nedeterminat")).toBeNull();
  });

  it("normalises tax IDs and never keeps a personal number", () => {
    expect(normalizeTaxId("RO90000014")).toMatchObject({ taxId: "90000014", personal: false });
    expect(normalizeTaxId(90000022)).toMatchObject({ taxId: "90000022" });
    expect(normalizeTaxId(" 90000049")).toMatchObject({ taxId: "90000049" });
    expect(normalizeTaxId("1800101123456")).toEqual({ taxId: null, personal: true, checksumOk: null });
    expect(normalizeTaxId("abc")).toMatchObject({ taxId: null, checksumOk: false });
    expect(isValidCui("90000014")).toBe(true);
    expect(isValidCui("90000015")).toBe(false);
  });
});

// The layout real rent rolls use: a currency line, a blank line, headers, rows, totals. All values invented.
const HEADERS = ["Nr crt", "Obiectiv", "Nume chirias", "CUI", "Suprafata inchiriata (mp)", "Valoare lunara chirie (fara TVA)", "Valoare lunara mentenanta (fara TVA)", "Chirie/mp", "Total chirie+mentenanta", "Perioada contractuala", "Comentarii"];
const GRID = [
  ["Valuta", "EUR"],
  [],
  HEADERS,
  [1, "Demo 1", "Alfa Farm SRL", "RO90000014", "108MP", "2300 EUR", null, 21.3, 2300, "28.06.2025-27.06.2031", null],
  [2, "Demo 1", "Beta Retail SA", 90000022, "926.52 MP.", "10000 EUR", 400, 10.79, 10400, "01.11.2021-31.10.2035", null],
  [3, "Demo 1", "Gama Soft SRL", "RO90000030", "540 MP.", "2882 EUR", null, 4.97, 2882, "30.01.2007-312.12.20231", null],
  [4, "Demo 1", "Ion Exemplu", "1800101123456", 23, 76, 37, "3,3", 113, "31.12.2026", "20 PARCARE"],
  [5, "Demo 1", "Beta Retail SA", 90000022, 142, 540, 156, 3.8, 696, "31.12.2026", null],
  [6, "Demo 1", "Delta Fara Suprafata SRL", "123", "n/a", 500, null, null, 500, "31.12.2026", null],
  [7, "Demo 1", "Liber", null, "75 MP", null, null, null, null, null, null],
  [null, null, null, null, "Total", "Total", "Total", "Total", "Total"],
  [null, null, null, null, null, null, null, null, 16991],
];

describe("rent-roll template", () => {
  const sheet = toSheet(GRID);
  const mapping = guessMapping(sheet.headers);

  it("finds the header row and the currency above it", () => {
    expect(sheet.headers).toEqual(HEADERS);
    expect(sheet.defaultCurrency).toBe("EUR");
    expect(sheet.rows[0]!.rowNo).toBe(4);
  });

  it("maps the columns by name and ignores computed ones", () => {
    expect(mapping).toEqual({ tenantName: 2, taxId: 3, area: 4, rent: 5, serviceCharge: 6, period: 9, comment: 10 });
    expect(missingRequired(mapping)).toEqual([]);
    expect(missingRequired({ tenantName: 0 })).toEqual(["area", "rent", "end"]);
  });

  it("validates rows, reports what it cannot read and skips totals", () => {
    const v = validateRows(sheet, mapping);
    expect(v.rows.map((r) => r.rowNo)).toEqual([4, 5, 7, 8, 10]);
    expect(v.rows[4]).toMatchObject({ vacant: true, area: 75 });
    expect(v.skipped).toBe(2);
    expect(v.rows[0]).toMatchObject({ tenantName: "Alfa Farm SRL", taxId: "90000014", area: 108, rent: 2300, serviceCharge: 0, currency: "EUR", start: "2025-06-28", end: "2031-06-27" });
    expect(v.rows[2]).toMatchObject({ tenantName: "Ion Exemplu", taxId: null, naturalPerson: true, start: null, end: "2026-12-31", comment: "20 PARCARE" });
    const codes = v.issues.map((i) => `${i.rowNo}:${i.severity}:${i.code}`);
    expect(codes).toContain("6:error:bad_period");
    expect(codes).toContain("9:error:bad_area");
    expect(codes).toContain("7:warning:personal_id_dropped");
    const csv = issuesToCsv(v.issues);
    expect(csv).toContain("bad_period");
    const hostile = issuesToCsv([{ rowNo: 1, column: "=cmd()", severity: "error", code: "x", message: "+1+1", raw: {} }]);
    expect(hostile).toContain(`"'=cmd()"`);
    expect(hostile).toContain(`"'+1+1"`);
    expect(csv).not.toContain("1800101123456".slice(0, 13) + '"'); // the report shows the row, never as a stored value
  });

  it("reads the same grid from CSV and from .xlsx, and refuses unknown or broken files", async () => {
    const csv = GRID.map((r) => r.map((c) => (c == null ? "" : `"${c}"`)).join(";")).join("\n");
    expect(toSheet(parseCsv(csv)).headers).toEqual(HEADERS);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet1");
    for (const r of GRID) ws.addRow(r);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());
    const fromXlsx = toSheet(await readGrid("rentroll.xlsx", buf));
    expect(validateRows(fromXlsx, guessMapping(fromXlsx.headers)).rows).toHaveLength(5);
    await expect(readGrid("notes.docx", buf)).rejects.toBeInstanceOf(UnsupportedFileError);
    await expect(readGrid("broken.xls", new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(UnsupportedFileError);
  });

  it("reads the old .xls format, including date cells stored as numbers", async () => {
    const XLSX = await import("xlsx");
    const sheetRows = GRID.map((r) => [...r]);
    sheetRows[6]![9] = 46752; // 31.12.2027 as an Excel serial, the way a date-formatted cell is stored
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(sheetRows), "Sheet1");
    const xls = new Uint8Array(XLSX.write(book, { bookType: "biff8", type: "array" }));
    const sheet = toSheet(await readGrid("SITUATIE CHIRII.xls", xls));
    expect(sheet.headers).toEqual(HEADERS);
    expect(sheet.defaultCurrency).toBe("EUR");
    const v = validateRows(sheet, guessMapping(sheet.headers));
    expect(v.rows.map((r) => r.rowNo)).toEqual([4, 5, 7, 8, 10]);
    expect(v.rows[0]).toMatchObject({ tenantName: "Alfa Farm SRL", area: 108, rent: 2300, start: "2025-06-28", end: "2031-06-27" });
    expect(v.rows[2]).toMatchObject({ tenantName: "Ion Exemplu", naturalPerson: true, end: "2027-12-31" });
  });
});

describe("applying a rent roll", () => {
  const url = process.env.APP_DATABASE_URL;
  if (!url) throw new Error("APP_DATABASE_URL is not set");
  const { db, pool } = createDb(url);
  const ctx = { orgId: randomUUID(), userId: randomUUID() };
  afterAll(() => pool.end());

  it("creates, then is idempotent, then versions a change; and generates expected charges", async () => {
    const sheet = toSheet(GRID);
    const { rows } = validateRows(sheet, guessMapping(sheet.headers));
    const propertyId = await withOrg(db, ctx, async (tx) => {
      await tx.insert(schema.appUser).values({ id: ctx.userId, email: `${ctx.userId}@example.test`, name: "Importer" });
      await tx.insert(schema.organization).values({ id: ctx.orgId, name: "Import test" });
      const [p] = await tx.insert(schema.property).values({ orgId: ctx.orgId, name: "Demo 1", type: "retail" }).returning();
      return p!.id;
    });
    const count = (q: ReturnType<typeof sql>) => withOrg(db, ctx, async (tx) => Number((await tx.execute<{ n: number }>(q)).rows[0]!.n));

    const first = await withOrg(db, ctx, (tx) => applyRentRoll(tx, { orgId: ctx.orgId, propertyId, rows, asOf: "2026-06-18" }));
    expect(first).toMatchObject({ created: 4, updated: 0, unchanged: 0, tenantsCreated: 3, unitsCreated: 5, vacantUnits: 1, failed: [] });
    expect(await count(sql`select count(*)::int n from unit u where not exists (select 1 from lease_unit lu where lu.unit_id = u.id)`)).toBe(1);
    expect(await count(sql`select count(*)::int n from tenant where kind = 'natural_person' and tax_id is null`)).toBe(1);
    // A lease with no start date in the file counts from the first day of the import month.
    expect(await count(sql`select count(*)::int n from lease_unit where from_date = '2026-06-01'`)).toBe(2);
    expect(await withOrg(db, ctx, (tx) => ensureCharges(tx, ctx.orgId, "2026-06"))).toBe(7);

    const again = await withOrg(db, ctx, (tx) => applyRentRoll(tx, { orgId: ctx.orgId, propertyId, rows, asOf: "2026-06-15" }));
    expect(again).toMatchObject({ created: 0, updated: 0, unchanged: 4, tenantsCreated: 0, unitsCreated: 0 });

    // The first lease is extended and its rent goes up.
    const changed = rows.map((r, i) => (i === 0 ? { ...r, rent: 2500, end: "2033-06-27" } : r));
    const third = await withOrg(db, ctx, (tx) => applyRentRoll(tx, { orgId: ctx.orgId, propertyId, rows: changed, asOf: "2026-07-01" }));
    expect(third).toMatchObject({ created: 0, updated: 1, unchanged: 3 });
    expect(await count(sql`select count(*)::int n from lease`)).toBe(4);
    expect(await count(sql`select count(*)::int n from lease_version`)).toBe(5);
    // History is kept: the old rent applies in June, the new one from July.
    const rentOn = (d: string) => count(sql`
      select rs.amount_per_month::float8 n from rent_step rs join lease_version v on v.id = rs.lease_version_id
      join lease l on l.id = v.lease_id join tenant t on t.id = l.tenant_id
      where t.name = 'Alfa Farm SRL' and ${d}::date between rs.from_date and rs.to_date and rs.deleted_at is null`);
    expect(await rentOn("2026-06-20")).toBe(2300);
    expect(await rentOn("2026-07-20")).toBe(2500);
    expect(await count(sql`select count(*)::int n from lease where end_date = '2033-06-27'`)).toBe(1);

    const made = await withOrg(db, ctx, (tx) => ensureCharges(tx, ctx.orgId, "2026-07"));
    expect(made).toBe(7); // 4 rent charges + 3 service charges
    expect(await withOrg(db, ctx, (tx) => ensureCharges(tx, ctx.orgId, "2026-07"))).toBe(0);
    expect(await count(sql`select sum(net_amount)::float8 n from charge where type = 'rent' and period_from = '2026-07-01'`)).toBe(2500 + 10000 + 76 + 540);
  });
});

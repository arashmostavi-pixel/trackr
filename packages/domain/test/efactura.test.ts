/** Worked examples for RO e-Factura: deadlines, identifiers, UBL invoices, ANAF answers, booking. */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addWorkingDays, bucharestSector, buildUbl, chargesToLines, checkInvoice, companyWarnings, countyCode, efacturaDeadline, type EInvoice,
  invoiceNumber, isValidCui, isWorkingDay, orthodoxEaster, parseCompany, parseMessageList, parseStatusResponse, parseUbl, parseUploadResponse,
  parseValidation, suggestBooking, totalsOf, unzip, vatRateOf, workingDaysBetween, zip,
} from "../src/efactura";

describe("working days and the 5-day deadline", () => {
  it("Orthodox Easter: 20 Apr 2025, 12 Apr 2026, 2 May 2027", () => {
    expect([2025, 2026, 2027].map(orthodoxEaster)).toEqual(["2025-04-20", "2026-04-12", "2027-05-02"]);
  });
  it("Christmas, weekends, Good Friday and Pentecost Monday are not working days", () => {
    expect(isWorkingDay("2026-12-25")).toBe(false);
    expect(isWorkingDay("2026-12-26")).toBe(false);
    expect(isWorkingDay("2026-04-10")).toBe(false); // Good Friday
    expect(isWorkingDay("2026-06-01")).toBe(false); // Children's Day and Pentecost Monday
    expect(isWorkingDay("2026-12-28")).toBe(true);
  });
  it("an invoice issued on Wed 23 Dec 2026 is due at ANAF by Thu 31 Dec 2026", () => {
    expect(efacturaDeadline("2026-12-23")).toBe("2026-12-31");
  });
  it("an invoice issued on Wed 30 Dec 2026 is due by Mon 11 Jan 2027 (1, 2, 6 and 7 January are holidays)", () => {
    expect(efacturaDeadline("2026-12-30")).toBe("2027-01-11");
  });
  it("counts working days both ways", () => {
    expect(workingDaysBetween("2026-12-23", "2026-12-31")).toBe(5);
    expect(workingDaysBetween("2026-12-31", "2026-12-23")).toBe(-5);
    expect(addWorkingDays("2026-12-18", 1)).toBe("2026-12-21");
  });
});

describe("Romanian identifiers and places", () => {
  it("checks the CUI control digit: 12345674 and RO 12345674 pass, 12345675 fails", () => {
    expect(isValidCui("12345674")).toBe(true);
    expect(isValidCui("RO 12345674")).toBe(true);
    expect(isValidCui("12345675")).toBe(false);
    expect(isValidCui("abc")).toBe(false);
  });
  it("finds the county from a county, a town or a Bucharest sector", () => {
    expect(countyCode("Cluj")).toBe("RO-CJ");
    expect(countyCode("Cluj-Napoca")).toBe("RO-CJ");
    expect(countyCode("Jud. Brașov")).toBe("RO-BV");
    expect(countyCode("București")).toBe("RO-B");
    expect(countyCode("Voluntari")).toBe("RO-IF");
    expect(countyCode("Atlantis")).toBeNull();
    expect(bucharestSector("Str. Aviatorilor 8, Sector 1")).toBe("SECTOR1");
  });
});

const seller = { name: "Carpathia Office SRL", cui: "12345674", vatRegistered: true, address: { street: "Str. Aviatorilor nr. 8", city: "Sector 1", county: "RO-B", postal: "011853" }, legalInfo: "J40/1234/2019" };
const buyer = { name: "Danube Capital SRL", cui: "98765438", vatRegistered: true, address: { street: "Str. Memorandumului 28", city: "Cluj-Napoca", county: "RO-CJ", postal: "400114" } };

/** December rent of 5,000 EUR at 4.9750 = 24,875.00 RON plus 21% VAT; service charge 600 EUR = 2,985.00 RON. */
function decemberInvoice(): EInvoice {
  const { lines, rateNote, exemptionReason } = chargesToLines(
    [
      { id: "c1", type: "rent", periodFrom: "2026-12-01", periodTo: "2026-12-31", dueDate: "2026-12-05", net: 5000, vat: 1050, currency: "EUR", unitCode: "3.01", propertyName: "Aviatorilor Office Center" },
      { id: "c2", type: "service_charge", periodFrom: "2026-12-01", periodTo: "2026-12-31", dueDate: "2026-12-05", net: 600, vat: 126, currency: "EUR", unitCode: "3.01", propertyName: "Aviatorilor Office Center" },
    ],
    "RON",
    { value: 4.975, date: "2026-12-01" },
  );
  return {
    typeCode: 380, number: invoiceNumber("crp", 41), issueDate: "2026-12-01", dueDate: "2026-12-05", currency: "RON",
    seller, buyer, lines, notes: [rateNote!], payment: { iban: "RO49AAAA1B31007593840000", bank: "Banca Exemplu" }, exemptionReason,
  };
}

describe("UBL invoices under CIUS-RO", () => {
  it("converts EUR charges at the BNR rate and states the rate", () => {
    const inv = decemberInvoice();
    expect(inv.number).toBe("CRP0041");
    expect(inv.lines.map((l) => l.net)).toEqual([24875, 2985]);
    expect(inv.notes![0]).toBe("Curs BNR 4,9750 RON/EUR din 01.12.2026");
    expect(totalsOf(inv)).toEqual({ lines: 27860, vat: 5850.6, total: 33710.6, breakdown: [{ category: "S", pct: 21, taxable: 27860, tax: 5850.6 }] });
  });
  it("rounds VAT per rate, not per line: three lines of 33.33 at 21% give 21.00, not 20.99", () => {
    const lines = [1, 2, 3].map(() => ({ description: "x", quantity: 1, unitCode: "C62", net: 33.33, vatCategory: "S" as const, vatPct: 21 }));
    expect(totalsOf({ lines }).vat).toBe(21);
  });
  it("snaps a charge's VAT to a legal rate, and 0 VAT to exempt rent", () => {
    expect(vatRateOf(1000, 210)).toBe(21);
    expect(vatRateOf(1000, 190.01)).toBe(19);
    expect(vatRateOf(1000, 0)).toBe(0);
    const { lines, exemptionReason } = chargesToLines([{ id: "a", type: "rent", periodFrom: "2026-12-01", periodTo: "2026-12-31", dueDate: "2026-12-01", net: 3000, vat: 0, currency: "RON", unitCode: null, propertyName: "Dorobanți Residence" }], "RON", null);
    expect(lines[0]!.vatCategory).toBe("E");
    expect(exemptionReason).toContain("art. 292 alin. (2) lit. e)");
  });
  it("writes a CIUS-RO invoice that passes the national checks and reads back the same totals", () => {
    const inv = decemberInvoice();
    expect(checkInvoice(inv)).toEqual([]);
    const xml = buildUbl(inv);
    expect(xml).toContain("urn:efactura.mfinante.ro:CIUS-RO:1.0.1");
    expect(xml).toContain("<cbc:CityName>SECTOR1</cbc:CityName>");
    expect(xml).toContain("<cbc:CompanyID>RO12345674</cbc:CompanyID>");
    const back = parseUbl(xml);
    expect([back.number, back.net, back.vat, back.total]).toEqual(["CRP0041", 27860, 5850.6, 33710.6]);
    expect(back.supplier.cui).toBe("12345674");
    expect(back.lines[0]!.from).toBe("2026-12-01");
    if (process.env.EFACTURA_FIXTURES) writeFileSync(`${process.env.EFACTURA_FIXTURES}/invoice.xml`, xml);
  });
  it("invoices a private tenant with 13 zeros and an exempt apartment rent", () => {
    const { lines, exemptionReason } = chargesToLines([{ id: "a", type: "rent", periodFrom: "2026-12-01", periodTo: "2026-12-31", dueDate: "2026-12-01", net: 2500, vat: 0, currency: "RON", unitCode: "A12", propertyName: "Dorobanți Residence" }], "RON", null);
    const inv: EInvoice = { typeCode: 380, number: "LIV0007", issueDate: "2026-12-01", dueDate: "2026-12-10", currency: "RON", seller: { ...seller, name: "Carpathia Living SRL" },
      buyer: { name: "Ana Popescu", cui: null, vatRegistered: false, address: { street: "Calea Dorobanților 120, ap. 12", city: "Sector 1", county: "RO-B" } }, lines, exemptionReason };
    expect(checkInvoice(inv)).toEqual([]);
    const xml = buildUbl(inv);
    expect(xml).toContain("<cbc:CompanyID>0000000000000</cbc:CompanyID>");
    expect(xml).toContain("<cbc:TaxExemptionReason>");
    if (process.env.EFACTURA_FIXTURES) writeFileSync(`${process.env.EFACTURA_FIXTURES}/b2c.xml`, xml);
  });
  it("writes a storno with negative quantities that references the original", () => {
    const inv = decemberInvoice();
    const storno: EInvoice = { ...inv, number: "CRP0041S", lines: inv.lines.map((l) => ({ ...l, quantity: -1, net: -l.net })), preceding: { number: "CRP0041", date: "2026-12-01" } };
    expect(checkInvoice(storno)).toEqual([]);
    const xml = buildUbl(storno);
    expect(xml).toContain("<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>CRP0041</cbc:ID>");
    expect(parseUbl(xml).total).toBe(-33710.6);
    if (process.env.EFACTURA_FIXTURES) writeFileSync(`${process.env.EFACTURA_FIXTURES}/storno.xml`, xml);
  });
  it("an invoice in EUR carries the VAT in RON too", () => {
    const inv: EInvoice = { ...decemberInvoice(), currency: "EUR", ronRate: 4.975, lines: [{ description: "Chirie", quantity: 1, unitCode: "C62", net: 5000, vatCategory: "S", vatPct: 21 }] };
    expect(checkInvoice(inv)).toEqual([]);
    const xml = buildUbl(inv);
    expect(xml).toContain("<cbc:TaxCurrencyCode>RON</cbc:TaxCurrencyCode>");
    expect(xml).toContain('<cbc:TaxAmount currencyID="RON">5223.75</cbc:TaxAmount>');
    expect(checkInvoice({ ...inv, ronRate: null }).map((i) => i.rule)).toEqual(["BR-RO-030"]);
    if (process.env.EFACTURA_FIXTURES) writeFileSync(`${process.env.EFACTURA_FIXTURES}/eur.xml`, xml);
  });
  it("names what is wrong in plain words", () => {
    const bad: EInvoice = { ...decemberInvoice(), number: "ABC", seller: { ...seller, cui: "12345675", address: { street: "", city: "București", county: "RO-B" } } };
    expect(checkInvoice(bad).map((i) => i.rule)).toEqual(["BR-RO-010", "BR-RO-080", "BR-RO-100", "BR-RO-065"]);
  });
});

describe("ANAF answers", () => {
  it("reads an accepted and a rejected upload", () => {
    expect(parseUploadResponse(`<?xml version="1.0"?><header xmlns="mfp:anaf:dgti:spv:respUploadFisier:v1" dateResponse="202612151030" ExecutionStatus="0" index_incarcare="5001120362"/>`)).toEqual({ ok: true, uploadId: "5001120362", errors: [] });
    const r = parseUploadResponse(`<header ExecutionStatus="1"><Errors errorMessage="Fisierul transmis nu este valid. cvc-complex-type.2.4.a"/></header>`);
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain("nu este valid");
  });
  it("reads the four states of a sent invoice", () => {
    expect(parseStatusResponse(`<header stare="ok" id_descarcare="3001474425"/>`)).toEqual({ state: "ok", downloadId: "3001474425", errors: [] });
    expect(parseStatusResponse(`<header stare="nok" id_descarcare="3001474426"/>`).state).toBe("nok");
    expect(parseStatusResponse(`<header stare="in prelucrare"/>`).state).toBe("processing");
    expect(parseStatusResponse(`<header stare="XML cu erori nepreluat de sistem"/>`).state).toBe("rejected");
    expect(parseStatusResponse(`<header><Errors errorMessage="Nu aveti dreptul de inteorgare pentru id_incarcare= 1"/></header>`).state).toBe("error");
  });
  it("reads the message list, and treats 'no messages' as an empty list", () => {
    const list = parseMessageList({ mesaje: [{ data_creare: "202612151030", cif: "12345674", id_solicitare: "5001", detalii: "Factura cu id_incarcare=5001 emisa de cif_emitent=98765438 pentru cif_beneficiar=12345674", tip: "FACTURA PRIMITA", id: "3001" }], serial: "x", cui: "12345674", titlu: "Lista Mesaje" });
    expect(list.messages[0]).toMatchObject({ id: "3001", kind: "received", issuerCif: "98765438", createdAt: "2026-12-15T10:30:00" });
    expect(parseMessageList({ eroare: "Nu exista mesaje in ultimele 60 zile", titlu: "Lista Mesaje" })).toEqual({ messages: [], error: null, pages: null });
    expect(parseMessageList({ eroare: "CIF introdus= 1 nu este un numar" }).error).toContain("nu este un numar");
  });
  it("reads the public validator", () => {
    expect(parseValidation({ stare: "ok", trace_id: "x" })).toEqual({ ok: true, messages: [] });
    expect(parseValidation({ stare: "nok", Messages: [{ message: "E: validari globale eroare: [BR-RO-100]" }] }).messages).toHaveLength(1);
  });
  it("reads a register entry, with the structured Bucharest address and the warnings", () => {
    const f = parseCompany(
      {
        date_generale: { cui: 98765438, denumire: "DANUBE CAPITAL SRL", adresa: "MUNICIPIUL BUCUREŞTI, SECTOR 2, STR. ...", nrRegCom: "J40/9/2010", cod_CAEN: "6820", stare_inregistrare: "INREGISTRAT din data 01.02.2010", statusRO_e_Factura: true },
        inregistrare_scop_Tva: { scpTVA: true, perioade_TVA: [] },
        inregistrare_RTVAI: { statusTvaIncasare: false },
        stare_inactiv: { statusInactivi: true, dataRadiere: "" },
        inregistrare_SplitTVA: { statusSplitTVA: false },
        adresa_sediu_social: { sdenumire_Strada: "Str. Polonă", snumar_Strada: "68", sdenumire_Localitate: "Sector 2 Mun. Bucureşti", scod_JudetAuto: "B", scod_Postal: "010505" },
      },
      "2026-12-18",
    )!;
    expect(f).toMatchObject({ cui: "98765438", county: "RO-B", city: "SECTOR2", street: "Str. Polonă, nr. 68", vatPayer: true, inactive: true, eFactura: true, regCom: "J40/9/2010" });
    expect(companyWarnings(f).map((w) => w.level)).toEqual(["bad"]);
  });
  it("reads a ZIP as ANAF's download returns it", () => {
    const z = zip([{ name: "3001.xml", data: "<Invoice/>" }, { name: "semnatura_3001.xml", data: "<Signature/>" }]);
    expect(unzip(z).map((e) => [e.name, e.data.toString()])).toEqual([["3001.xml", "<Invoice/>"], ["semnatura_3001.xml", "<Signature/>"]]);
  });
});

describe("booking received invoices", () => {
  const props = [
    { id: "P1", name: "Aviatorilor Office Center", address: "Bd. Aviatorilor 8, Sector 1", city: "București" },
    { id: "P2", name: "Floreasca Business Park", address: "Calea Floreasca 169A", city: "București" },
  ];
  it("a saved rule for the supplier wins", () => {
    const s = suggestBooking({ supplierCui: "111", text: "Energie electrica", delivery: null }, [{ supplierCui: "111", propertyId: "P2", costLine: "utilities", recoverable: true, autoBook: true }], props);
    expect(s).toMatchObject({ propertyId: "P2", basis: "rule", autoBook: true });
  });
  it("otherwise the address on the invoice finds the property, and the words find the cost type", () => {
    const s = suggestBooking({ supplierCui: "222", text: "Servicii de curatenie decembrie", delivery: "Calea Floreasca 169A, Sector 1" }, [], props);
    expect(s).toMatchObject({ propertyId: "P2", costLine: "cleaning_security", basis: "address" });
  });
  it("with nothing to go by, it asks", () => {
    expect(suggestBooking({ supplierCui: "333", text: "Diverse", delivery: null }, [], props)).toMatchObject({ propertyId: null, basis: "none" });
  });
});

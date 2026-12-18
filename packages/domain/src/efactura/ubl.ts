import { bucharestSector, COUNTIES, cuiDigits, isValidCui, NO_CNP } from "./ro";
import { all, esc, num, parseXml, path, text, type XmlNode } from "./xml";

/**
 * RO e-Factura invoices in UBL 2.1 under CIUS-RO 1.0.1 (OMF 4092/2022), built on EN 16931.
 * `buildUbl` writes the XML in the element order the UBL 2.1 schema requires; `checkInvoice`
 * runs the Romanian national rules (BR-RO) and the totals rules before anything is sent, so
 * ANAF's own validation is the second check, not the first. `parseUbl` reads invoices received
 * through SPV.
 */
export const CIUS_RO = "urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1";

export type VatCategory = "S" | "E" | "AE" | "O";

/** Rent of immovable property is exempt unless the landlord opted to tax it (art. 292 alin. (3)). */
export const RENT_EXEMPTION_RO = "Scutit de TVA conform art. 292 alin. (2) lit. e) din Codul fiscal";

export interface Address {
  street: string;
  city: string;
  /** ISO 3166-2:RO code such as "RO-CJ" or "RO-B". */
  county: string;
  postal?: string | null;
  country?: string;
}

export interface Party {
  name: string;
  /** CUI digits without "RO". Null for a natural person (invoiced with 13 zeros). */
  cui: string | null;
  vatRegistered: boolean;
  address: Address;
  /** Trade register number and other legal mentions (BT-33), e.g. "J40/123/2020". */
  legalInfo?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface Line {
  description: string;
  /** Extra detail, e.g. the unit and period (BT-154). */
  detail?: string | null;
  quantity: number;
  /** UN/ECE Rec 20: "C62" one, "MON" month, "MTK" square metre. */
  unitCode: string;
  /** Net amount of the line; price = net / quantity. */
  net: number;
  vatCategory: VatCategory;
  vatPct: number;
  period?: { from: string; to: string } | null;
}

export interface EInvoice {
  typeCode: 380 | 381 | 384;
  number: string;
  issueDate: string;
  dueDate?: string | null;
  currency: string;
  /** Required when `currency` is not RON: RON per unit at the BNR rate (BR-RO-030). */
  ronRate?: number | null;
  seller: Party;
  buyer: Party;
  lines: Line[];
  notes?: string[];
  payment?: { iban: string; bank?: string | null; reference?: string | null } | null;
  /** For a storno or credit note: the invoice it corrects. */
  preceding?: { number: string; date: string } | null;
  exemptionReason?: string | null;
}

/** Commercial rounding to cents, half away from zero, stable for values like 1.005. */
export const round2 = (v: number) => {
  const s = Math.sign(v);
  return (s * Math.round(Math.abs(v) * 100 + 1e-7)) / 100;
};
const amt = (v: number) => round2(v).toFixed(2);
const qty = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6))));

export interface VatBreakdown { category: VatCategory; pct: number; taxable: number; tax: number }
export interface Totals { lines: number; vat: number; total: number; breakdown: VatBreakdown[] }

/** VAT per category and rate, rounded per category as EN 16931 BR-S-09 / BR-E-09 require. */
export function totalsOf(inv: Pick<EInvoice, "lines">): Totals {
  const map = new Map<string, VatBreakdown>();
  for (const l of inv.lines) {
    const key = `${l.vatCategory}|${l.vatCategory === "S" ? l.vatPct : 0}`;
    const b = map.get(key) ?? { category: l.vatCategory, pct: l.vatCategory === "S" ? l.vatPct : 0, taxable: 0, tax: 0 };
    b.taxable = round2(b.taxable + round2(l.net));
    map.set(key, b);
  }
  const breakdown = [...map.values()].map((b) => ({ ...b, tax: b.category === "S" ? round2((b.taxable * b.pct) / 100) : 0 }));
  const lines = round2(breakdown.reduce((a, b) => a + b.taxable, 0));
  const vat = round2(breakdown.reduce((a, b) => a + b.tax, 0));
  return { lines, vat, total: round2(lines + vat), breakdown };
}

const taxCategory = (tag: "TaxCategory" | "ClassifiedTaxCategory", cat: VatCategory, pct: number, reason?: string | null) =>
  `<cac:${tag}><cbc:ID>${cat}</cbc:ID>${cat === "O" ? "" : `<cbc:Percent>${qty(cat === "S" ? pct : 0)}</cbc:Percent>`}${
    tag === "TaxCategory" && cat !== "S" && reason ? `<cbc:TaxExemptionReason>${esc(reason)}</cbc:TaxExemptionReason>` : ""
  }<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:${tag}>`;

function cityFor(a: Address) {
  // BR-RO-100: in Bucharest the city is the sector.
  return a.county === "RO-B" ? (bucharestSector(a.city) ?? bucharestSector(a.street) ?? a.city) : a.city;
}

function party(p: Party, role: "seller" | "buyer") {
  const a = p.address;
  const addr = `<cac:PostalAddress><cbc:StreetName>${esc(a.street)}</cbc:StreetName><cbc:CityName>${esc(cityFor(a))}</cbc:CityName>${
    a.postal ? `<cbc:PostalZone>${esc(a.postal)}</cbc:PostalZone>` : ""
  }<cbc:CountrySubentity>${esc(a.county)}</cbc:CountrySubentity><cac:Country><cbc:IdentificationCode>${esc(a.country ?? "RO")}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>`;
  const cui = p.cui ? cuiDigits(p.cui) : null;
  const tax = cui
    ? p.vatRegistered
      ? `<cac:PartyTaxScheme><cbc:CompanyID>RO${cui}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
      : role === "seller"
        ? `<cac:PartyTaxScheme><cbc:CompanyID>${cui}</cbc:CompanyID><cac:TaxScheme><cbc:ID>FC</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
        : ""
    : "";
  const legal = `<cac:PartyLegalEntity><cbc:RegistrationName>${esc(p.name)}</cbc:RegistrationName><cbc:CompanyID>${cui ?? NO_CNP}</cbc:CompanyID>${
    role === "seller" && p.legalInfo ? `<cbc:CompanyLegalForm>${esc(p.legalInfo)}</cbc:CompanyLegalForm>` : ""
  }</cac:PartyLegalEntity>`;
  const contact =
    p.email || p.phone
      ? `<cac:Contact>${p.phone ? `<cbc:Telephone>${esc(p.phone)}</cbc:Telephone>` : ""}${p.email ? `<cbc:ElectronicMail>${esc(p.email)}</cbc:ElectronicMail>` : ""}</cac:Contact>`
      : "";
  return `<cac:Party><cac:PartyName><cbc:Name>${esc(p.name)}</cbc:Name></cac:PartyName>${addr}${tax}${legal}${contact}</cac:Party>`;
}

/** The UBL 2.1 XML of an invoice (380, 384) or credit note (381). */
export function buildUbl(inv: EInvoice): string {
  const isCredit = inv.typeCode === 381;
  const root = isCredit ? "CreditNote" : "Invoice";
  const cur = inv.currency;
  const t = totalsOf(inv);
  const reason = inv.exemptionReason ?? RENT_EXEMPTION_RO;
  const notes = (inv.notes ?? []).filter(Boolean).slice(0, 20).map((n) => `<cbc:Note>${esc(n.slice(0, 300))}</cbc:Note>`).join("");
  const taxTotal = (c: string, factor: number) =>
    `<cac:TaxTotal><cbc:TaxAmount currencyID="${c}">${amt(t.vat * factor)}</cbc:TaxAmount>${
      factor === 1
        ? t.breakdown
            .map((b) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="${c}">${amt(b.taxable)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="${c}">${amt(b.tax)}</cbc:TaxAmount>${taxCategory("TaxCategory", b.category, b.pct, reason)}</cac:TaxSubtotal>`)
            .join("")
        : ""
    }</cac:TaxTotal>`;
  const lineTag = isCredit ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = isCredit ? "CreditedQuantity" : "InvoicedQuantity";
  const lines = inv.lines
    .map((l, i) => {
      const price = l.quantity ? round2(l.net) / l.quantity : round2(l.net);
      return `<cac:${lineTag}><cbc:ID>${i + 1}</cbc:ID><cbc:${qtyTag} unitCode="${esc(l.unitCode)}">${qty(l.quantity)}</cbc:${qtyTag}><cbc:LineExtensionAmount currencyID="${cur}">${amt(l.net)}</cbc:LineExtensionAmount>${
        l.period ? `<cac:InvoicePeriod><cbc:StartDate>${l.period.from}</cbc:StartDate><cbc:EndDate>${l.period.to}</cbc:EndDate></cac:InvoicePeriod>` : ""
      }<cac:Item>${l.detail ? `<cbc:Description>${esc(l.detail.slice(0, 200))}</cbc:Description>` : ""}<cbc:Name>${esc(l.description.slice(0, 100))}</cbc:Name>${taxCategory("ClassifiedTaxCategory", l.vatCategory, l.vatPct)}</cac:Item><cac:Price><cbc:PriceAmount currencyID="${cur}">${Math.abs(price).toFixed(price === round2(price) ? 2 : 4)}</cbc:PriceAmount></cac:Price></cac:${lineTag}>`;
    })
    .join("");
  const foreign = cur !== "RON";
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    `<cbc:CustomizationID>${CIUS_RO}</cbc:CustomizationID>`,
    `<cbc:ID>${esc(inv.number)}</cbc:ID><cbc:IssueDate>${inv.issueDate}</cbc:IssueDate>`,
    !isCredit && inv.dueDate ? `<cbc:DueDate>${inv.dueDate}</cbc:DueDate>` : "",
    `<cbc:${isCredit ? "CreditNoteTypeCode" : "InvoiceTypeCode"}>${inv.typeCode}</cbc:${isCredit ? "CreditNoteTypeCode" : "InvoiceTypeCode"}>`,
    notes,
    `<cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>`,
    foreign ? `<cbc:TaxCurrencyCode>RON</cbc:TaxCurrencyCode>` : "",
    inv.preceding ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(inv.preceding.number)}</cbc:ID><cbc:IssueDate>${inv.preceding.date}</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference>` : "",
    `<cac:AccountingSupplierParty>${party(inv.seller, "seller")}</cac:AccountingSupplierParty>`,
    `<cac:AccountingCustomerParty>${party(inv.buyer, "buyer")}</cac:AccountingCustomerParty>`,
    inv.payment
      ? `<cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>${inv.payment.reference ? `<cbc:PaymentID>${esc(inv.payment.reference)}</cbc:PaymentID>` : ""}<cac:PayeeFinancialAccount><cbc:ID>${esc(inv.payment.iban.replace(/\s+/g, ""))}</cbc:ID>${inv.payment.bank ? `<cbc:Name>${esc(inv.payment.bank)}</cbc:Name>` : ""}</cac:PayeeFinancialAccount></cac:PaymentMeans>`
      : "",
    isCredit && inv.dueDate ? `<cac:PaymentTerms><cbc:Note>${esc(`Scadent ${inv.dueDate}`)}</cbc:Note></cac:PaymentTerms>` : "",
    taxTotal(cur, 1),
    foreign && inv.ronRate ? taxTotal("RON", inv.ronRate) : "",
    `<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="${cur}">${amt(t.lines)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="${cur}">${amt(t.lines)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="${cur}">${amt(t.total)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="${cur}">${amt(t.total)}</cbc:PayableAmount></cac:LegalMonetaryTotal>`,
    lines,
    `</${root}>`,
  ].join("");
}

export interface Issue {
  rule: string;
  en: string;
  ro: string;
}

const LIMIT = (rule: string, label: [string, string], v: string | null | undefined, max: number): Issue[] =>
  v && v.length > max ? [{ rule, en: `${label[0]} is longer than ${max} characters`, ro: `${label[1]} are peste ${max} de caractere` }] : [];

/**
 * The Romanian national rules (BR-RO) and the EN 16931 rules Trackr's data can break, in
 * plain words. An empty list means the invoice can be sent; ANAF validates again on receipt.
 */
export function checkInvoice(inv: EInvoice): Issue[] {
  const out: Issue[] = [];
  const add = (rule: string, en: string, ro: string) => out.push({ rule, en, ro });
  if (!/\d/.test(inv.number)) add("BR-RO-010", "The invoice number must contain a digit", "Numărul facturii trebuie să conțină o cifră");
  if (![380, 381, 384].includes(inv.typeCode)) add("BR-RO-020", "Invoice type must be 380, 381 or 384", "Tipul facturii trebuie să fie 380, 381 sau 384");
  if (inv.currency !== "RON" && !(inv.ronRate && inv.ronRate > 0))
    add("BR-RO-030", "An invoice in another currency needs the VAT in RON: the BNR rate is missing", "O factură în altă monedă are nevoie de TVA în lei: lipsește cursul BNR");
  if (inv.lines.length === 0) add("BR-16", "An invoice needs at least one line", "Factura trebuie să aibă cel puțin o linie");
  if (inv.dueDate && inv.dueDate < inv.issueDate && inv.typeCode !== 381) add("BR-CO", "The due date is before the issue date", "Scadența este înaintea datei facturii");

  for (const [role, p] of [["seller", inv.seller], ["buyer", inv.buyer]] as const) {
    const who: [string, string] = role === "seller" ? ["Your company", "Compania dvs."] : ["The buyer", "Cumpărătorul"];
    if (!p.name.trim()) add(role === "seller" ? "BR-6" : "BR-7", `${who[0]} has no name`, `${who[1]} nu are nume`);
    if (!p.address.street.trim()) add("BR-RO-080", `${who[0]} has no street address`, `${who[1]} nu are adresă (stradă)`);
    if (!p.address.city.trim()) add("BR-RO-090", `${who[0]} has no city`, `${who[1]} nu are localitate`);
    if ((p.address.country ?? "RO") === "RO") {
      if (!COUNTIES.some((c) => c.code === p.address.county))
        add("BR-RO-110", `${who[0]}: the county is missing or not an ISO 3166-2:RO code`, `${who[1]}: județul lipsește sau nu este un cod ISO 3166-2:RO`);
      else if (p.address.county === "RO-B" && !/^SECTOR[1-6]$/.test(cityFor(p.address)))
        add("BR-RO-100", `${who[0]}: a Bucharest address must name the sector (Sector 1 to 6)`, `${who[1]}: o adresă din București trebuie să indice sectorul (1-6)`);
    }
    out.push(
      ...LIMIT("BR-RO-L200", [`${who[0]}'s name`, `Numele (${who[1].toLowerCase()})`], p.name, 200),
      ...LIMIT("BR-RO-L150", [`${who[0]}'s street`, `Strada (${who[1].toLowerCase()})`], p.address.street, 150),
      ...LIMIT("BR-RO-L050", [`${who[0]}'s city`, `Localitatea (${who[1].toLowerCase()})`], p.address.city, 50),
      ...LIMIT("BR-RO-L020", [`${who[0]}'s postal code`, `Codul poștal (${who[1].toLowerCase()})`], p.address.postal, 20),
    );
  }
  if (!inv.seller.cui || !isValidCui(inv.seller.cui))
    add("BR-RO-065", "Your company's CUI is missing or its control digit is wrong", "CUI-ul companiei dvs. lipsește sau cifra de control este greșită");
  if (inv.buyer.cui && !isValidCui(inv.buyer.cui))
    add("BR-RO-120", "The buyer's CUI has a wrong control digit", "CUI-ul cumpărătorului are cifra de control greșită");
  if (inv.payment && !/^RO\d{2}[A-Z]{4}[0-9A-Z]{16}$/.test(inv.payment.iban.replace(/\s+/g, "").toUpperCase()))
    add("BR-61", "The IBAN for payment is not a Romanian IBAN", "IBAN-ul pentru plată nu este un IBAN românesc");
  for (const [i, l] of inv.lines.entries()) {
    if (!l.description.trim()) add("BR-25", `Line ${i + 1} has no description`, `Linia ${i + 1} nu are descriere`);
    if (l.vatCategory === "S" && !(l.vatPct > 0)) add("BR-S-05", `Line ${i + 1} is taxed but has no VAT rate`, `Linia ${i + 1} este taxabilă, dar nu are cotă de TVA`);
    if (l.vatCategory === "S" && !inv.seller.vatRegistered)
      add("BR-S-02", "Your company is not registered for VAT, so it cannot charge VAT", "Compania dvs. nu este înregistrată în scopuri de TVA, deci nu poate factura cu TVA");
    if (!(l.quantity !== 0)) add("BR-22", `Line ${i + 1} has no quantity`, `Linia ${i + 1} nu are cantitate`);
  }
  if ((inv.notes ?? []).length > 20) add("BR-RO-A020", "At most 20 notes are allowed", "Sunt permise cel mult 20 de note");
  return out;
}

export interface ParsedParty {
  name: string | null;
  cui: string | null;
  vatId: string | null;
  street: string | null;
  city: string | null;
  county: string | null;
  postal: string | null;
}

export interface ParsedInvoice {
  kind: "invoice" | "credit_note";
  typeCode: string | null;
  number: string | null;
  issueDate: string | null;
  dueDate: string | null;
  currency: string | null;
  supplier: ParsedParty;
  buyer: ParsedParty;
  delivery: { street: string | null; city: string | null; county: string | null } | null;
  period: { from: string | null; to: string | null } | null;
  notes: string[];
  iban: string | null;
  lines: { description: string; detail: string | null; quantity: number; unitCode: string | null; net: number; vatPct: number | null; vatCategory: string | null; from: string | null; to: string | null }[];
  net: number;
  vat: number;
  total: number;
  payable: number;
}

function parsedParty(p: XmlNode | undefined): ParsedParty {
  const legal = path(p, "PartyLegalEntity");
  const taxes = all(p, "PartyTaxScheme");
  const vatScheme = taxes.find((x) => text(x, "TaxScheme", "ID") === "VAT");
  const vatId = text(vatScheme, "CompanyID");
  const legalId = text(legal, "CompanyID");
  const ident = text(path(p, "PartyIdentification"), "ID");
  return {
    name: text(legal, "RegistrationName") ?? text(p, "PartyName", "Name"),
    cui: cuiDigits(legalId) ?? cuiDigits(vatId) ?? cuiDigits(ident),
    vatId,
    street: text(p, "PostalAddress", "StreetName") ?? text(p, "PostalAddress", "AddressLine", "Line"),
    city: text(p, "PostalAddress", "CityName"),
    county: text(p, "PostalAddress", "CountrySubentity"),
    postal: text(p, "PostalAddress", "PostalZone"),
  };
}

/** Reads a UBL 2.1 invoice or credit note, e.g. one received through SPV. */
export function parseUbl(xml: string): ParsedInvoice {
  const doc = parseXml(xml);
  if (doc.name !== "Invoice" && doc.name !== "CreditNote") throw new Error(`Not a UBL invoice: <${doc.name}>`);
  const credit = doc.name === "CreditNote";
  const sign = credit ? -1 : 1;
  const totals = path(doc, "LegalMonetaryTotal");
  const cur = text(doc, "DocumentCurrencyCode");
  const taxTotals = all(doc, "TaxTotal");
  const vatInDocCurrency = taxTotals.find((t) => path(t, "TaxAmount")?.attrs.currencyID === cur) ?? taxTotals[0];
  const deliveryAddr = path(doc, "Delivery", "DeliveryLocation", "Address");
  const period = path(doc, "InvoicePeriod");
  return {
    kind: credit ? "credit_note" : "invoice",
    typeCode: text(doc, credit ? "CreditNoteTypeCode" : "InvoiceTypeCode"),
    number: text(doc, "ID"),
    issueDate: text(doc, "IssueDate"),
    dueDate: text(doc, "DueDate") ?? text(doc, "PaymentMeans", "PaymentDueDate"),
    currency: cur,
    supplier: parsedParty(path(doc, "AccountingSupplierParty", "Party")),
    buyer: parsedParty(path(doc, "AccountingCustomerParty", "Party")),
    delivery: deliveryAddr ? { street: text(deliveryAddr, "StreetName"), city: text(deliveryAddr, "CityName"), county: text(deliveryAddr, "CountrySubentity") } : null,
    period: period ? { from: text(period, "StartDate"), to: text(period, "EndDate") } : null,
    notes: all(doc, "Note").map((n) => n.text.trim()).filter(Boolean),
    iban: text(doc, "PaymentMeans", "PayeeFinancialAccount", "ID"),
    lines: all(doc, credit ? "CreditNoteLine" : "InvoiceLine").map((l) => {
      const q = path(l, credit ? "CreditedQuantity" : "InvoicedQuantity");
      return {
        description: text(l, "Item", "Name") ?? "",
        detail: text(l, "Item", "Description"),
        quantity: q ? Number(q.text) || 0 : 0,
        unitCode: q?.attrs.unitCode ?? null,
        net: sign * (num(l, "LineExtensionAmount") ?? 0),
        vatPct: num(l, "Item", "ClassifiedTaxCategory", "Percent"),
        vatCategory: text(l, "Item", "ClassifiedTaxCategory", "ID"),
        from: text(l, "InvoicePeriod", "StartDate"),
        to: text(l, "InvoicePeriod", "EndDate"),
      };
    }),
    net: sign * (num(totals, "TaxExclusiveAmount") ?? 0),
    vat: sign * (num(vatInDocCurrency, "TaxAmount") ?? 0),
    total: sign * (num(totals, "TaxInclusiveAmount") ?? 0),
    payable: sign * (num(totals, "PayableAmount") ?? 0),
  };
}

/** The rent-roll template: target fields, header guessing and row validation. Pure. */
import { type FieldDef, guessFields, type Mapping, parsePct } from "./fields";
import { type Cell, cleanText, fold, normalizeTaxId, parseDate, parseNumber, parsePeriod } from "./parse";

export type { FieldDef, Mapping };
export type FieldKey =
  | "tenantName" | "taxId" | "unitCode" | "area" | "rent" | "serviceCharge"
  | "period" | "start" | "end" | "currency" | "vatPct" | "comment"
  | "breakDate" | "guarantee" | "deposit" | "creditGrade" | "sector"
  | "contactName" | "email" | "phone";

export const FIELDS: FieldDef[] = [
  { key: "tenantName", required: true, label: { en: "Tenant name", ro: "Nume chiriaș" }, synonyms: ["nume chirias", "chirias", "tenant name", "tenant", "locatar"] },
  { key: "taxId", required: false, label: { en: "Tax ID (CUI)", ro: "CUI" }, synonyms: ["cui", "cif", "cod fiscal", "tax id", "vat number"] },
  { key: "unitCode", required: false, label: { en: "Unit code", ro: "Cod unitate" }, synonyms: ["cod unitate", "unitate", "unit code", "unit", "spatiu", "nr spatiu"] },
  { key: "area", required: true, label: { en: "Let area (sqm)", ro: "Suprafață închiriată (mp)" }, synonyms: ["suprafata inchiriata", "suprafata", "let area", "area", "gla", "sqm", "mp"] },
  { key: "rent", required: true, label: { en: "Monthly rent, net of VAT", ro: "Chirie lunară, fără TVA" }, synonyms: ["valoare lunara chirie", "chirie lunara", "monthly rent", "chirie", "rent"] },
  { key: "serviceCharge", required: false, label: { en: "Monthly service charge", ro: "Mentenanță lunară" }, synonyms: ["valoare lunara mentenanta", "mentenanta", "service charge", "taxa servicii"] },
  { key: "period", required: false, label: { en: "Lease period: start and end, or end only", ro: "Perioada contractuală" }, synonyms: ["perioada contractuala", "perioada", "lease period", "period"] },
  { key: "start", required: false, label: { en: "Lease start", ro: "Data început" }, synonyms: ["data inceput", "inceput", "lease start", "start date", "start"] },
  { key: "end", required: false, label: { en: "Lease end", ro: "Data sfârșit" }, synonyms: ["data sfarsit", "data expirare", "expirare", "lease end", "end date", "end", "sfarsit"] },
  { key: "currency", required: false, label: { en: "Currency", ro: "Valută" }, synonyms: ["valuta", "moneda", "currency"] },
  { key: "vatPct", required: false, label: { en: "VAT %", ro: "Cota TVA" }, synonyms: ["cota tva", "vat rate"], hint: { en: "Empty: 0% for residential, the organization default for commercial.", ro: "Gol: 0% la rezidențial, cota implicită a organizației la comercial." } },
  { key: "comment", required: false, label: { en: "Comment", ro: "Comentarii" }, synonyms: ["comentarii", "observatii", "comments", "comment", "notes"] },
  { key: "breakDate", required: false, label: { en: "Tenant break date", ro: "Data opțiunii de reziliere" }, synonyms: ["data optiunii de reziliere", "optiune reziliere", "data reziliere", "break date", "break option", "break"], hint: { en: "The first date the tenant may end the lease early. Empty: no break.", ro: "Prima dată la care chiriașul poate rezilia mai devreme. Gol: fără opțiune." } },
  { key: "guarantee", required: false, label: { en: "Bank guarantee", ro: "Scrisoare de garanție bancară" }, synonyms: ["scrisoare de garantie bancara", "scrisoare de garantie", "garantie bancara", "bank guarantee", "guarantee"], hint: { en: "Amount of the bank guarantee, in the lease currency.", ro: "Valoarea scrisorii de garanție, în valuta contractului." } },
  { key: "deposit", required: false, label: { en: "Cash deposit", ro: "Garanție în numerar" }, synonyms: ["garantie in numerar", "depozit garantie", "garantie", "depozit", "cash deposit", "deposit"], hint: { en: "Deposit held, in the lease currency.", ro: "Garanția deținută, în valuta contractului." } },
  { key: "creditGrade", required: false, label: { en: "Tenant credit grade (1-5)", ro: "Nota de credit a chiriașului (1-5)" }, synonyms: ["nota de credit", "nota credit", "rating chirias", "rating", "credit grade", "grade"], hint: { en: "1 very strong, 2 strong, 3 adequate, 4 weak, 5 distressed. From a credit bureau or your own review.", ro: "1 foarte solid, 2 solid, 3 adecvat, 4 slab, 5 în dificultate. De la un birou de credit sau din analiza proprie." } },
  { key: "sector", required: false, label: { en: "Tenant sector", ro: "Domeniul chiriașului" }, synonyms: ["domeniul chiriasului", "domeniu", "cod caen", "caen", "sector", "industry"], hint: { en: "Free text or a CAEN code, for example Retail or 4711.", ro: "Text liber sau cod CAEN, de exemplu Retail sau 4711." } },
  { key: "contactName", required: false, label: { en: "Contact person", ro: "Persoană de contact" }, synonyms: ["persoana de contact", "persoana contact", "contact person", "contact name", "contact"], hint: { en: "Who to write to about rent.", ro: "Cui se scrie despre chirie." } },
  { key: "email", required: false, label: { en: "Contact email", ro: "Email de contact" }, synonyms: ["email de contact", "e-mail", "email", "mail", "adresa email"], hint: { en: "Gets rent reminders when they are switched on.", ro: "Primește notificări de plată, dacă sunt pornite." } },
  { key: "phone", required: false, label: { en: "Contact phone", ro: "Telefon de contact" }, synonyms: ["telefon de contact", "telefon", "tel", "phone", "mobil", "mobile"] },
];

/** Tenant-name cells that mean the space is empty. */
const VACANT = /^(vacant|vacanta|liber|libera|spatiu liber|neinchiriat|neinchiriata|gol|empty|available|disponibil)$/i;

/** Proposes a column for each rent-roll field from the header names. */
export const guessMapping = (headers: string[]): Mapping => guessFields(headers, FIELDS);

export interface RentRollRow {
  rowNo: number;
  tenantName: string;
  taxId: string | null;
  naturalPerson: boolean;
  unitCode: string | null;
  area: number;
  rent: number;
  serviceCharge: number;
  currency: string;
  start: string | null;
  end: string;
  /** VAT % for this lease; null = the default for its type. */
  vatPct: number | null;
  comment: string | null;
  breakDate?: string | null;
  guarantee?: number | null;
  deposit?: number | null;
  creditGrade?: number | null;
  sector?: string | null;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  /** A row that describes empty space: creates the unit, no tenant and no lease. */
  vacant?: boolean;
}

export interface RowIssue {
  rowNo: number;
  column: string | null;
  severity: "error" | "warning";
  code: string;
  message: string;
  raw: Record<string, string>;
}

export interface Validation {
  rows: RentRollRow[];
  issues: RowIssue[];
  skipped: number;
}

export function missingRequired(mapping: Mapping): string[] {
  const out = FIELDS.filter((f) => f.required && mapping[f.key] == null).map((f) => f.key);
  if (mapping.period == null && mapping.end == null) out.push("end");
  return out;
}

export function validateRows(
  sheet: { headers: string[]; rows: { rowNo: number; cells: Cell[] }[]; defaultCurrency: string | null },
  mapping: Mapping,
  opts: { defaultCurrency?: string } = {},
): Validation {
  const rows: RentRollRow[] = [];
  const issues: RowIssue[] = [];
  let skipped = 0;
  const col = (k: FieldKey) => (mapping[k] == null ? null : (sheet.headers[mapping[k]!] ?? null));
  const fallbackCurrency = sheet.defaultCurrency ?? opts.defaultCurrency ?? "EUR";

  for (const r of sheet.rows) {
    const get = (k: FieldKey): Cell => (mapping[k] == null ? null : (r.cells[mapping[k]!] ?? null));
    const raw = Object.fromEntries(sheet.headers.map((h, i) => [h || `col ${i + 1}`, cleanText(r.cells[i] ?? null)]));
    const name = cleanText(get("tenantName"));
    // Totals and footers: no tenant, or a row that only says "Total".
    if (name === "" || /^total\b/i.test(name)) {
      skipped += 1;
      continue;
    }
    const errors: RowIssue[] = [];
    if (VACANT.test(fold(name))) {
      const vacantArea = parseNumber(get("area"));
      if (vacantArea == null || vacantArea <= 0) {
        issues.push({ rowNo: r.rowNo, column: col("area"), severity: "error", code: "bad_area", message: `Area "${cleanText(get("area"))}" is not a positive number`, raw });
      } else {
        rows.push({
          rowNo: r.rowNo, tenantName: name, taxId: null, naturalPerson: false, unitCode: cleanText(get("unitCode")) || null, area: vacantArea,
          rent: 0, serviceCharge: 0, currency: fallbackCurrency, start: null, end: "", vatPct: null, comment: cleanText(get("comment")) || null, vacant: true,
        });
      }
      continue;
    }
    const issue = (severity: "error" | "warning", k: FieldKey, code: string, message: string) =>
      (severity === "error" ? errors : issues).push({ rowNo: r.rowNo, column: col(k), severity, code, message, raw });

    const area = parseNumber(get("area"));
    if (area == null || area <= 0) issue("error", "area", "bad_area", `Area "${cleanText(get("area"))}" is not a positive number`);
    const rent = parseNumber(get("rent"));
    if (rent == null || rent < 0) issue("error", "rent", "bad_rent", `Rent "${cleanText(get("rent"))}" is not a number`);
    const scRaw = get("serviceCharge");
    const sc = scRaw == null || scRaw === "" ? 0 : parseNumber(scRaw);
    if (sc == null || sc < 0) issue("error", "serviceCharge", "bad_service_charge", `Service charge "${cleanText(scRaw)}" is not a number`);

    let start: string | null = null;
    let end: string | null = null;
    if (mapping.period != null && cleanText(get("period")) !== "") {
      const p = parsePeriod(get("period"));
      if (!p) issue("error", "period", "bad_period", `Lease period "${cleanText(get("period"))}" cannot be read as a date or a start-end range`);
      else ({ start, end } = p);
    }
    if (mapping.start != null && cleanText(get("start")) !== "") {
      start = parseDate(get("start"));
      if (!start) issue("error", "start", "bad_date", `Start date "${cleanText(get("start"))}" cannot be read`);
    }
    if (mapping.end != null && cleanText(get("end")) !== "") {
      end = parseDate(get("end"));
      if (!end) issue("error", "end", "bad_date", `End date "${cleanText(get("end"))}" cannot be read`);
    }
    if (!end && !errors.some((e) => e.code === "bad_period" || e.code === "bad_date")) {
      issue("error", mapping.period != null ? "period" : "end", "missing_end", "Lease end date is missing");
    }
    if (start && end && end < start) issue("error", "period", "end_before_start", `Lease ends (${end}) before it starts (${start})`);

    const tax = normalizeTaxId(get("taxId"));
    if (tax.personal) issue("warning", "taxId", "personal_id_dropped", "A personal ID number was found and was not stored");
    else if (tax.checksumOk === false && cleanText(get("taxId")) !== "") {
      if (tax.taxId) issue("warning", "taxId", "tax_id_checksum", `Tax ID "${cleanText(get("taxId"))}" fails the checksum; check for a typo`);
      else issue("warning", "taxId", "tax_id_unreadable", `Tax ID "${cleanText(get("taxId"))}" was not recognised and was not stored`);
    }

    const cur = cleanText(get("currency")).toUpperCase();
    const fromRent = /\b(EUR|RON|USD|LEI)\b/i.exec(cleanText(get("rent")))?.[1]?.toUpperCase();
    const currency = (/^[A-Z]{3}$/.test(cur) ? cur : fromRent === "LEI" ? "RON" : fromRent) ?? fallbackCurrency;
    const vatCell = get("vatPct");
    const vatPct = cleanText(vatCell) === "" ? null : parsePct(vatCell);
    if (cleanText(vatCell) !== "" && vatPct == null) issue("error", "vatPct", "bad_vat", `VAT rate "${cleanText(vatCell)}" is not a percentage`);

    let breakDate: string | null = null;
    if (mapping.breakDate != null && cleanText(get("breakDate")) !== "") {
      breakDate = parseDate(get("breakDate"));
      if (!breakDate) issue("error", "breakDate", "bad_date", `Break date "${cleanText(get("breakDate"))}" cannot be read`);
      else if (end && breakDate >= end) issue("warning", "breakDate", "break_after_end", "The break date is not before the lease end, so it was ignored");
    }
    const amount = (k: "guarantee" | "deposit") => {
      const raw = get(k);
      if (cleanText(raw) === "") return null;
      const n = parseNumber(raw);
      if (n == null || n < 0) issue("error", k, "bad_amount", `"${cleanText(raw)}" is not an amount`);
      return n;
    };
    const guarantee = amount("guarantee");
    const deposit = amount("deposit");
    let creditGrade: number | null = null;
    if (cleanText(get("creditGrade")) !== "") {
      const g = parseNumber(get("creditGrade"));
      if (g == null || !Number.isInteger(g) || g < 1 || g > 5) issue("error", "creditGrade", "bad_grade", `Credit grade "${cleanText(get("creditGrade"))}" must be a whole number from 1 to 5`);
      else creditGrade = g;
    }

    let email: string | null = cleanText(get("email")).toLowerCase() || null;
    if (email && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/.test(email)) {
      issue("warning", "email", "bad_email", `"${email}" is not an email address, so it was not saved`);
      email = null;
    }
    const phone = cleanText(get("phone")).replace(/[^\d+()\s.-]/g, "").slice(0, 40) || null;

    if (errors.length) {
      issues.push(...errors);
      continue;
    }
    rows.push({
      rowNo: r.rowNo, tenantName: name, taxId: tax.taxId, naturalPerson: tax.personal,
      unitCode: cleanText(get("unitCode")) || null, area: area!, rent: rent!, serviceCharge: sc!, currency,
      start, end: end!, vatPct, comment: cleanText(get("comment")) || null,
      breakDate: breakDate && breakDate < end! ? breakDate : null, guarantee, deposit, creditGrade, sector: cleanText(get("sector")) || null,
      contactName: cleanText(get("contactName")).slice(0, 200) || null, email, phone,
    });
  }
  return { rows, issues, skipped };
}

/** The downloadable error report. */
export function issuesToCsv(issues: RowIssue[]): string {
  // A leading = + - @ would be run as a formula by spreadsheet programs; neutralise it.
  const q = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  const lines = [["row", "severity", "column", "code", "message", "row content"].map(q).join(",")];
  for (const i of issues) {
    lines.push([String(i.rowNo), i.severity, i.column ?? "", i.code, i.message, Object.entries(i.raw).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(" | ")].map(q).join(","));
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

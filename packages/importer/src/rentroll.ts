/** The rent-roll template: target fields, header guessing and row validation. Pure. */
import { type Cell, cleanText, fold, normalizeTaxId, parseDate, parseNumber, parsePeriod } from "./parse";

export type FieldKey =
  | "tenantName" | "taxId" | "unitCode" | "area" | "rent" | "serviceCharge"
  | "period" | "start" | "end" | "currency" | "comment";

export interface FieldDef {
  key: FieldKey;
  required: boolean;
  label: { en: string; ro: string };
  /** Folded header names this field is usually called. */
  synonyms: string[];
}

export const FIELDS: FieldDef[] = [
  { key: "tenantName", required: true, label: { en: "Tenant name", ro: "Nume chiriaș" }, synonyms: ["nume chirias", "chirias", "tenant name", "tenant", "locatar"] },
  { key: "taxId", required: false, label: { en: "Tax ID (CUI)", ro: "CUI" }, synonyms: ["cui", "cif", "cod fiscal", "tax id", "vat number"] },
  { key: "unitCode", required: false, label: { en: "Unit code", ro: "Cod unitate" }, synonyms: ["cod unitate", "unitate", "unit code", "unit", "spatiu", "nr spatiu"] },
  { key: "area", required: true, label: { en: "Let area (sqm)", ro: "Suprafață închiriată (mp)" }, synonyms: ["suprafata inchiriata", "suprafata", "let area", "area", "gla", "sqm", "mp"] },
  { key: "rent", required: true, label: { en: "Monthly rent, net of VAT", ro: "Chirie lunară, fără TVA" }, synonyms: ["valoare lunara chirie", "chirie lunara", "monthly rent", "chirie", "rent"] },
  { key: "serviceCharge", required: false, label: { en: "Monthly service charge", ro: "Mentenanță lunară" }, synonyms: ["valoare lunara mentenanta", "mentenanta", "service charge", "taxa servicii"] },
  { key: "period", required: false, label: { en: "Lease period (start-end, or end)", ro: "Perioada contractuală" }, synonyms: ["perioada contractuala", "perioada", "lease period", "period"] },
  { key: "start", required: false, label: { en: "Lease start", ro: "Data început" }, synonyms: ["data inceput", "inceput", "lease start", "start date", "start"] },
  { key: "end", required: false, label: { en: "Lease end", ro: "Data sfârșit" }, synonyms: ["data sfarsit", "data expirare", "expirare", "lease end", "end date", "end", "sfarsit"] },
  { key: "currency", required: false, label: { en: "Currency", ro: "Valută" }, synonyms: ["valuta", "moneda", "currency"] },
  { key: "comment", required: false, label: { en: "Comment", ro: "Comentarii" }, synonyms: ["comentarii", "observatii", "comments", "comment", "notes"] },
];

/** Tenant-name cells that mean the space is empty. */
const VACANT = /^(vacant|vacanta|liber|libera|spatiu liber|neinchiriat|neinchiriata|gol|empty|available|disponibil)$/i;

export type Mapping = Partial<Record<FieldKey, number>>;

/** Proposes a column for each field from the header names; computed columns are never proposed. */
export function guessMapping(headers: string[]): Mapping {
  const folded = headers.map(fold);
  const usable = folded.map((h) => h !== "" && !h.includes("/mp") && !h.includes("/sqm") && !h.startsWith("total") && !h.startsWith("nr crt"));
  const mapping: Mapping = {};
  const taken = new Set<number>();
  for (const pass of ["exact", "prefix"] as const) {
    for (const f of FIELDS) {
      if (mapping[f.key] != null) continue;
      for (const syn of f.synonyms) {
        const i = folded.findIndex((h, idx) => usable[idx] && !taken.has(idx) && (pass === "exact" ? h === syn : h.startsWith(syn)));
        if (i >= 0) {
          mapping[f.key] = i;
          taken.add(i);
          break;
        }
      }
    }
  }
  return mapping;
}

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
  comment: string | null;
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

export function missingRequired(mapping: Mapping): FieldKey[] {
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
          rent: 0, serviceCharge: 0, currency: fallbackCurrency, start: null, end: "", comment: cleanText(get("comment")) || null, vacant: true,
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

    if (errors.length) {
      issues.push(...errors);
      continue;
    }
    rows.push({
      rowNo: r.rowNo, tenantName: name, taxId: tax.taxId, naturalPerson: tax.personal,
      unitCode: cleanText(get("unitCode")) || null, area: area!, rent: rent!, serviceCharge: sc!, currency,
      start, end: end!, comment: cleanText(get("comment")) || null,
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

/** Generic column fields: header matching and cell parsing shared by every import template. Pure. */
import { type Cell, cleanText, fold, normalizeTaxId, parseDate, parseNumber } from "./parse";

export type FieldKind = "text" | "number" | "money" | "date" | "month" | "year" | "bool" | "enum" | "pct" | "taxId" | "currency";

export interface FieldDef {
  key: string;
  required: boolean;
  label: { en: string; ro: string };
  /** Folded header names this field is usually called. The folded labels count too. */
  synonyms: string[];
  kind?: FieldKind;
  /** For kind "enum": stored value -> folded words people write for it. */
  options?: Record<string, string[]>;
  /** A value for the downloadable template's example row. */
  example?: string | number;
  /** One line for the template's instructions sheet. */
  hint?: { en: string; ro: string };
}

export type Mapping = Partial<Record<string, number>>;

const synonymsOf = (f: FieldDef) => [...new Set([...f.synonyms, fold(f.label.ro), fold(f.label.en)].filter(Boolean))];

/** Proposes a column for each field from the header names; computed columns are never proposed. */
export function guessFields(headers: string[], fields: FieldDef[]): Mapping {
  const folded = headers.map(fold);
  const usable = folded.map((h) => h !== "" && !h.includes("/mp") && !h.includes("/sqm") && !h.startsWith("total") && !h.startsWith("nr crt"));
  const mapping: Mapping = {};
  const taken = new Set<number>();
  for (const pass of ["exact", "prefix"] as const) {
    for (const f of fields) {
      if (mapping[f.key] != null) continue;
      for (const syn of synonymsOf(f)) {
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

export const allSynonyms = (fields: FieldDef[]) => fields.flatMap(synonymsOf);

export function missingFields(mapping: Mapping, fields: FieldDef[]): string[] {
  return fields.filter((f) => f.required && mapping[f.key] == null).map((f) => f.key);
}

const MONTHS: Record<string, number> = {
  ian: 1, jan: 1, feb: 2, mar: 3, apr: 4, mai: 5, may: 5, iun: 6, jun: 6, iul: 7, jul: 7,
  aug: 8, sep: 9, oct: 10, noi: 11, nov: 11, dec: 12,
};

/** 3, "03", "mar", "martie", "March", a date, "2027-03" or "03.2027" -> 3. */
export function parseMonth(v: Cell): number | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return v.getUTCMonth() + 1;
  if (typeof v === "number") {
    if (Number.isInteger(v) && v >= 1 && v <= 12) return v;
    const d = parseDate(v);
    return d ? Number(d.slice(5, 7)) : null;
  }
  const s = fold(String(v));
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n <= 12 ? n : null;
  }
  let m = /^(\d{4})[-/. ](\d{1,2})$/.exec(String(v).trim());
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? Number(m[2]) : null;
  m = /^(\d{1,2})[-/. ](\d{4})$/.exec(String(v).trim());
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? Number(m[1]) : null;
  const word = MONTHS[s.slice(0, 3)];
  if (word) return word;
  const d = parseDate(v);
  return d ? Number(d.slice(5, 7)) : null;
}

export function parseBool(v: Cell): boolean | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return v !== 0;
  const s = fold(String(v));
  if (["da", "yes", "y", "true", "1", "x", "adevarat", "recuperabil", "recoverable"].includes(s)) return true;
  if (["nu", "no", "n", "false", "0", "fals", "nerecuperabil", "non recoverable", "not recoverable"].includes(s)) return false;
  return null;
}

/** "21%", "21", "0.21" -> 21. */
export function parsePct(v: Cell): number | null {
  const n = parseNumber(v);
  if (n == null || n < 0) return null;
  const pct = n > 0 && n < 1 ? n * 100 : n;
  return pct <= 100 ? Math.round(pct * 100) / 100 : null;
}

export function parseEnum(v: Cell, options: Record<string, string[]>): string | null {
  if (v == null || v === "") return null;
  const s = fold(String(v));
  for (const [value, words] of Object.entries(options)) {
    if (fold(value) === s || words.some((w) => s === w || s.startsWith(w))) return value;
  }
  return null;
}

export type Parsed = string | number | boolean | null;

/** Parses one cell for a field. `undefined` means "present but unreadable". */
export function parseField(f: FieldDef, v: Cell): Parsed | undefined {
  if (v == null || (typeof v === "string" && v.trim() === "")) return null;
  switch (f.kind ?? "text") {
    case "number":
    case "money":
      return parseNumber(v) ?? undefined;
    case "date":
      return parseDate(v) ?? undefined;
    case "month":
      return parseMonth(v) ?? undefined;
    case "year": {
      const n = parseNumber(v);
      return n != null && Number.isInteger(n) && n >= 1990 && n <= 2150 ? n : undefined;
    }
    case "bool":
      return parseBool(v) ?? undefined;
    case "pct":
      return parsePct(v) ?? undefined;
    case "enum":
      return parseEnum(v, f.options ?? {}) ?? undefined;
    case "taxId": {
      const t = normalizeTaxId(v);
      return t.personal ? null : (t.taxId ?? undefined);
    }
    case "currency": {
      const s = cleanText(v).toUpperCase();
      return s === "LEI" ? "RON" : /^[A-Z]{3}$/.test(s) ? s : undefined;
    }
    default: {
      const s = cleanText(v);
      return s === "" ? null : s.slice(0, 500);
    }
  }
}

export const KIND_HINT: Record<FieldKind, { en: string; ro: string }> = {
  text: { en: "text", ro: "text" },
  number: { en: "number", ro: "număr" },
  money: { en: "amount, net of VAT", ro: "sumă, fără TVA" },
  date: { en: "date, for example 31.12.2026", ro: "dată, de exemplu 31.12.2026" },
  month: { en: "month: 1-12, a month name or 2027-03", ro: "luna: 1-12, numele lunii sau 2027-03" },
  year: { en: "year, for example 2027", ro: "an, de exemplu 2027" },
  bool: { en: "yes or no, da or nu", ro: "da sau nu" },
  enum: { en: "one of the listed values", ro: "una dintre valorile listate" },
  pct: { en: "percentage, for example 21%", ro: "procent, de exemplu 21%" },
  taxId: { en: "tax ID (CUI), with or without RO", ro: "CUI, cu sau fără RO" },
  currency: { en: "currency code: EUR, RON, USD", ro: "cod valută: EUR, RON, USD" },
};

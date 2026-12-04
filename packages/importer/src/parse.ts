/**
 * Cell parsers for spreadsheets as people really type them: units inside numbers
 * ("108MP", "2300 EUR"), decimal commas, dates as text, tax IDs in several shapes.
 * Every parser returns null instead of guessing when a value cannot be read.
 */

export type Cell = string | number | Date | null;

const pad = (n: number) => String(n).padStart(2, "0");

/** "2300 EUR" -> 2300, "926.52 MP." -> 926.52, "5,18" -> 5.18, "1.234,56" -> 1234.56 */
export function parseNumber(v: Cell): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return null;
  let s = String(v).replace(/[^\d,.\-]/g, "").replace(/^[.,]+|[.,]+$/g, "");
  if (!/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Both present: the later one is the decimal separator.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if ((s.match(/\./g) ?? []).length > 1) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function validDate(y: number, m: number, d: number): string | null {
  if (y < 1950 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** One date: dd.mm.yyyy, dd/mm/yyyy, yyyy-mm-dd, a Date, or an Excel serial number. */
export function parseDate(v: Cell): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") {
    if (v < 18_000 || v > 91_000) return null; // Excel serials for 1949..2149
    return new Date(Math.round((v - 25_569) * 86_400_000)).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if (m) return validDate(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

/**
 * A lease period typed in one cell: "28.06.2025-27.06.2031" or just an end date "31.12.2026".
 * A malformed part (for example "312.12.20231") makes the whole cell unreadable rather
 * than being silently reinterpreted.
 */
export function parsePeriod(v: Cell): { start: string | null; end: string } | null {
  if (v == null || v === "") return null;
  if (v instanceof Date || typeof v === "number") {
    const end = parseDate(v);
    return end ? { start: null, end } : null;
  }
  const s = String(v).trim();
  const tokens = s.match(/\d{4}-\d{2}-\d{2}|\d+[./]\d+[./]\d+/g) ?? [];
  const rest = tokens.reduce((acc, t) => acc.replace(t, ""), s).replace(/[\s\-–—]|to|pana la|până la/gi, "");
  if (rest !== "" || tokens.length === 0 || tokens.length > 2) return null;
  const dates = tokens.map((t) => parseDate(t));
  if (dates.some((d) => d == null)) return null;
  return tokens.length === 2 ? { start: dates[0]!, end: dates[1]! } : { start: null, end: dates[0]! };
}

/** Romanian company tax ID (CUI) checksum. */
export function isValidCui(digits: string): boolean {
  if (!/^\d{2,10}$/.test(digits)) return false;
  const key = "753217532";
  const body = digits.slice(0, -1).padStart(9, "0");
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(body[i]) * Number(key[i]);
  const check = ((sum * 10) % 11) % 10;
  return check === Number(digits.at(-1));
}

export interface TaxId {
  /** Digits only, without the RO prefix. Null when empty, unreadable or a personal number. */
  taxId: string | null;
  /** A 13-digit personal number (CNP) was found. It is never stored. */
  personal: boolean;
  checksumOk: boolean | null;
}

export function normalizeTaxId(v: Cell): TaxId {
  if (v == null || v === "") return { taxId: null, personal: false, checksumOk: null };
  let s = typeof v === "number" ? String(Math.trunc(v)) : String(v);
  s = s.toUpperCase().replace(/\.0+$/, "").replace(/[\s.\-/]/g, "").replace(/^RO/, "");
  if (/^\d{13}$/.test(s)) return { taxId: null, personal: true, checksumOk: null };
  if (!/^\d{2,10}$/.test(s)) return { taxId: null, personal: false, checksumOk: false };
  return { taxId: s, personal: false, checksumOk: isValidCui(s) };
}

export const cleanText = (v: Cell): string => (v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim().replace(/\s+/g, " "));

/** Lowercase, no diacritics, single spaces: for matching headers and names. */
export const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9/+]+/g, " ").trim();

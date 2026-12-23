import type { MetricFormat } from "@trackr/domain";
import type { Locale } from "./i18n";

const tag = (l: Locale) => (l === "ro" ? "ro-RO" : "en-GB");
const DASH = "–";

/**
 * 81,700,000 -> "€81.70m"; 5,324 -> "€5,324". Millions always carry two decimals, so a column
 * of figures lines up and "€22.4m" never sits above "€1.34m".
 */
export function money(v: number | null | undefined, cur: string, locale: Locale, opts: { compact?: boolean; digits?: number } = {}) {
  if (v == null || !Number.isFinite(v)) return DASH;
  const compact = opts.compact ?? Math.abs(v) >= 1_000_000;
  const digits = opts.digits ?? (compact ? 2 : 0);
  return new Intl.NumberFormat(tag(locale), {
    style: "currency", currency: cur, notation: compact ? "compact" : "standard",
    maximumFractionDigits: digits, minimumFractionDigits: compact ? digits : Math.min(digits, opts.digits ?? 0),
  }).format(v);
}

export function pct(v: number | null | undefined, locale: Locale, digits = 1) {
  if (v == null || !Number.isFinite(v)) return DASH;
  return new Intl.NumberFormat(tag(locale), { style: "percent", maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
}

export function num(v: number | null | undefined, locale: Locale, digits = 0) {
  if (v == null || !Number.isFinite(v)) return DASH;
  return new Intl.NumberFormat(tag(locale), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v);
}

export function date(v: string | null | undefined, locale: Locale) {
  if (!v) return DASH;
  return new Intl.DateTimeFormat(tag(locale), { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${v.slice(0, 10)}T00:00:00Z`));
}

/** "December 2026": for a page about one month, where "Dec 26" could be read as a day. */
export function monthName(v: string, locale: Locale) {
  return new Intl.DateTimeFormat(tag(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${v.slice(0, 7)}-01T00:00:00Z`));
}

export function monthLabel(v: string, locale: Locale) {
  return new Intl.DateTimeFormat(tag(locale), { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${v.slice(0, 7)}-01T00:00:00Z`));
}

export function metric(v: number | null | undefined, format: MetricFormat, cur: string, locale: Locale) {
  switch (format) {
    case "money": return money(v, cur, locale);
    case "moneyPerSqm": return money(v, cur, locale, { compact: false, digits: 1 });
    case "pct": return pct(v, locale);
    case "years": return v == null ? DASH : `${num(v, locale, 1)}`;
    case "ratio": return v == null ? DASH : `${num(v, locale, 2)}x`;
    case "days": return num(v, locale, 0);
    default: return num(v, locale, 0);
  }
}

/** A signed change, formatted for the unit of the metric: points for percentages, % for money. */
export function delta(cur: number | null, prev: number | null, format: MetricFormat, locale: Locale): { text: string; sign: -1 | 0 | 1 } | null {
  if (cur == null || prev == null || !Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  const d = cur - prev;
  const sign = Math.abs(d) < 1e-9 ? 0 : d > 0 ? 1 : -1;
  const plus = d > 0 ? "+" : "";
  if (format === "pct") return { text: `${plus}${num(d * 100, locale, 1)} ${locale === "ro" ? "pp" : "pts"}`, sign };
  if (format === "years" || format === "ratio") return { text: `${plus}${num(d, locale, 2)}`, sign };
  if (format === "days") return { text: `${plus}${num(d, locale, 0)}`, sign };
  if (prev === 0) return null;
  return { text: `${plus}${pct(d / Math.abs(prev), locale, 1)}`, sign };
}

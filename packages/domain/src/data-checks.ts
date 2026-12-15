import { daysBetween, trailingMonths } from "./dates";
import type { Dataset } from "./types";

/**
 * Checks on the data behind the figures. A number that looks precise but rests on an old
 * valuation or a month of missing invoices does more harm than a visible gap, so every
 * screen and report can say how complete its inputs are.
 *
 * Each check is a fixed rule with a plain reason. "gap": something is missing and a figure
 * is understated or blank. "stale": something exists but is old.
 */
export type CheckLevel = "gap" | "stale";
export type CheckKey = "valuation_old" | "valuation_missing" | "costs_missing" | "budget_missing" | "erv_missing" | "payments_missing";

export interface DataCheck {
  key: CheckKey;
  level: CheckLevel;
  propertyId: string | null;
  /** Count or months, depending on the check; used in the sentence. */
  n: number;
  /** A date the sentence refers to (last valuation, last cost month). */
  since: string | null;
  /** Which figures the gap affects, for the explanation. */
  affects: ("value" | "yield" | "ltv" | "noi" | "budget" | "reversion" | "arrears")[];
}

export const VALUATION_MAX_DAYS = 365;
export const COST_LOOKBACK_MONTHS = 3;

export function dataChecks(ds: Dataset): DataCheck[] {
  const out: DataCheck[] = [];
  const operating = ds.properties.filter((p) => p.type !== "land" && p.type !== "development");
  const recent = trailingMonths(ds.asOf, COST_LOOKBACK_MONTHS);
  const year = ds.asOf.slice(0, 4);
  const hasLeases = new Set(ds.leases.map((l) => l.propertyId));

  for (const p of ds.properties) {
    if (p.value == null || p.valueIsFallback) {
      out.push({ key: "valuation_missing", level: "gap", propertyId: p.id, n: 0, since: null, affects: ["value", "yield", "ltv"] });
    } else if (p.valueDate && daysBetween(p.valueDate, ds.asOf) > VALUATION_MAX_DAYS) {
      out.push({ key: "valuation_old", level: "stale", propertyId: p.id, n: Math.floor(daysBetween(p.valueDate, ds.asOf) / 30.4375), since: p.valueDate, affects: ["value", "yield", "ltv"] });
    }
  }

  for (const p of operating) {
    if (!hasLeases.has(p.id)) continue;
    const costMonths = new Set(ds.expenses.filter((e) => e.propertyId === p.id && e.amount !== 0).map((e) => e.month));
    const missing = recent.filter((m) => !costMonths.has(m));
    if (missing.length > 0) {
      const last = [...costMonths].sort().pop() ?? null;
      out.push({ key: "costs_missing", level: "gap", propertyId: p.id, n: missing.length, since: last ? `${last}-01` : null, affects: ["noi"] });
    }
    if (!ds.budgets.some((b) => b.propertyId === p.id && b.month.startsWith(year))) {
      out.push({ key: "budget_missing", level: "gap", propertyId: p.id, n: Number(year), since: null, affects: ["budget"] });
    }
    const noErv = ds.units.filter((u) => u.propertyId === p.id && u.lettable && u.ervPerSqm == null).length;
    if (noErv > 0) out.push({ key: "erv_missing", level: "gap", propertyId: p.id, n: noErv, since: null, affects: ["reversion"] });
  }

  if (!ds.tracksPayments && ds.leases.length > 0) {
    out.push({ key: "payments_missing", level: "gap", propertyId: null, n: 0, since: null, affects: ["arrears"] });
  }
  return out;
}

/** Share of properties with no open check, for the one-line summary. */
export function dataCompleteness(ds: Dataset, checks: DataCheck[]): { clean: number; total: number } {
  const live = ds.properties;
  const flagged = new Set(checks.map((c) => c.propertyId).filter(Boolean));
  return { clean: live.filter((p) => !flagged.has(p.id)).length, total: live.length };
}

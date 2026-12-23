/**
 * Metric functions. Pure: plain inputs in, numbers out, no database and no clock.
 * Each has one documented definition in METRICS.md and worked examples in test/metrics.test.ts.
 * A metric that cannot be computed (zero denominator) is `null`, never 0 or NaN.
 */
import { addMonths, daysBetween, monthKey, yearsBetween } from "./dates";

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);

// ---------- occupancy ----------

export interface OccUnit { gla: number; lettable: boolean; let: boolean; passingRentMonth: number; ervMonth: number | null }

/** Let GLA / lettable GLA. */
export function physicalOccupancy(units: OccUnit[]): number | null {
  const lettable = units.filter((u) => u.lettable);
  return ratio(sum(lettable.filter((u) => u.let).map((u) => u.gla)), sum(lettable.map((u) => u.gla)));
}

/**
 * Passing rent / (passing rent + ERV of vacant units). Empty units without a market rent are left
 * out, and the page says how many; unknown when no empty unit has one.
 */
export function economicOccupancy(units: OccUnit[]): number | null {
  const lettable = units.filter((u) => u.lettable);
  const empty = lettable.filter((u) => !u.let && u.gla > 0);
  if (empty.length > 0 && empty.every((u) => u.ervMonth == null)) return null;
  const passing = sum(lettable.filter((u) => u.let).map((u) => u.passingRentMonth));
  return ratio(passing, passing + vacancyCostPerMonth(units));
}

/** ERV of vacant lettable units, per month. */
export function vacancyCostPerMonth(units: OccUnit[]): number {
  return sum(units.filter((u) => u.lettable && !u.let).map((u) => u.ervMonth ?? 0));
}

// ---------- rent and reversion ----------

export interface RentLine { passingRentMonth: number; ervMonth: number | null }

/** Sum over let units of (ERV - passing rent), annual. Positive part is under-rented, negative part over-rented. */
export function reversion(lines: RentLine[]) {
  let under = 0;
  let over = 0;
  let passing = 0;
  for (const l of lines) {
    passing += l.passingRentMonth * 12;
    if (l.ervMonth == null) continue;
    const gap = (l.ervMonth - l.passingRentMonth) * 12;
    if (gap > 0) under += gap;
    else over += -gap;
  }
  return { underRented: under, overRented: over, net: under - over, netPct: ratio(under - over, passing) };
}

// ---------- lease term ----------

export interface TermLine { rentMonth: number; end: string; breakDate?: string | null }

/** Rent-weighted average unexpired lease term in years. Expired leases count 0. */
export function wault(lines: TermLine[], asOf: string, to: "expiry" | "break" = "expiry"): number | null {
  const total = sum(lines.map((l) => l.rentMonth));
  if (total <= 0) return null;
  const weighted = sum(
    lines.map((l) => {
      const until = to === "break" && l.breakDate && l.breakDate < l.end ? l.breakDate : l.end;
      return l.rentMonth * yearsBetween(asOf, until);
    }),
  );
  return weighted / total;
}

/** Share of contracted rent ending in each of the next `years` years, plus a final "later" bucket. */
export function expiryProfile(lines: TermLine[], asOf: string, to: "expiry" | "break" = "expiry", years = 5) {
  const total = sum(lines.map((l) => l.rentMonth));
  const buckets = Array.from({ length: years + 1 }, (_, i) => ({
    label: i < years ? `Y${i + 1}` : `Y${years}+`,
    from: addMonths(asOf, i * 12),
    rentAnnual: 0,
    pct: 0,
  }));
  for (const l of lines) {
    const until = to === "break" && l.breakDate && l.breakDate < l.end ? l.breakDate : l.end;
    // Year i covers (asOf + i years, asOf + i+1 years]; anything already ended falls in year 1.
    let idx = 0;
    while (idx < years && until > addMonths(asOf, (idx + 1) * 12)) idx += 1;
    buckets[idx]!.rentAnnual += l.rentMonth * 12;
  }
  for (const b of buckets) b.pct = total > 0 ? b.rentAnnual / (total * 12) : 0;
  return buckets;
}

// ---------- concentration ----------

export interface ShareLine { key: string; label: string; rentMonth: number }

/** Groups rent by key and returns shares of the total, largest first. */
export function shares(lines: ShareLine[]) {
  const total = sum(lines.map((l) => l.rentMonth));
  const map = new Map<string, { key: string; label: string; rentAnnual: number }>();
  for (const l of lines) {
    const e = map.get(l.key) ?? { key: l.key, label: l.label, rentAnnual: 0 };
    e.rentAnnual += l.rentMonth * 12;
    map.set(l.key, e);
  }
  return [...map.values()]
    .map((e) => ({ ...e, pct: total > 0 ? e.rentAnnual / (total * 12) : 0 }))
    .sort((a, b) => b.rentAnnual - a.rentAnnual);
}

/** Rent of the `n` largest tenant groups / total rent. */
export function topNConcentration(lines: ShareLine[], n = 10): number | null {
  const s = shares(lines);
  return s.length ? sum(s.slice(0, n).map((x) => x.pct)) : null;
}

// ---------- collection ----------

/** Cash allocated to charges due in the period / charges due in the period. */
export function collectionRate(rows: { billed: number; collected: number }[]): number | null {
  return ratio(sum(rows.map((r) => r.collected)), sum(rows.map((r) => r.billed)));
}

export interface ArrearsBuckets { d0_30: number; d31_60: number; d61_90: number; d90plus: number; total: number }

/** Unpaid balance of charges past due, bucketed by days overdue. */
export function arrearsAging(charges: { dueDate: string; gross: number; paid: number }[], asOf: string): ArrearsBuckets {
  const b: ArrearsBuckets = { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
  for (const c of charges) {
    const open = c.gross - c.paid;
    const overdue = daysBetween(c.dueDate, asOf);
    if (open <= 0.005 || overdue <= 0) continue;
    if (overdue <= 30) b.d0_30 += open;
    else if (overdue <= 60) b.d31_60 += open;
    else if (overdue <= 90) b.d61_90 += open;
    else b.d90plus += open;
    b.total += open;
  }
  return b;
}

/** Open receivables / charges billed in the trailing 90 days x 90. */
export function dso(openReceivables: number, billedTrailing90: number): number | null {
  const r = ratio(openReceivables, billedTrailing90);
  return r == null ? null : r * 90;
}

// ---------- income and costs ----------

export interface PnlInput { rent: number; serviceChargeIncome: number; otherIncome: number; opex: number; recoverableOpex: number }

/** NOI = rent + other income + service charges recovered - operating expenses. */
export const noi = (p: PnlInput) => p.rent + p.otherIncome + p.serviceChargeIncome - p.opex;

export const opexRatio = (p: PnlInput) => ratio(p.opex, p.rent);
/** Service charges billed / recoverable expenses incurred. */
export const serviceChargeRecovery = (p: PnlInput) => ratio(p.serviceChargeIncome, p.recoverableOpex);
export const opexPerSqm = (opexAnnual: number, gla: number) => ratio(opexAnnual, gla);

// ---------- yields ----------

export const grossYield = (passingRentAnnual: number, gav: number) => ratio(passingRentAnnual, gav);
/** (Passing rent - non-recoverable OPEX) / GAV. */
export const netYield = (passingRentAnnual: number, nonRecoverableOpexAnnual: number, gav: number) =>
  ratio(passingRentAnnual - nonRecoverableOpexAnnual, gav);
export const yieldOnCost = (noiAnnual: number, totalCost: number) => ratio(noiAnnual, totalCost);

// ---------- debt ----------

export const ltv = (principal: number, gav: number) => ratio(principal, gav);
export const dscr = (noiAnnual: number, principal: number, interest: number) => ratio(noiAnnual, principal + interest);
export const icr = (noiAnnual: number, interest: number) => ratio(noiAnnual, interest);

/**
 * Distance from actual to threshold as a share of the threshold; positive is safe.
 * `max` covenants (LTV) must stay at or below the threshold, `min` covenants (DSCR, ICR) at or above.
 */
export function covenantHeadroom(actual: number | null, threshold: number, operator: "max" | "min"): number | null {
  if (actual == null || threshold === 0) return null;
  return operator === "max" ? (threshold - actual) / threshold : (actual - threshold) / threshold;
}

/** Outstanding principal by calendar year of contractual repayment, after the as-of date. */
export function maturityLadder(schedules: { date: string; principal: number }[][], asOf: string) {
  const byYear = new Map<string, number>();
  for (const lines of schedules) {
    for (const l of lines) {
      if (l.date <= asOf) continue;
      const y = l.date.slice(0, 4);
      byYear.set(y, (byYear.get(y) ?? 0) + l.principal);
    }
  }
  return [...byYear.entries()].sort().map(([year, principal]) => ({ year, principal }));
}

// ---------- variance ----------

export function variance(actual: number, budget: number) {
  return { abs: actual - budget, pct: budget !== 0 ? (actual - budget) / Math.abs(budget) : null };
}

/** Change between two values of the same metric, for YoY / QoQ comparisons. */
export function change(current: number | null, previous: number | null) {
  if (current == null || previous == null) return null;
  return { abs: current - previous, pct: previous !== 0 ? (current - previous) / Math.abs(previous) : null };
}

export const monthOf = monthKey;

/**
 * Builds a repayment schedule from a loan's terms, for when the bank's own schedule is not at hand.
 *
 * Interest per period = outstanding balance x annual rate x months in the period / 12
 * (a 30/360 simplification: real bank schedules use actual days and differ by a few euros).
 */
import { addMonths } from "./dates";

export interface ScheduleTerms {
  amount: number;
  /** All-in annual rate in %: the fixed rate, or margin + current reference rate. */
  ratePct: number;
  /** Date of the first repayment. */
  firstPaymentDate: string;
  maturityDate: string;
  frequencyMonths: number;
  type: "linear" | "annuity" | "bullet";
}

export interface ScheduleLine {
  date: string;
  principal: number;
  interest: number;
  balance: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function paymentDates(first: string, maturity: string, frequencyMonths: number): string[] {
  if (first > maturity) return [maturity];
  const out: string[] = [];
  for (let i = 0; ; i++) {
    const d = addMonths(first, i * frequencyMonths);
    if (d >= maturity) break;
    out.push(d);
    if (out.length > 600) break;
  }
  out.push(maturity);
  return out;
}

export function buildSchedule(t: ScheduleTerms): ScheduleLine[] {
  if (!(t.amount > 0) || !(t.frequencyMonths >= 1) || !(t.ratePct >= 0)) return [];
  const dates = paymentDates(t.firstPaymentDate, t.maturityDate, Math.round(t.frequencyMonths));
  const n = dates.length;
  const r = (t.ratePct / 100) * (t.frequencyMonths / 12);
  const annuity = r === 0 ? t.amount / n : (t.amount * r) / (1 - (1 + r) ** -n);
  let balance = t.amount;
  return dates.map((date, i) => {
    const interest = round(balance * r);
    let principal: number;
    if (i === n - 1) principal = balance;
    else if (t.type === "bullet") principal = 0;
    else if (t.type === "linear") principal = round(t.amount / n);
    else principal = round(annuity - interest);
    principal = Math.min(round(principal), round(balance));
    balance = round(balance - principal);
    return { date, principal, interest, balance };
  });
}

/** The all-in rate of a loan: the fixed rate, or margin plus the current reference rate. */
export function allInRate(loan: { rateType: string; fixedRatePct: number | null; marginPct: number | null; baseRatePct: number | null }): number | null {
  if (loan.rateType === "fixed") return loan.fixedRatePct;
  if (loan.marginPct == null) return null;
  return loan.marginPct + (loan.baseRatePct ?? 0);
}

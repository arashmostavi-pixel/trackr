import { budgetNoi, computeKpis, type Dashboard, pnl } from "./compute";
import { addMonths, daysBetween, monthEnd, trailingMonths } from "./dates";
import * as m from "./metrics";
import type { Dataset } from "./types";

/**
 * The monthly portfolio report: the figures a board, a lender or an investor reads once a
 * month. The structure follows common asset-management practice: an executive summary, NOI
 * against budget per property, leasing and expiries, collections, debt and a 12-month
 * outlook. Everything here is computed from the same functions as the dashboard, so the
 * report and the screens always agree.
 *
 * The report month is the last full calendar month before the as-of date: a report dated
 * 15 December covers November, with the year to date running January to November.
 */
export interface NoiVsBudget { noi: number; budget: number | null }

export interface ReportPropertyRow {
  id: string;
  name: string;
  type: string;
  month: NoiVsBudget;
  ytd: NoiVsBudget;
  ttm: NoiVsBudget & { prior: number };
  value: number | null;
  occupancy: number | null;
  arrears: number;
  waultBreak: number | null;
}

export interface ExpiryQuarter { label: string; from: string; to: string; rent: number; pct: number; leases: number }

export interface UpcomingLeaseEvent {
  leaseId: string;
  tenantId: string;
  tenantName: string;
  propertyId: string;
  date: string;
  isBreak: boolean;
  area: number;
  rentAnnual: number;
  renewalStage: string | null;
}

export interface Debtor { tenantId: string; tenantName: string; propertyId: string; arrears: number; over60: number }

export interface MonthlyReport {
  /** YYYY-MM */
  month: string;
  ytdMonths: string[];
  portfolio: { month: NoiVsBudget; ytd: NoiVsBudget; ttm: NoiVsBudget & { prior: number } };
  properties: ReportPropertyRow[];
  expiries: ExpiryQuarter[];
  upcoming: UpcomingLeaseEvent[];
  collections: { month: { billed: number; collected: number }; ttm: { billed: number; collected: number } };
  debtors: Debtor[];
}

const noiFor = (ds: Dataset, ids: string[], months: string[]): NoiVsBudget => ({
  noi: m.noi(pnl(ds, ids, months)),
  budget: budgetNoi(ds, ids, months),
});

export function reportMonth(asOf: string): string {
  return trailingMonths(asOf, 1)[0]!;
}

export function monthlyReport(ds: Dataset, dash: Dashboard): MonthlyReport {
  const month = reportMonth(ds.asOf);
  const ytdMonths = Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => `${month.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`);
  const ttm = trailingMonths(ds.asOf, 12);
  const prior = trailingMonths(ds.asOf, 12, 12);
  const operating = ds.properties.filter((p) => p.type !== "land" && p.type !== "development");
  const ids = operating.map((p) => p.id);
  const kpisById = new Map(dash.properties.map((p) => [p.id, p.kpis]));

  const properties: ReportPropertyRow[] = operating.map((p) => {
    const k = kpisById.get(p.id) ?? computeKpis(ds, new Set([p.id]));
    return {
      id: p.id, name: p.name, type: p.type,
      month: noiFor(ds, [p.id], [month]),
      ytd: noiFor(ds, [p.id], ytdMonths),
      ttm: { ...noiFor(ds, [p.id], ttm), prior: m.noi(pnl(ds, [p.id], prior)) },
      value: p.value, occupancy: k.occPhysical, arrears: k.arrears.total, waultBreak: k.waultBreak,
    };
  });

  // Expiries by calendar quarter for the next two years, on the earlier of break and expiry.
  const leases = ds.leases.filter((l) => ids.includes(l.propertyId));
  const totalRent = leases.reduce((a, l) => a + l.contractedRent * 12, 0);
  const firstQ = (() => {
    const mo = Number(ds.asOf.slice(5, 7));
    const q = Math.floor((mo - 1) / 3);
    return `${ds.asOf.slice(0, 4)}-${String(q * 3 + 1).padStart(2, "0")}-01`;
  })();
  const expiries: ExpiryQuarter[] = Array.from({ length: 8 }, (_, i) => {
    const from = addMonths(firstQ, i * 3);
    const to = monthEnd(addMonths(from, 2));
    const start = i === 0 ? ds.asOf : from;
    const hit = new Map<string, number>();
    for (const l of leases) {
      const d = l.breakDate && l.breakDate < l.end ? l.breakDate : l.end;
      if (d >= start && d <= to) hit.set(l.leaseId, (hit.get(l.leaseId) ?? 0) + l.contractedRent * 12);
    }
    const rent = [...hit.values()].reduce((a, b) => a + b, 0);
    return { label: `Q${Math.floor(Number(from.slice(5, 7)) / 3) + 1} ${from.slice(0, 4)}`, from, to, rent, pct: totalRent ? rent / totalRent : 0, leases: hit.size };
  });

  // Lease ends and breaks in the next six months, one row per lease, largest first.
  const horizon = addMonths(ds.asOf, 6);
  const byLease = new Map<string, UpcomingLeaseEvent>();
  for (const l of leases) {
    const isBreak = !!l.breakDate && l.breakDate < l.end && l.breakDate >= ds.asOf;
    const d = isBreak ? l.breakDate! : l.end;
    if (d < ds.asOf || d > horizon) continue;
    const cur = byLease.get(l.leaseId);
    if (cur) {
      cur.area += l.area;
      cur.rentAnnual += l.contractedRent * 12;
    } else {
      byLease.set(l.leaseId, {
        leaseId: l.leaseId, tenantId: l.tenantId, tenantName: l.tenantName, propertyId: l.propertyId,
        date: d, isBreak, area: l.area, rentAnnual: l.contractedRent * 12, renewalStage: l.renewalStage,
      });
    }
  }
  const upcoming = [...byLease.values()].sort((a, b) => a.date.localeCompare(b.date) || b.rentAnnual - a.rentAnnual);

  const billing = (months: string[]) =>
    ds.billing.filter((b) => ids.includes(b.propertyId) && months.includes(b.month)).reduce((a, b) => ({ billed: a.billed + b.billed, collected: a.collected + b.collected }), { billed: 0, collected: 0 });

  // Largest debtors today, with the part more than 60 days late.
  const names = new Map(ds.leases.map((l) => [l.tenantId, l.tenantName]));
  const debt = new Map<string, Debtor>();
  if (ds.tracksPayments) {
    for (const c of ds.openCharges) {
      const open = c.gross - c.paid;
      const late = daysBetween(c.dueDate, ds.asOf);
      if (open <= 0.005 || late <= 0) continue;
      const d = debt.get(c.tenantId) ?? { tenantId: c.tenantId, tenantName: names.get(c.tenantId) ?? "", propertyId: c.propertyId, arrears: 0, over60: 0 };
      d.arrears += open;
      if (late > 60) d.over60 += open;
      debt.set(c.tenantId, d);
    }
  }

  return {
    month,
    ytdMonths,
    portfolio: {
      month: noiFor(ds, ids, [month]),
      ytd: noiFor(ds, ids, ytdMonths),
      ttm: { ...noiFor(ds, ids, ttm), prior: m.noi(pnl(ds, ids, prior)) },
    },
    properties,
    expiries,
    upcoming,
    collections: { month: billing([month]), ttm: billing(ttm) },
    debtors: [...debt.values()].filter((d) => d.tenantName).sort((a, b) => b.arrears - a.arrears).slice(0, 10),
  };
}


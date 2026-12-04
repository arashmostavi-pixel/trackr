import { trailingMonths } from "../../dates";
import type { Finding, Rule } from "../types";

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export const paymentWorsening: Rule<{ daysWorse: number; unpaidMonths: number }> = {
  key: "payment_worsening",
  version: 1,
  impactClass: "risk",
  title: { en: "Tenant paying later or not at all", ro: "Chiriaș care plătește mai târziu sau deloc" },
  why: {
    en: "Slipping payment is the earliest warning of a default; acting early protects the deposit and the rent.",
    ro: "Întârzierea plăților este primul semn al unui default; acțiunea timpurie protejează garanția și chiria.",
  },
  params: {
    daysWorse: { default: 10, min: 1, max: 90, label: { en: "Days slower than before", ro: "Zile de întârziere în plus" } },
    unpaidMonths: { default: 2, min: 1, max: 12, label: { en: "Unpaid months in a row", ro: "Luni neplătite consecutiv" } },
  },
  evaluate({ ds, params }) {
    const recent = trailingMonths(ds.asOf, 3);
    const earlier = trailingMonths(ds.asOf, 9, 3);
    const lastN = trailingMonths(ds.asOf, params.unpaidMonths);
    const tenants = new Map(ds.leases.map((l) => [l.tenantId, l]));
    const group = <T extends { tenantId: string }>(xs: T[]) => {
      const g = new Map<string, T[]>();
      for (const x of xs) g.set(x.tenantId, [...(g.get(x.tenantId) ?? []), x]);
      return g;
    };
    const statsBy = group(ds.payStats);
    const openBy = group(ds.openCharges);
    const leasesBy = group(ds.leases);
    const out: Finding[] = [];
    for (const [tenantId, lease] of tenants) {
      const stats = statsBy.get(tenantId) ?? [];
      if (!stats.length) continue;
      const days = (months: string[]) =>
        avg(stats.filter((s) => months.includes(s.month) && s.avgDaysToPay != null).map((s) => s.avgDaysToPay!));
      const a = days(recent);
      const b = days(earlier);
      const slower = a != null && b != null && a - b > params.daysWorse;
      const unpaidRun = lastN.every((mo) => stats.some((s) => s.month === mo && s.unpaidCount > 0 && s.paidCount === 0));
      if (!slower && !unpaidRun) continue;
      const arrears = (openBy.get(tenantId) ?? []).reduce((x, c) => x + c.gross - c.paid, 0);
      const annualRent = (leasesBy.get(tenantId) ?? []).reduce((x, l) => x + l.contractedRent * 12, 0);
      out.push({
        ruleKey: this.key, ruleVersion: this.version, entityType: "tenant", entityId: tenantId, propertyId: lease.propertyId,
        impactPerYear: arrears, impactClass: "risk", subject: lease.tenantName,
        evidence: {
          tenant: lease.tenantName, arrears, annualRent, daysToPayRecent: a, daysToPayBefore: b,
          unpaidMonths: unpaidRun ? params.unpaidMonths : 0,
        },
      });
    }
    return out;
  },
};

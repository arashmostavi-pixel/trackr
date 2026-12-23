import { addMonths } from "../../dates";
import type { Finding, Rule } from "../types";

/**
 * Talks under way stay off the list until three months before the end. A signed renewal stays on it
 * until the new end date is recorded: until then every figure still counts the lease as ending.
 */
const TALKS = new Set(["negotiating", "heads_of_terms"]);
const TALKS_BACK_MONTHS = 3;

export const leaseExpiring: Rule<{ monthsAhead: number }> = {
  key: "lease_expiring",
  version: 3,
  impactClass: "risk",
  title: { en: "Lease ending, renewal not agreed", ro: "Contract care expiră, reînnoire nestabilită" },
  why: {
    en: "Rent that ends without a renewal or a new tenant in place turns into vacancy and re-letting cost.",
    ro: "Chiria care se încheie fără reînnoire sau chiriaș nou devine neocupare și cost de reînchiriere.",
  },
  params: {
    monthsAhead: { default: 12, min: 1, max: 36, label: { en: "Months ahead", ro: "Luni în avans" } },
  },
  evaluate({ ds, params }) {
    const horizon = addMonths(ds.asOf, params.monthsAhead);
    const talksHorizon = addMonths(ds.asOf, TALKS_BACK_MONTHS);
    const byLease = new Map<string, Finding>();
    for (const l of ds.leases) {
      const until = l.breakDate && l.breakDate < l.end ? l.breakDate : l.end;
      if (until > horizon || (TALKS.has(l.renewalStage ?? "") && until > talksHorizon)) continue;
      const f = byLease.get(l.leaseId);
      if (f) {
        f.impactPerYear = (f.impactPerYear ?? 0) + l.contractedRent * 12;
        f.evidence.areaSqm = Number(f.evidence.areaSqm) + l.area;
        continue;
      }
      byLease.set(l.leaseId, {
        ruleKey: this.key, ruleVersion: this.version, entityType: "lease", entityId: l.leaseId, propertyId: l.propertyId,
        impactPerYear: l.contractedRent * 12, impactClass: "risk", subject: l.tenantName,
        evidence: {
          tenant: l.tenantName, reference: l.reference, endsOn: until, isBreak: until !== l.end ? 1 : 0,
          areaSqm: l.area, renewalStage: l.renewalStage ?? "none", residential: l.leaseType === "residential" ? 1 : 0,
        },
      });
    }
    return [...byLease.values()];
  },
};

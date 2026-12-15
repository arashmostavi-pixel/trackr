import { addMonths } from "../../dates";
import type { Finding, Rule } from "../types";

const ACTIVE_STAGES = new Set(["negotiating", "heads_of_terms", "signed"]);

export const leaseExpiring: Rule<{ monthsAhead: number }> = {
  key: "lease_expiring",
  version: 1,
  impactClass: "risk",
  title: { en: "Lease ending, no renewal action", ro: "Contract care expiră, fără acțiune de reînnoire" },
  why: {
    en: "Rent that ends without a renewal or a new tenant in place turns into vacancy and re-letting cost.",
    ro: "Chiria care se încheie fără reînnoire sau chiriaș nou devine neocupare și cost de reînchiriere.",
  },
  params: {
    monthsAhead: { default: 12, min: 1, max: 36, label: { en: "Months ahead", ro: "Luni în avans" } },
  },
  evaluate({ ds, params }) {
    const horizon = addMonths(ds.asOf, params.monthsAhead);
    const byLease = new Map<string, Finding>();
    for (const l of ds.leases) {
      const until = l.breakDate && l.breakDate < l.end ? l.breakDate : l.end;
      if (until > horizon || ACTIVE_STAGES.has(l.renewalStage ?? "")) continue;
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

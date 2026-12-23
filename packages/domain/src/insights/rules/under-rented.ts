import type { Finding, Rule } from "../types";

export const underRented: Rule<{ thresholdPct: number }> = {
  key: "under_rented",
  version: 2,
  impactClass: "opportunity",
  title: { en: "Unit let below market rent", ro: "Unitate închiriată sub chiria de piață" },
  why: {
    en: "The gap to market rent is income the property can earn at the next break, expiry or renegotiation.",
    ro: "Diferența față de chiria de piață este venit ce poate fi obținut la următoarea opțiune de reziliere, expirare sau renegociere.",
  },
  params: {
    thresholdPct: { default: 15, min: 1, max: 80, label: { en: "Below ERV by more than (%)", ro: "Sub ERV cu mai mult de (%)" } },
  },
  evaluate({ units, params }) {
    const out: Finding[] = [];
    for (const u of units) {
      if (!u.lease || u.ervGapPct == null || u.ervPerSqm == null || u.rentPerSqm == null) continue;
      if (u.ervGapPct >= -params.thresholdPct / 100) continue;
      const until = u.lease.breakDate && u.lease.breakDate < u.lease.end ? u.lease.breakDate : u.lease.end;
      out.push({
        ruleKey: this.key, ruleVersion: this.version, entityType: "unit", entityId: u.id, propertyId: u.propertyId,
        impactPerYear: (u.ervPerSqm * u.gla - u.lease.contractedRent) * 12, impactClass: "opportunity", subject: `${u.code} · ${u.lease.tenantName}`,
        evidence: {
          unit: u.code, tenant: u.lease.tenantName, rentPerSqm: u.rentPerSqm, ervPerSqm: u.ervPerSqm,
          gapPct: u.ervGapPct, areaSqm: u.gla, capturableFrom: until,
        },
      });
    }
    return out;
  },
};

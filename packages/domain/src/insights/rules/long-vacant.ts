import type { Finding, Rule } from "../types";

export const longVacant: Rule<{ days: number }> = {
  key: "long_vacant",
  version: 1,
  impactClass: "opportunity",
  title: { en: "Long-vacant unit", ro: "Unitate liberă de mult timp" },
  why: {
    en: "Every month a unit stays empty costs its market rent, plus service charges the owner cannot recover.",
    ro: "Fiecare lună în care o unitate rămâne liberă costă chiria de piață, plus taxele de servicii nerecuperate.",
  },
  params: {
    days: { default: 180, min: 30, max: 1095, label: { en: "Vacant for more than (days)", ro: "Liberă de mai mult de (zile)" } },
  },
  evaluate({ units, params }) {
    const out: Finding[] = [];
    for (const u of units) {
      if (u.lease || !u.lettable || u.vacantDays == null || u.vacantDays <= params.days) continue;
      const ervMonth = (u.ervPerSqm ?? 0) * u.gla;
      out.push({
        ruleKey: this.key, ruleVersion: this.version, entityType: "unit", entityId: u.id, propertyId: u.propertyId,
        impactPerYear: ervMonth * 12, impactClass: "opportunity", subject: u.code,
        evidence: {
          unit: u.code, vacantSince: u.vacantSince, vacantDays: u.vacantDays, areaSqm: u.gla,
          ervPerSqm: u.ervPerSqm, lostToDate: (ervMonth * u.vacantDays) / 30.4375,
        },
      });
    }
    return out;
  },
};

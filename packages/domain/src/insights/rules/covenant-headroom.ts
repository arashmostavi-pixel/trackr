import type { Finding, Rule } from "../types";

export const covenantHeadroom: Rule<{ minHeadroomPct: number }> = {
  key: "covenant_headroom",
  version: 1,
  impactClass: "risk",
  title: { en: "Loan covenant headroom is thin", ro: "Marjă redusă față de covenant" },
  why: {
    en: "A breach can trigger cash sweeps, higher margins or early repayment; it is far cheaper to act before the test date.",
    ro: "O încălcare poate declanșa reținerea cash-ului, marje mai mari sau rambursare anticipată; e mult mai ieftin să acționezi înainte de test.",
  },
  params: {
    minHeadroomPct: { default: 15, min: 1, max: 100, label: { en: "Headroom below (%)", ro: "Marjă sub (%)" } },
  },
  evaluate({ covenants, params }) {
    const out: Finding[] = [];
    for (const c of covenants) {
      if (c.headroom == null || c.headroom >= params.minHeadroomPct / 100) continue;
      out.push({
        ruleKey: this.key, ruleVersion: this.version, entityType: "loan_covenant", entityId: c.covenantId, propertyId: null,
        impactPerYear: null, impactClass: "risk", pinned: true, subject: `${c.loanName} · ${c.kind.toUpperCase()}`,
        evidence: { loan: c.loanName, kind: c.kind, actual: c.actual, threshold: c.threshold, headroom: c.headroom, cushion: c.cushion },
      });
    }
    return out;
  },
};

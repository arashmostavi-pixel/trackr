import type { Finding, Rule } from "../types";

export const covenantHeadroom: Rule<{ minHeadroomPct: number }> = {
  key: "covenant_headroom",
  version: 1,
  impactClass: "risk",
  title: { en: "Loan covenant headroom is thin", ro: "Marjă redusă față de covenant" },
  why: {
    en: "A breach can let the bank hold back cash, raise the margin or ask for early repayment. Acting before the test date costs less.",
    ro: "O încălcare îi permite băncii să rețină numerar, să mărească marja sau să ceară rambursarea anticipată. Costă mai puțin să acționezi înainte de data testului.",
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
        evidence: { loanId: c.loanId, loan: c.loanName, kind: c.kind, actual: c.actual, threshold: c.threshold, headroom: c.headroom, cushion: c.cushion },
      });
    }
    return out;
  },
};

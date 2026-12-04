import { pnl } from "../../compute";
import type { Finding, Rule } from "../types";

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

export const yieldBelowPortfolio: Rule<{ bps: number }> = {
  key: "yield_below_portfolio",
  version: 1,
  impactClass: "opportunity",
  title: { en: "Yield below portfolio average", ro: "Randament sub media portofoliului" },
  why: {
    en: "A property earning less on its value than the rest of the portfolio is a candidate for re-letting, cost work or sale.",
    ro: "O proprietate cu randament sub restul portofoliului este candidată la reînchiriere, optimizare de costuri sau vânzare.",
  },
  params: {
    bps: { default: 100, min: 10, max: 1000, label: { en: "Below average by more than (bps)", ro: "Sub medie cu mai mult de (bps)" } },
  },
  evaluate({ ds, dashboard, params }) {
    const avg = dashboard.portfolio.netYield;
    if (avg == null) return [];
    const out: Finding[] = [];
    const values = new Map(ds.properties.map((x) => [x.id, x.value]));
    for (const p of dashboard.properties) {
      const y = p.kpis.netYield;
      const value = values.get(p.id);
      if (y == null || !value || avg - y <= params.bps / 10_000) continue;
      out.push({
        ruleKey: this.key, ruleVersion: this.version, entityType: "property", entityId: p.id, propertyId: p.id,
        impactPerYear: (avg - y) * value, impactClass: "opportunity", subject: p.name,
        evidence: { property: p.name, netYield: y, portfolioNetYield: avg, value },
      });
    }
    return out;
  },
};

export const opexAbovePeers: Rule<{ pct: number; minPeers: number }> = {
  key: "opex_above_peers",
  version: 1,
  impactClass: "opportunity",
  title: { en: "Operating costs above peers", ro: "Costuri de operare peste proprietăți similare" },
  why: {
    en: "Costs per sqm well above similar buildings usually point to a contract to retender or consumption to fix.",
    ro: "Costurile pe mp mult peste clădiri similare indică de obicei un contract de renegociat sau un consum de corectat.",
  },
  params: {
    pct: { default: 20, min: 1, max: 200, label: { en: "Above peer median by more than (%)", ro: "Peste mediana similară cu mai mult de (%)" } },
    minPeers: { default: 3, min: 2, max: 20, label: { en: "Minimum properties of the same type", ro: "Număr minim de proprietăți de același tip" } },
  },
  evaluate({ dashboard, params }) {
    const out: Finding[] = [];
    const byType = new Map<string, typeof dashboard.properties>();
    for (const p of dashboard.properties) {
      if (p.kpis.opexPerSqm == null) continue;
      byType.set(p.type, [...(byType.get(p.type) ?? []), p]);
    }
    for (const peers of byType.values()) {
      // With too few peers a median means nothing; the rule stays silent.
      if (peers.length < params.minPeers) continue;
      const med = median(peers.map((p) => p.kpis.opexPerSqm!));
      for (const p of peers) {
        const v = p.kpis.opexPerSqm!;
        if (med <= 0 || (v - med) / med <= params.pct / 100) continue;
        out.push({
          ruleKey: this.key, ruleVersion: this.version, entityType: "property", entityId: p.id, propertyId: p.id,
          impactPerYear: (v - med) * p.kpis.lettableGla, impactClass: "opportunity", subject: p.name,
          evidence: { property: p.name, opexPerSqm: v, peerMedian: med, peers: peers.length, glaSqm: p.kpis.lettableGla },
        });
      }
    }
    return out;
  },
};

export const serviceChargeUnderRecovered: Rule<{ minPct: number }> = {
  key: "service_charge_under_recovered",
  version: 1,
  impactClass: "opportunity",
  title: { en: "Service charges under-recovered", ro: "Taxe de servicii recuperate insuficient" },
  why: {
    en: "Recoverable costs that are not billed on to tenants come straight out of NOI.",
    ro: "Costurile recuperabile nefacturate chiriașilor scad direct NOI.",
  },
  params: {
    minPct: { default: 90, min: 10, max: 100, label: { en: "Recovery below (%)", ro: "Recuperare sub (%)" } },
  },
  evaluate({ ds, dashboard, params }) {
    const out: Finding[] = [];
    for (const p of dashboard.properties) {
      const r = p.kpis.scRecovery;
      if (r == null || r >= params.minPct / 100) continue;
      const ttm = pnl(ds, [p.id], dashboard.pnl.slice(-12).map((x) => x.month));
      const recoverable = ttm.recoverableOpex;
      const billed = ttm.serviceChargeIncome;
      if (recoverable - billed <= 0) continue;
      out.push({
        ruleKey: this.key, ruleVersion: this.version, entityType: "property", entityId: p.id, propertyId: p.id,
        impactPerYear: recoverable - billed, impactClass: "opportunity", subject: p.name,
        evidence: { property: p.name, recovery: r, recoverable, billed },
      });
    }
    return out;
  },
};

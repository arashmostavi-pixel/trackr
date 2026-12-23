import { computeDashboard, covenantViews, type Dashboard, unitViews } from "../compute";
import type { Dataset } from "../types";
import { covenantHeadroom } from "./rules/covenant-headroom";
import { leaseExpiring } from "./rules/lease-expiring";
import { longVacant } from "./rules/long-vacant";
import { paymentWorsening } from "./rules/payment-worsening";
import { opexAbovePeers, serviceChargeUnderRecovered, yieldBelowPortfolio } from "./rules/property-benchmarks";
import { underRented } from "./rules/under-rented";
import { PLAN_RULES } from "./rules/from-plan";
import type { Finding, Rule } from "./types";

export type { Finding, ImpactClass, ParamSpec, Rule } from "./types";
export * from "./priority";

/** The rule registry. Adding a rule means adding it here; nothing else changes. */
// biome-ignore lint: rules have different parameter shapes
export const RULES: Rule<any>[] = [
  leaseExpiring,
  underRented,
  longVacant,
  paymentWorsening,
  yieldBelowPortfolio,
  opexAbovePeers,
  serviceChargeUnderRecovered,
  covenantHeadroom,
  ...PLAN_RULES,
];

export interface RuleConfig {
  ruleKey: string;
  enabled: boolean;
  params: Record<string, unknown>;
}

/** Merges an organization's overrides onto a rule's defaults; out-of-range or non-numeric values fall back. */
export function resolveParams(rule: Rule, override: Record<string, unknown> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, spec] of Object.entries(rule.params)) {
    const v = Number(override[name]);
    out[name] = Number.isFinite(v) && v >= spec.min && v <= spec.max ? v : spec.default;
  }
  return out;
}

/** Runs every enabled rule and ranks the findings: pinned risks first, then by annual impact. */
export function runInsights(ds: Dataset, configs: RuleConfig[] = [], dashboard?: Dashboard): Finding[] {
  const dash = dashboard ?? computeDashboard(ds);
  const units = unitViews(ds);
  const covenants = covenantViews(ds);
  const findings: Finding[] = [];
  for (const rule of RULES) {
    const cfg = configs.find((c) => c.ruleKey === rule.key);
    if (cfg && !cfg.enabled) continue;
    findings.push(...rule.evaluate({ ds, units, dashboard: dash, covenants, params: resolveParams(rule, cfg?.params) }));
  }
  // A tenant already listed for unpaid months is not listed again for the age of the same debt.
  const owing = new Set(findings.filter((f) => f.ruleKey === "payment_worsening").map((f) => f.entityId));
  return rankFindings(findings.filter((f) => f.ruleKey !== "old_debt" || !owing.has(f.entityId)));
}

export function rankFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || (b.impactPerYear ?? 0) - (a.impactPerYear ?? 0),
  );
}

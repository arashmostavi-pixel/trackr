import type { CovenantView, Dashboard, UnitView } from "../compute";
import type { Dataset } from "../types";

export type ImpactClass = "opportunity" | "risk";

export interface Finding {
  ruleKey: string;
  ruleVersion: number;
  entityType: "lease" | "unit" | "tenant" | "property" | "loan_covenant" | "loan";
  entityId: string;
  propertyId: string | null;
  /** Annual figure in the reporting currency; null when the cost is not an annual income figure. */
  impactPerYear: number | null;
  impactClass: ImpactClass;
  /** Shown first in the risk list regardless of amount. */
  pinned?: boolean;
  /** Short label of what was found, e.g. a unit code or tenant name. */
  subject: string;
  /** The numbers behind the finding, frozen at detection time and shown in the UI. */
  evidence: Record<string, string | number | null>;
}

export interface ParamSpec {
  default: number;
  min: number;
  max: number;
  label: { en: string; ro: string };
}

export interface RuleContext<P> {
  ds: Dataset;
  units: UnitView[];
  dashboard: Dashboard;
  covenants: CovenantView[];
  params: P;
}

/**
 * An insight rule. To add one: create a file exporting a Rule, add it to
 * `RULES` in ./index.ts, and add a test. The engine needs no other change.
 */
export interface Rule<P extends Record<string, number> = Record<string, number>> {
  key: string;
  version: number;
  impactClass: ImpactClass;
  title: { en: string; ro: string };
  why: { en: string; ro: string };
  params: { [K in keyof P]: ParamSpec };
  evaluate(ctx: RuleContext<P>): Finding[];
}

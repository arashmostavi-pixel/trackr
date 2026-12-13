/**
 * The organization's own risk settings: targets and limits for each signal, the leasing
 * assumptions used to turn lease ends into expected costs, and default rates by tenant grade.
 * Stored as one JSON value per organization; anything missing falls back to these defaults.
 */

export type LeasingGroup = "office" | "retail" | "industrial" | "residential" | "other";

/**
 * What happens when a lease ends, as valuers and ARGUS model it: the chance the tenant stays,
 * and if not, the months empty, the rent-free months for the next tenant and the cost to re-let.
 */
export interface LeasingAssumption {
  /** Chance the tenant renews, 0 to 1. */
  renewal: number;
  /** Months empty before a new tenant pays, if the tenant leaves. */
  downtime: number;
  /** Rent-free months given to a new tenant. */
  freeRent: number;
  /** Agent fee and fit-out contribution, as a share of a year's rent. */
  lettingCost: number;
}

export interface RiskSettings {
  /** Per signal: for a target, the level to stay within; for a limit, "close" and "over". */
  thresholds: Record<string, { warn: number; bad?: number }>;
  leasing: Record<LeasingGroup, LeasingAssumption>;
  /** Chance a tenant fails within a year, by credit grade, and for tenants with no grade. */
  pd: { g1: number; g2: number; g3: number; g4: number; g5: number; unrated: number };
  /** Months of unpaid rent before a failed tenant's space is back. */
  recoveryMonths: number;
  /** How many months before a lease ends renewal talks should start. */
  talkMonths: { commercial: number; residential: number };
  /** How many months before a loan ends refinancing should start. */
  refiLeadMonths: number;
}

export const LEASING_GROUPS: LeasingGroup[] = ["office", "retail", "industrial", "residential", "other"];

export const DEFAULT_RISK_SETTINGS: RiskSettings = {
  thresholds: {},
  leasing: {
    office: { renewal: 0.65, downtime: 9, freeRent: 3, lettingCost: 0.15 },
    retail: { renewal: 0.7, downtime: 6, freeRent: 2, lettingCost: 0.12 },
    industrial: { renewal: 0.7, downtime: 6, freeRent: 1, lettingCost: 0.1 },
    residential: { renewal: 0.6, downtime: 1, freeRent: 0, lettingCost: 0.08 },
    other: { renewal: 0.65, downtime: 6, freeRent: 2, lettingCost: 0.12 },
  },
  // Long-run one-year default rates of rated companies, rounded: grade 1 about A, 2 about BBB, 3 about BB, 4 about B, 5 about CCC.
  pd: { g1: 0.001, g2: 0.003, g3: 0.01, g4: 0.04, g5: 0.25, unrated: 0.02 },
  recoveryMonths: 3,
  talkMonths: { commercial: 12, residential: 3 },
  refiLeadMonths: 12,
};

const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : fallback);

/** Stored JSON to complete, valid settings: unknown keys are dropped, bad values replaced by the default. */
export function mergeRiskSettings(raw: unknown): RiskSettings {
  const d = DEFAULT_RISK_SETTINGS;
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof RiskSettings, unknown>>;
  const th: RiskSettings["thresholds"] = {};
  if (r.thresholds && typeof r.thresholds === "object") {
    for (const [k, v] of Object.entries(r.thresholds as Record<string, unknown>)) {
      const o = v as { warn?: unknown; bad?: unknown } | null;
      if (!o || typeof o.warn !== "number" || !Number.isFinite(o.warn)) continue;
      th[k] = { warn: o.warn, ...(typeof o.bad === "number" && Number.isFinite(o.bad) ? { bad: o.bad } : {}) };
    }
  }
  const leasing = {} as RiskSettings["leasing"];
  const rl = (r.leasing ?? {}) as Partial<Record<LeasingGroup, Partial<LeasingAssumption>>>;
  for (const g of LEASING_GROUPS) {
    const x = rl[g] ?? {};
    leasing[g] = {
      renewal: num(x.renewal, 0, 1, d.leasing[g].renewal),
      downtime: num(x.downtime, 0, 60, d.leasing[g].downtime),
      freeRent: num(x.freeRent, 0, 36, d.leasing[g].freeRent),
      lettingCost: num(x.lettingCost, 0, 2, d.leasing[g].lettingCost),
    };
  }
  const rp = (r.pd ?? {}) as Partial<RiskSettings["pd"]>;
  const pd = { g1: num(rp.g1, 0, 1, d.pd.g1), g2: num(rp.g2, 0, 1, d.pd.g2), g3: num(rp.g3, 0, 1, d.pd.g3), g4: num(rp.g4, 0, 1, d.pd.g4), g5: num(rp.g5, 0, 1, d.pd.g5), unrated: num(rp.unrated, 0, 1, d.pd.unrated) };
  const tm = (r.talkMonths ?? {}) as Partial<RiskSettings["talkMonths"]>;
  return {
    thresholds: th, leasing, pd,
    recoveryMonths: num(r.recoveryMonths, 0, 24, d.recoveryMonths),
    talkMonths: { commercial: num(tm.commercial, 0, 36, d.talkMonths.commercial), residential: num(tm.residential, 0, 12, d.talkMonths.residential) },
    refiLeadMonths: num(r.refiLeadMonths, 0, 36, d.refiLeadMonths),
  };
}

export function pdOf(s: RiskSettings, grade: number | null | undefined): number {
  switch (grade) {
    case 1: return s.pd.g1;
    case 2: return s.pd.g2;
    case 3: return s.pd.g3;
    case 4: return s.pd.g4;
    case 5: return s.pd.g5;
    default: return s.pd.unrated;
  }
}

/** The leasing assumption for a lease: residential leases use the residential set, the rest follow the building type. */
export function leasingGroupOf(propertyType: string, leaseType: string): LeasingGroup {
  if (leaseType === "residential") return "residential";
  if (propertyType === "office" || propertyType === "retail" || propertyType === "industrial") return propertyType;
  if (propertyType === "residential") return "residential";
  return "other";
}

/**
 * How the recorded renewal stage changes the chance a tenant stays. Signed is certain and a tenant
 * who said they are leaving is gone; agreed heads of terms and live negotiations raise the
 * assumption to at least 90% and 75%.
 */
export function renewalChance(base: number, stage: string | null | undefined): number {
  switch (stage) {
    case "signed": return 1;
    case "lost": return 0;
    case "heads_of_terms": return Math.max(base, 0.9);
    case "negotiating": return Math.max(base, 0.75);
    default: return base;
  }
}

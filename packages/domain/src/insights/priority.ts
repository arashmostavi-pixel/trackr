import { daysBetween } from "../dates";
import type { Finding, ImpactClass } from "./types";

/**
 * Findings are many; decisions are few. This module turns the raw list into a short,
 * ranked to-do list:
 *
 *  - every finding gets an urgency: "now" (act this month), "soon" (plan this quarter)
 *    or "later" (worth knowing, no deadline);
 *  - findings of the same rule, property and urgency are bundled into one group, so four
 *    long-vacant units in one building are one decision, not four lines;
 *  - groups rank by urgency first, then by money a year.
 *
 * The rules are fixed and explainable; `urgencyReason` says in words why a group sits where it does.
 */
export type Urgency = "now" | "soon" | "later";

export const URGENCY_RANK: Record<Urgency, number> = { now: 0, soon: 1, later: 2 };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);

export interface UrgencyCall { urgency: Urgency; reason: { en: string; ro: string } }

/** Why a single finding is urgent or not. Thresholds are deliberately round and documented in METRICS.md. */
export function urgencyOf(f: Finding, asOf: string): UrgencyCall {
  const e = f.evidence;
  switch (f.ruleKey) {
    case "covenant_headroom": {
      const h = num(e.headroom);
      return h != null && h < 0.1
        ? { urgency: "now", reason: { en: "Less than 10% headroom to a lender's limit", ro: "Sub 10% marjă față de limita creditorului" } }
        : { urgency: "soon", reason: { en: "Headroom to a lender's limit is thin", ro: "Marja față de limita creditorului este mică" } };
    }
    case "payment_worsening": {
      const unpaid = num(e.unpaidMonths) ?? 0;
      const share = (num(e.arrears) ?? 0) / Math.max(1, num(e.annualRent) ?? 0);
      return unpaid > 0 || share >= 0.25
        ? { urgency: "now", reason: { en: "Months of rent unpaid", ro: "Luni de chirie neplătite" } }
        : { urgency: "soon", reason: { en: "Paying later than before", ro: "Plătește mai târziu decât înainte" } };
    }
    case "lease_expiring": {
      const end = str(e.endsOn);
      const days = end ? daysBetween(asOf, end) : 9999;
      // Apartment leases usually run a year and renew as a matter of course: a routine task, not a decision.
      if (e.residential === 1)
        return days <= 60
          ? { urgency: "soon", reason: { en: "Apartment lease ends within 2 months", ro: "Contract de locuință care se încheie în 2 luni" } }
          : { urgency: "later", reason: { en: "Apartment leases usually renew each year", ro: "Contractele de locuință se reînnoiesc de obicei anual" } };
      const stage = str(e.renewalStage) ?? "none";
      if (stage === "signed") return { urgency: days <= 90 ? "now" : "soon", reason: { en: "Renewal signed, new end date not recorded yet", ro: "Reînnoire semnată, noua dată de sfârșit neînregistrată" } };
      if (stage === "lost") return { urgency: days <= 180 ? "now" : "soon", reason: { en: "The tenant is leaving: the space needs a new one", ro: "Chiriașul pleacă: spațiul are nevoie de altul" } };
      if (stage !== "none") {
        return days <= 90
          ? { urgency: "now", reason: { en: "Ends within 3 months, nothing signed yet", ro: "Se încheie în 3 luni, nimic semnat încă" } }
          : { urgency: "soon", reason: { en: "Talks started, nothing signed yet", ro: "Discuții începute, nimic semnat încă" } };
      }
      if (days <= 180) return { urgency: "now", reason: { en: "Ends within 6 months, renewal not started", ro: "Se încheie în 6 luni, reînnoirea nu a început" } };
      if (days <= 365) return { urgency: "soon", reason: { en: "Ends within 12 months", ro: "Se încheie în 12 luni" } };
      return { urgency: "later", reason: { en: "Ends in more than a year", ro: "Se încheie în peste un an" } };
    }
    case "under_rented": {
      const from = str(e.capturableFrom);
      const days = from ? daysBetween(asOf, from) : 9999;
      return days <= 365
        ? { urgency: "soon", reason: { en: "The gap can be closed within a year", ro: "Diferența poate fi recuperată în mai puțin de un an" } }
        : { urgency: "later", reason: { en: "The gap can only be closed later", ro: "Diferența poate fi recuperată doar mai târziu" } };
    }
    case "long_vacant":
      return { urgency: "soon", reason: { en: "Empty space costs rent every month", ro: "Spațiul liber costă chirie în fiecare lună" } };
    case "loan_ending":
    case "hedge_ending":
    case "insurance_ending":
    case "weak_tenant":
    case "old_debt":
    case "seismic_survey":
    case "energy_class": {
      const st = str(e.status);
      const by = str(e.actBy);
      if (st === "decision" || st === "late") return { urgency: "now", reason: { en: "Needs a decision now", ro: "Cere o decizie acum" } };
      if (st === "now") return { urgency: "soon", reason: { en: "The time to start is now", ro: "Acum este momentul de început" } };
      return by && daysBetween(asOf, by) <= 90
        ? { urgency: "soon", reason: { en: "To start within three months", ro: "De început în trei luni" } }
        : { urgency: "later", reason: { en: "Planned, no deadline yet", ro: "Planificat, fără termen încă" } };
    }
    default:
      return { urgency: "later", reason: { en: "A structural point, no deadline", ro: "Un aspect structural, fără termen" } };
  }
}

const AT_STAKE = new Set(["loan_ending", "weak_tenant"]);
/** What a rule's money means: an amount a year, a debt owed once, or a sum at stake. */
export const impactKindOf = (ruleKey: string): "per_year" | "owed" | "at_stake" => (ruleKey === "payment_worsening" || ruleKey === "old_debt" ? "owed" : AT_STAKE.has(ruleKey) ? "at_stake" : "per_year");

export interface FindingGroup {
  /** `${ruleKey}|${propertyId ?? "-"}|${urgency}` */
  key: string;
  ruleKey: string;
  propertyId: string | null;
  impactClass: ImpactClass;
  urgency: Urgency;
  reason: { en: string; ro: string };
  /** What the money means: rent or cost a year, or a sum owed once. They are never added up. */
  impactKind: "per_year" | "owed" | "at_stake";
  /** Sum of the figures; null when no finding in the group has one. */
  impactPerYear: number | null;
  /** Sorted the same way as groups: most urgent, then largest. */
  findings: Finding[];
  pinned: boolean;
}

const byFinding = (asOf: string) => (a: Finding, b: Finding) =>
  URGENCY_RANK[urgencyOf(a, asOf).urgency] - URGENCY_RANK[urgencyOf(b, asOf).urgency] ||
  (b.impactPerYear ?? 0) - (a.impactPerYear ?? 0);

/** Bundles findings by rule and property, then ranks the bundles. Pure: same input, same order. */
export function groupFindings(findings: Finding[], asOf: string): FindingGroup[] {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) {
    // Urgency is part of the key, so the words over a group are true for every line in it.
    const key = `${f.ruleKey}|${f.propertyId ?? "-"}|${urgencyOf(f, asOf).urgency}`;
    const list = groups.get(key);
    if (list) list.push(f);
    else groups.set(key, [f]);
  }
  const out: FindingGroup[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort(byFinding(asOf));
    const top = urgencyOf(sorted[0]!, asOf);
    const amounts = sorted.map((f) => f.impactPerYear).filter((v): v is number => v != null);
    out.push({
      key,
      ruleKey: sorted[0]!.ruleKey,
      propertyId: sorted[0]!.propertyId,
      impactClass: sorted[0]!.impactClass,
      urgency: top.urgency,
      reason: top.reason,
      impactPerYear: amounts.length ? amounts.reduce((a, b) => a + b, 0) : null,
      impactKind: impactKindOf(sorted[0]!.ruleKey),
      findings: sorted,
      pinned: sorted.some((f) => f.pinned),
    });
  }
  return out.sort(
    (a, b) =>
      URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] ||
      Number(b.pinned) - Number(a.pinned) ||
      (b.impactPerYear ?? 0) - (a.impactPerYear ?? 0) ||
      a.key.localeCompare(b.key),
  );
}

/** How many groups and findings sit in each urgency band, with yearly money and debts apart. */
export function urgencyCounts(groups: FindingGroup[]): Record<Urgency, { groups: number; findings: number; impact: number; owed: number }> {
  const zero = () => ({ groups: 0, findings: 0, impact: 0, owed: 0 });
  const out = { now: zero(), soon: zero(), later: zero() };
  for (const g of groups) {
    out[g.urgency].groups += 1;
    out[g.urgency].findings += g.findings.length;
    if (g.impactKind !== "at_stake") out[g.urgency][g.impactKind === "owed" ? "owed" : "impact"] += g.impactPerYear ?? 0;
  }
  return out;
}

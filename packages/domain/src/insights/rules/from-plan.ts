import { actionPlan, type PlanItem, riskProfile } from "../../risk-profile";
import { DEFAULT_RISK_SETTINGS } from "../../risk-settings";
import type { Dataset } from "../../types";
import type { Finding, ImpactClass, Rule } from "../types";

/**
 * Decisions that come from the risk plan (loans ending, hedges, insurance, surveys, weak tenants,
 * old debts) join the same list as the leasing and cost rules, so there is one queue and not two.
 * The plan already says what is happening, what to do next and by when; these rules only carry it.
 */
const cache = new WeakMap<Dataset, PlanItem[]>();
function planOf(ds: Dataset): PlanItem[] {
  let p = cache.get(ds);
  if (!p) {
    p = actionPlan(ds, riskProfile(ds, undefined, { settings: ds.riskSettings ?? DEFAULT_RISK_SETTINGS }));
    cache.set(ds, p);
  }
  return p;
}

type Txt = { en: string; ro: string };
function planRule(key: string, kind: PlanItem["kind"], title: Txt, why: Txt, impactClass: ImpactClass = "risk"): Rule {
  return {
    key, version: 1, impactClass, title, why, params: {},
    evaluate({ ds }) {
      const out: Finding[] = [];
      for (const w of planOf(ds)) {
        if (w.kind !== kind) continue;
        const entity: Pick<Finding, "entityType" | "entityId"> | null = w.loanId ? { entityType: "loan", entityId: w.loanId }
          : w.tenantId ? { entityType: "tenant", entityId: w.tenantId }
          : w.propertyId ? { entityType: "property", entityId: w.propertyId } : null;
        if (!entity) continue;
        out.push({
          ruleKey: key, ruleVersion: 1, ...entity, propertyId: w.loanId ? null : w.propertyId, impactClass, subject: w.title,
          // Money here is an amount at stake or owed, never rent a year, so it is shown but not added to yearly totals.
          impactPerYear: kind === "energy" || kind === "seismic" || kind === "insurance" ? null : w.impact,
          pinned: w.severity === "bad",
          evidence: {
            status: w.status, actBy: w.actBy, eventDate: w.eventDate, impactKind: w.impactKind,
            situationEn: w.situation.en, situationRo: w.situation.ro, nextEn: w.next.en, nextRo: w.next.ro,
          },
        });
      }
      return out;
    },
  };
}

export const loanEnding = planRule("loan_ending", "loan",
  { en: "Loan ending, refinancing to arrange", ro: "Credit care se încheie, refinanțare de pregătit" },
  { en: "Lenders usually need six to twelve months. Starting early leaves time to compare offers and to raise equity if the new loan is smaller.", ro: "Băncile au nevoie de obicei de șase până la douăsprezece luni. Dacă începi devreme, ai timp să compari oferte și să aduni capital dacă noul credit este mai mic." });
export const hedgeEnding = planRule("hedge_ending", "hedge",
  { en: "Interest rate not covered", ro: "Dobândă neacoperită" },
  { en: "Floating interest without a cap or swap moves with the market, and interest cover moves with it.", ro: "Dobânda variabilă fără cap sau swap se mișcă odată cu piața, iar acoperirea dobânzii odată cu ea." });
export const insuranceEnding = planRule("insurance_ending", "insurance",
  { en: "Building insurance ending", ro: "Asigurarea clădirii expiră" },
  { en: "Loan agreements require cover at all times, and a loss without it falls on the owner.", ro: "Contractele de credit cer asigurare permanentă, iar o pagubă neasigurată o suportă proprietarul." });
export const seismicSurvey = planRule("seismic_survey", "seismic",
  { en: "Seismic survey", ro: "Expertiză seismică" },
  { en: "Lenders, insurers and buyers ask for the seismic class of older buildings.", ro: "Creditorii, asigurătorii și cumpărătorii cer clasa de risc seismic a clădirilor vechi." });
export const energyClass = planRule("energy_class", "energy",
  { en: "Low energy class", ro: "Clasă energetică scăzută" },
  { en: "The least efficient buildings are the first that EU rules ask to improve.", ro: "Clădirile cele mai puțin eficiente sunt primele pe care regulile UE cer să le îmbunătățești." });
export const weakTenant = planRule("weak_tenant", "tenant",
  { en: "Large tenant with a weak credit grade", ro: "Chiriaș mare cu notă de credit slabă" },
  { en: "If a tenant with a large share of the rent fails, several months of income go with it.", ro: "Dacă un chiriaș cu o pondere mare din chirie intră în dificultate, se pierd mai multe luni de venit." });
export const oldDebt = planRule("old_debt", "arrears",
  { en: "Rent more than 90 days late", ro: "Chirie cu peste 90 de zile întârziere" },
  { en: "The older a debt, the less of it is recovered.", ro: "Cu cât o datorie este mai veche, cu atât se recuperează mai puțin din ea." });

export const PLAN_RULES = [loanEnding, hedgeEnding, insuranceEnding, seismicSurvey, energyClass, weakTenant, oldDebt];

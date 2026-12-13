/**
 * The Risks tab: what a lender's risk department and a portfolio manager check, for a
 * portfolio, one property or one unit. Pure and deterministic. Every figure is a plain
 * formula over the dataset, every colour a fixed threshold listed in RISK_TAB_INDICATORS.
 * Sources and reasoning: docs/risk-research.md.
 */
import { addDays, addMonths, daysBetween, trailingMonths, yearsBetween } from "./dates";
import { computeKpis, type Dashboard, debtService, type Kpis, loanBalance, pnl, unitViews } from "./compute";
import * as m from "./metrics";
import { type RiskLevel, riskLevel } from "./risk";
import type { Dataset, LeaseRow, LoanRow, PropertyRow } from "./types";

type Txt = { en: string; ro: string };
const T = (en: string, ro: string): Txt => ({ en, ro });
/** "1 month", "5 months"; Romanian adds "de" from 20: "1 lună", "5 luni", "24 de luni". */
export const monthsText = (n: number): Txt => ({
  en: n === 1 ? "1 month" : `${n} months`,
  ro: n === 1 ? "1 lună" : n % 100 >= 20 || (n >= 100 && n % 100 === 0) ? `${n} de luni` : `${n} luni`,
});

// ---------- indicators ----------

export type RiskFamily = "leverage" | "refinancing" | "rates" | "income" | "asset" | "physical";

export const RISK_FAMILIES: { key: RiskFamily; name: Txt; question: Txt }[] = [
  { key: "leverage", name: T("Leverage and debt service", "Îndatorare și serviciul datoriei"), question: T("Does the rent pay the debt, and how far can value fall?", "Acoperă chiria datoria și cât poate scădea valoarea?") },
  { key: "refinancing", name: T("Refinancing", "Refinanțare"), question: T("Can each loan be repaid or refinanced when it ends?", "Poate fi rambursat sau refinanțat fiecare credit la scadență?") },
  { key: "rates", name: T("Interest rates and currency", "Dobânzi și curs valutar"), question: T("What happens when rates rise or the currency moves?", "Ce se întâmplă când cresc dobânzile sau se mișcă cursul?") },
  { key: "income", name: T("Income and tenants", "Venituri și chiriași"), question: T("Where could rent stop?", "Unde s-ar putea opri chiria?") },
  { key: "asset", name: T("Asset and collateral", "Active și garanții"), question: T("Is the value reliable and spread out?", "Este valoarea sigură și diversificată?") },
  { key: "physical", name: T("Physical and regulatory", "Risc fizic și reglementar"), question: T("Could an earthquake, flood or energy rule hit the buildings?", "Pot un cutremur, o inundație sau o regulă de energie afecta clădirile?") },
];

export type RiskKey =
  | "ltv" | "icr" | "dscr" | "debtYield" | "breakEven" | "covenantHeadroom"
  | "due24" | "exitLtv" | "refiGap"
  | "unhedged" | "icrPlus200" | "fxMismatch"
  | "incomeAtRisk" | "waultBreak" | "topTenant" | "weakTenants" | "securityMonths" | "overRented" | "arrears90"
  | "vacancy" | "longVacancy" | "valuationAge" | "largestAsset"
  | "seismic" | "epc" | "insurance" | "flood";

export type RiskFormat = "pct" | "ratio" | "years" | "months";

export interface RiskTabIndicator {
  key: RiskKey;
  family: RiskFamily;
  format: RiskFormat;
  worse: "above" | "below";
  warn: number;
  bad: number;
  /** Shown in the property heatmap. */
  heat: boolean;
  name: Txt;
  short: Txt;
  rule: Txt;
}

const I = (key: RiskKey, family: RiskFamily, format: RiskFormat, worse: "above" | "below", warn: number, bad: number, heat: boolean, name: Txt, short: Txt, rule: Txt): RiskTabIndicator =>
  ({ key, family, format, worse, warn, bad, heat, name, short, rule });

export const RISK_TAB_INDICATORS: RiskTabIndicator[] = [
  I("ltv", "leverage", "pct", "above", 0.6, 0.75, true, T("Loan to value (LTV)", "Credit raportat la valoare (LTV)"), T("LTV", "LTV"),
    T("Loan balance / value of the properties securing it. Watch from 60%, act above 75%.", "Soldul creditului / valoarea proprietăților aduse în garanție. Atenție de la 60%, acționează peste 75%.")),
  I("icr", "leverage", "ratio", "below", 2.0, 1.5, true, T("Interest cover (ICR)", "Acoperirea dobânzii (ICR)"), T("ICR", "ICR"),
    T("NOI / interest paid over the last 12 months. Watch below 2.0x, act below 1.5x.", "NOI / dobânda plătită în ultimele 12 luni. Atenție sub 2,0x, acționează sub 1,5x.")),
  I("dscr", "leverage", "ratio", "below", 1.25, 1.1, false, T("Debt service cover (DSCR)", "Acoperirea serviciului datoriei (DSCR)"), T("DSCR", "DSCR"),
    T("NOI / principal and interest paid over the last 12 months. Watch below 1.25x, act below 1.10x.", "NOI / principal și dobândă plătite în ultimele 12 luni. Atenție sub 1,25x, acționează sub 1,10x.")),
  I("debtYield", "leverage", "pct", "below", 0.1, 0.08, true, T("Debt yield", "Randamentul datoriei"), T("Debt yield", "Rand. datorie"),
    T("NOI over 12 months / loan balance. It does not depend on the interest rate. Watch below 10%, act below 8%.", "NOI pe 12 luni / soldul creditului. Nu depinde de dobândă. Atenție sub 10%, acționează sub 8%.")),
  I("breakEven", "leverage", "pct", "above", 0.8, 0.9, false, T("Break-even occupancy", "Grad de ocupare la pragul de rentabilitate"), T("Break-even", "Prag"),
    T("Operating costs and loan payments over 12 months / income with every space let at market rent. Watch above 80%, act above 90%.", "Costurile de operare și ratele pe 12 luni / venitul cu toate spațiile închiriate la chiria de piață. Atenție peste 80%, acționează peste 90%.")),
  I("covenantHeadroom", "leverage", "pct", "below", 0.1, 0, false, T("Tightest covenant headroom", "Cea mai mică marjă față de covenant"), T("Headroom", "Marjă"),
    T("Distance to the closest bank limit, as a share of the limit. Watch below 10%, act when the limit is breached.", "Distanța până la cea mai apropiată limită a băncii, ca procent din limită. Atenție sub 10%, acționează când limita e depășită.")),

  I("due24", "refinancing", "pct", "above", 0.25, 0.5, true, T("Debt due within 24 months", "Datorie scadentă în 24 de luni"), T("Due 24m", "Scad. 24 luni"),
    T("Balance of loans that end within 24 months / total balance. Watch from 25%, act above 50%.", "Soldul creditelor care se termină în 24 de luni / soldul total. Atenție de la 25%, acționează peste 50%.")),
  I("exitLtv", "refinancing", "pct", "above", 0.6, 0.75, true, T("LTV at maturity", "LTV la scadență"), T("Exit LTV", "LTV final"),
    T("Balance still owed when the loan ends / today's value of its security. Watch from 60%, act above 75%.", "Soldul rămas la scadența creditului / valoarea de azi a garanției. Atenție de la 60%, acționează peste 75%.")),
  I("refiGap", "refinancing", "pct", "above", 0.001, 0.1, true, T("Equity needed to refinance", "Capital necesar la refinanțare"), T("Refi gap", "Deficit refin."),
    T("Balance at maturity that a new loan would not cover under the refinancing test, as a share of that balance. Watch when above 0, act above 10%.", "Partea din soldul de la scadență pe care un credit nou nu ar acoperi-o la testul de refinanțare, ca procent din acel sold. Atenție peste 0, acționează peste 10%.")),

  I("unhedged", "rates", "pct", "above", 0.25, 0.5, true, T("Unhedged floating debt", "Datorie variabilă neacoperită"), T("Unhedged", "Neacoperit"),
    T("Floating-rate balance with no swap or cap / total balance. A loan with no hedge recorded counts as unhedged. Watch from 25%, act above 50%.", "Soldul cu dobândă variabilă fără swap sau cap / soldul total. Un credit fără acoperire înregistrată contează ca neacoperit. Atenție de la 25%, acționează peste 50%.")),
  I("icrPlus200", "rates", "ratio", "below", 1.5, 1.2, false, T("Interest cover if rates rise 2 points", "Acoperirea dobânzii la +2 puncte"), T("ICR +2pp", "ICR +2pp"),
    T("ICR with unhedged floating debt repriced 2 percentage points higher. Watch below 1.5x, act below 1.2x.", "ICR cu datoria variabilă neacoperită la o dobândă mai mare cu 2 puncte procentuale. Atenție sub 1,5x, acționează sub 1,2x.")),
  I("fxMismatch", "rates", "pct", "above", 0.25, 0.5, false, T("Currency mismatch", "Nepotrivire valutară"), T("FX gap", "Dif. valută"),
    T("Share of debt in a currency the rent is not set in. Watch from 25%, act above 50%.", "Ponderea datoriei într-o valută în care nu este stabilită chiria. Atenție de la 25%, acționează peste 50%.")),

  I("incomeAtRisk", "income", "pct", "above", 0.15, 0.3, true, T("Income at risk in 12 months", "Venit expus în 12 luni"), T("At risk", "Expus"),
    T("Rent of commercial leases that end or can break within 12 months, and of any lease whose tenant is graded 4 or 5 or owes more than a month's rent. Each lease counts once. One-year residential leases are normal, so their end dates do not count. Watch from 15%, act above 30%.", "Chiria contractelor comerciale care expiră sau pot fi reziliate în 12 luni și a oricărui contract al cărui chiriaș are nota 4 sau 5 sau datorează mai mult de o lună de chirie. Fiecare contract contează o dată. Contractele rezidențiale de un an sunt normale, deci expirarea lor nu contează. Atenție de la 15%, acționează peste 30%.")),
  I("waultBreak", "income", "years", "below", 3, 1.5, true, T("Lease length to first break", "Durata până la prima reziliere posibilă"), T("WAULT", "WAULT"),
    T("Rent-weighted years until each commercial lease ends or the tenant can first break it. Residential leases are left out. Watch below 3 years, act below 1.5.", "Anii, ponderați cu chiria, până la expirarea fiecărui contract comercial sau prima opțiune de reziliere a chiriașului. Contractele rezidențiale nu intră. Atenție sub 3 ani, acționează sub 1,5.")),
  I("topTenant", "income", "pct", "above", 0.2, 0.4, true, T("Largest tenant", "Cel mai mare chiriaș"), T("Top tenant", "Primul chiriaș"),
    T("Share of rent paid by the largest tenant group. Watch from 20%, act above 40%.", "Ponderea chiriei plătite de cel mai mare grup de chiriași. Atenție de la 20%, acționează peste 40%.")),
  I("weakTenants", "income", "pct", "above", 0.1, 0.25, true, T("Rent from weak tenants", "Chirie de la chiriași slabi"), T("Weak", "Slabi"),
    T("Share of rent from tenants graded 4 (weak) or 5 (distressed). Watch from 10%, act above 25%.", "Ponderea chiriei de la chiriași cu nota 4 (slab) sau 5 (în dificultate). Atenție de la 10%, acționează peste 25%.")),
  I("securityMonths", "income", "months", "below", 3, 1, false, T("Deposits and guarantees held", "Garanții deținute"), T("Security", "Garanții"),
    T("Deposits and bank or parent guarantees held / monthly rent, in months of rent. Watch below 3 months, act below 1.", "Depozitele și garanțiile bancare sau ale grupului / chiria lunară, în luni de chirie. Atenție sub 3 luni, acționează sub 1.")),
  I("overRented", "income", "pct", "above", 0.05, 0.15, false, T("Rent above market", "Chirie peste piață"), T("Over-rented", "Peste piață"),
    T("Rent above market rent, at risk when the lease is renewed, as a share of rent. Watch from 5%, act above 15%.", "Chiria peste nivelul pieței, expusă la reînnoire, ca procent din chirie. Atenție de la 5%, acționează peste 15%.")),
  I("arrears90", "income", "pct", "above", 0.01, 0.03, false, T("Rent more than 90 days late", "Chirie cu peste 90 de zile întârziere"), T("90+ days", "90+ zile"),
    T("Unpaid amounts more than 90 days past due / a year's rent. Watch from 1%, act above 3%.", "Sume neplătite cu peste 90 de zile peste scadență / chiria pe un an. Atenție de la 1%, acționează peste 3%.")),

  I("vacancy", "asset", "pct", "above", 0.05, 0.15, true, T("Empty space", "Spațiu liber"), T("Vacancy", "Neocupat"),
    T("Lettable area that is not let. Watch from 5%, act above 15%.", "Suprafața închiriabilă neînchiriată. Atenție de la 5%, acționează peste 15%.")),
  I("longVacancy", "asset", "pct", "above", 0.02, 0.05, false, T("Empty for more than 12 months", "Liber de peste 12 luni"), T("Long empty", "Liber lung"),
    T("Lettable area empty for more than 12 months / lettable area. Watch from 2%, act above 5%.", "Suprafața liberă de peste 12 luni / suprafața închiriabilă. Atenție de la 2%, acționează peste 5%.")),
  I("valuationAge", "asset", "months", "above", 12, 24, true, T("Age of valuation", "Vechimea evaluării"), T("Valuation", "Evaluare"),
    T("Months since the latest valuation, weighted by value. Watch beyond 12 months, act beyond 24.", "Luni de la cea mai recentă evaluare, ponderate cu valoarea. Atenție peste 12 luni, acționează peste 24.")),
  I("largestAsset", "asset", "pct", "above", 0.25, 0.4, false, T("Largest asset", "Cel mai mare activ"), T("Top asset", "Primul activ"),
    T("Share of total value in the single most valuable property. Watch from 25%, act above 40%.", "Ponderea din valoarea totală a celei mai valoroase proprietăți. Atenție de la 25%, acționează peste 40%.")),

  I("seismic", "physical", "pct", "above", 0.001, 1, true, T("Seismic exposure", "Expunere seismică"), T("Seismic", "Seismic"),
    T("Share of value in seismic class RsI or RsII, or built before 1978 with no survey. Act now on any RsI building. Watch on any other exposure.", "Ponderea valorii în clasa de risc seismic RsI sau RsII, sau construită înainte de 1978 fără expertiză. Acționează pentru orice clădire RsI. Atenție la orice altă expunere.")),
  I("epc", "physical", "pct", "above", 0.1, 0.25, true, T("Energy class E to G", "Clasă energetică E-G"), T("EPC E-G", "Clasă E-G"),
    T("Share of value in energy class E, F or G, the group EU rules require to be renovated first. Watch from 10%. Act when classes F and G alone reach 25%.", "Ponderea valorii în clasa energetică E, F sau G, grupul pe care regulile UE îl obligă primul la renovare. Atenție de la 10%. Acționează când doar clasele F și G ajung la 25%.")),
  I("insurance", "physical", "pct", "above", 0.001, 0.25, false, T("Value without insurance in force", "Valoare fără asigurare în vigoare"), T("Uninsured", "Neasigurat"),
    T("Share of value with no insurance on record or with a policy that has ended. A policy ending within 60 days is a watch. Act above 25%.", "Ponderea valorii fără asigurare înregistrată sau cu polița expirată. O poliță care expiră în 60 de zile cere atenție. Acționează peste 25%.")),
  I("flood", "physical", "pct", "above", 0.001, 2, false, T("Value in flood zones", "Valoare în zone inundabile"), T("Flood", "Inundații"),
    T("Share of value in a flood risk zone. Watch on any exposure: check the flood cover in the insurance policy.", "Ponderea valorii în zone cu risc de inundații. Atenție la orice expunere: verifică acoperirea pentru inundații din polița de asigurare.")),
];

export const riskIndicator = (k: RiskKey) => RISK_TAB_INDICATORS.find((i) => i.key === k)!;

// ---------- parameters ----------

export interface RefiParams {
  /** Added to each loan's rate today for the refinancing test, as a fraction (0.015 = 1.5 points). */
  rateUp: number;
  maxLtv: number;
  minIcr: number;
  minDebtYield: number;
}
export interface StressParams { rentFall: number; valueFall: number; rateRise: number; costRise: number }

export const DEFAULT_REFI: RefiParams = { rateUp: 0.015, maxLtv: 0.65, minIcr: 1.75, minDebtYield: 0.09 };
export const STRESS_PRESETS: Record<"moderate" | "severe", StressParams> = {
  moderate: { rentFall: 0.1, valueFall: 0.15, rateRise: 0.01, costRise: 0.05 },
  severe: { rentFall: 0.2, valueFall: 0.3, rateRise: 0.02, costRise: 0.1 },
};
/** Months before an insurance policy ends from which it needs attention. */
export const INSURANCE_WARN_DAYS = 60;
/** Buildings older than this, with no seismic survey, count as exposed: the first design code after the 1977 earthquake. */
export const SEISMIC_CODE_YEAR = 1978;

// ---------- shared figures ----------

const operatingIds = (ds: Dataset, ids: Set<string>) =>
  new Set(ds.properties.filter((p) => ids.has(p.id) && p.type !== "land" && p.type !== "development").map((p) => p.id));

/** Interest rate of a loan as a fraction: the recorded all-in rate, else the next 12 months of scheduled interest / balance. */
export function loanRate(loan: LoanRow, asOf: string): number | null {
  if (loan.rate != null && loan.rate > 0) return loan.rate;
  const bal = loanBalance(loan, asOf);
  const next = debtService(loan, asOf, addMonths(asOf, 12)).interest;
  return bal > 0 && next > 0 ? next / bal : null;
}

/** Balance still owed just before the final repayment: what has to be refinanced or paid at maturity. */
export function balanceAtMaturity(loan: LoanRow): number {
  const lines = loan.schedule.filter((s) => s.date <= loan.maturity);
  if (!lines.length) return loan.facility;
  const last = lines[lines.length - 1]!;
  const atEnd = daysBetween(last.date, loan.maturity) <= 31;
  return atEnd ? last.principal + last.balance : last.balance;
}

/** Floating balance not covered by a swap or cap that is still in force. */
export function unhedgedBalance(loan: LoanRow, asOf: string): number {
  if (loan.rateType !== "floating") return 0;
  const bal = loanBalance(loan, asOf);
  const live = loan.hedgeKind !== "none" && (loan.hedgeEndsOn == null || loan.hedgeEndsOn > asOf);
  const share = live ? Math.min(1, Math.max(0, loan.hedgedShare ?? 0)) : 0;
  return bal * (1 - share);
}

export interface LoanRisk {
  id: string;
  name: string;
  lender: string;
  currency: string;
  propertyIds: string[];
  maturity: string;
  monthsLeft: number;
  balance: number;
  facility: number;
  atMaturity: number;
  /** Balance at maturity / facility. Over 0.8 is a high-balloon loan. */
  balloon: number | null;
  securityValue: number;
  noi: number;
  rate: number | null;
  rateType: string;
  hedgedShare: number | null;
  hedgeEndsOn: string | null;
  /** The hedge ends before the loan does. */
  hedgeGap: boolean;
  unhedged: number;
  ltv: number | null;
  icr: number | null;
  dscr: number | null;
  debtYield: number | null;
  exitLtv: number | null;
  /** Refinancing test, see DEFAULT_REFI. */
  testRate: number | null;
  maxNewLoan: number | null;
  refiIcr: number | null;
  equityNeeded: number;
  /** Which test sets the largest new loan. */
  binding: "ltv" | "icr" | "debtYield" | null;
  covenants: { kind: string; operator: "max" | "min"; threshold: number; actual: number | null; headroom: number | null }[];
  level: RiskLevel;
}

function loanRisk(ds: Dataset, loan: LoanRow, refi: RefiParams): LoanRisk {
  const asOf = ds.asOf;
  const ids = new Set(loan.propertyIds);
  const value = m.sum(ds.properties.filter((p) => ids.has(p.id) && p.value != null).map((p) => p.value!));
  const noi = m.noi(pnl(ds, ids, trailingMonths(asOf, 12)));
  const balance = loanBalance(loan, asOf);
  const svc = debtService(loan, addMonths(asOf, -12), asOf);
  const atMaturity = loan.maturity > asOf ? balanceAtMaturity(loan) : balance;
  const rate = loanRate(loan, asOf);
  const testRate = rate == null ? null : rate + refi.rateUp;
  let maxNewLoan: number | null = null;
  let binding: LoanRisk["binding"] = null;
  if (testRate != null && testRate > 0) {
    const caps: [NonNullable<LoanRisk["binding"]>, number][] = [
      ["ltv", value * refi.maxLtv],
      ["icr", noi > 0 ? noi / (refi.minIcr * testRate) : 0],
      ["debtYield", noi > 0 ? noi / refi.minDebtYield : 0],
    ];
    caps.sort((a, b) => a[1] - b[1]);
    [binding, maxNewLoan] = caps[0]!;
  }
  const covenants = loan.covenants.map((c) => {
    const actual = c.kind === "ltv" ? m.ltv(balance, value) : c.kind === "dscr" ? m.dscr(noi, svc.principal, svc.interest) : c.kind === "icr" ? m.icr(noi, svc.interest) : null;
    return { kind: c.kind, operator: c.operator, threshold: c.threshold, actual, headroom: m.covenantHeadroom(actual, c.threshold, c.operator) };
  });
  const r: LoanRisk = {
    id: loan.id, name: loan.name, lender: loan.lender, currency: loan.currency ?? ds.currency, propertyIds: loan.propertyIds,
    maturity: loan.maturity, monthsLeft: Math.max(0, daysBetween(asOf, loan.maturity) / 30.4375),
    balance, facility: loan.facility, atMaturity, balloon: m.ratio(atMaturity, loan.facility), securityValue: value, noi,
    rate, rateType: loan.rateType ?? "fixed", hedgedShare: loan.hedgedShare ?? null, hedgeEndsOn: loan.hedgeEndsOn ?? null,
    hedgeGap: loan.rateType === "floating" && loan.hedgeEndsOn != null && loan.hedgeEndsOn < loan.maturity && (loan.hedgedShare ?? 0) > 0,
    unhedged: unhedgedBalance(loan, asOf),
    ltv: m.ltv(balance, value), icr: m.icr(noi, svc.interest), dscr: m.dscr(noi, svc.principal, svc.interest), debtYield: m.ratio(noi, balance),
    exitLtv: atMaturity > 0 ? m.ratio(atMaturity, value) : null,
    testRate, maxNewLoan, refiIcr: testRate != null && atMaturity > 0 ? m.ratio(noi, atMaturity * testRate) : null,
    equityNeeded: maxNewLoan == null ? 0 : Math.max(0, atMaturity - maxNewLoan), binding, covenants, level: "good",
  };
  const levels: RiskLevel[] = [
    riskLevel(riskIndicator("ltv"), r.ltv),
    riskLevel(riskIndicator("exitLtv"), r.exitLtv),
    riskLevel(riskIndicator("refiGap"), atMaturity > 0 ? r.equityNeeded / atMaturity : null),
    ...covenants.map((c) => riskLevel(riskIndicator("covenantHeadroom"), c.headroom)),
    r.monthsLeft <= 12 && r.equityNeeded > 0 ? "bad" : r.monthsLeft <= 18 ? "warn" : "good",
  ];
  r.level = worstLevel(levels);
  return r;
}

export function worstLevel(levels: RiskLevel[]): RiskLevel {
  if (levels.includes("bad")) return "bad";
  if (levels.includes("warn")) return "warn";
  if (levels.includes("good")) return "good";
  return "na";
}

// ---------- the profile ----------

export interface Share { key: string; label: string; value: number; pct: number }

export interface RiskProfile {
  asOf: string;
  currency: string;
  kpis: Kpis;
  values: Record<RiskKey, number | null>;
  levels: Record<RiskKey, RiskLevel>;
  families: { key: RiskFamily; level: RiskLevel; bad: number; warn: number }[];
  /** Whether debt and commercial-lease signals apply to this scope at all. */
  applies: { debt: boolean; commercialLeases: boolean };
  debt: {
    balance: number;
    securityValue: number;
    noi: number;
    interest: number;
    principal: number;
    floating: number;
    unhedged: number;
    avgRate: number | null;
    avgYearsLeft: number | null;
    due12: number;
    due24: number;
    atMaturity: number;
    equityNeeded: number;
    debtPerSqm: number | null;
    /** Basel III income-producing real estate LTV band. */
    ltvBand: "60" | "80" | "over80" | null;
    valueFallToBreach: number | null;
    noiFallToBreach: number | null;
    loans: LoanRisk[];
    byCurrency: Share[];
    rentByCurrency: Share[];
    rateShock: { bp: number; interest: number; icr: number | null; dscr: number | null }[];
  };
  income: {
    contractedAnnual: number;
    atRisk: { total: number; events: number; weak: number; arrears: number };
    events12: number;
    events24: number;
    effectiveTenants: number | null;
    top10: number | null;
    tenants: { key: string; label: string; rent: number; pct: number; grade: number | null; security: number; nextEvent: string | null; arrears: number }[];
    sectors: Share[];
    sectorHhi: number | null;
    grades: { grade: number | null; rent: number; pct: number }[];
    gradedShare: number | null;
    security: number;
    noSecurityShare: number | null;
    overRentedAnnual: number;
    collectionRate: number | null;
    dso: number | null;
    arrears: m.ArrearsBuckets;
  };
  asset: {
    gav: number | null;
    atCostShare: number | null;
    staleValuationShare: number | null;
    effectiveAssets: number | null;
    byCity: Share[];
    byType: Share[];
    byAsset: Share[];
    yieldShift: { bp: number; value: number; change: number; ltv: number | null }[];
    capex12: number;
    longVacantArea: number;
    lettableArea: number;
  };
  physical: {
    seismic: Share[];
    epc: Share[];
    energyIntensity: number | null;
    floodShare: number | null;
    uninsuredShare: number | null;
    insuranceEndingSoon: { id: string; name: string; endsOn: string }[];
    noFirePermitShare: number | null;
    preCodeUnassessed: number;
  };
  /** Share of value (or rent, or debt) for which each input is filled in. */
  coverage: { key: string; name: Txt; share: number | null }[];
}

const shareList = (entries: Map<string, { label: string; value: number }>, total: number): Share[] =>
  [...entries.entries()].map(([key, e]) => ({ key, label: e.label, value: e.value, pct: total > 0 ? e.value / total : 0 })).sort((a, b) => b.value - a.value);

const add = (map: Map<string, { label: string; value: number }>, key: string, label: string, v: number) => {
  const e = map.get(key) ?? { label, value: 0 };
  e.value += v;
  map.set(key, e);
};

const hhi = (shares: number[]) => (shares.length ? m.sum(shares.map((s) => s * s)) : null);

/** Arrears more than 30 days old by lease, for the income-at-risk test. */
function overdueByLease(ds: Dataset) {
  const out = new Map<string, number>();
  for (const c of ds.openCharges) {
    if (daysBetween(c.dueDate, ds.asOf) <= 30) continue;
    out.set(c.leaseId, (out.get(c.leaseId) ?? 0) + c.gross - c.paid);
  }
  return out;
}

const eventDate = (l: LeaseRow) => (l.breakDate && l.breakDate < l.end ? l.breakDate : l.end);

export function riskProfile(ds: Dataset, scope?: Set<string>, opts: { refi?: RefiParams; kpis?: Kpis } = {}): RiskProfile {
  const refi = opts.refi ?? DEFAULT_REFI;
  const asOf = ds.asOf;
  const ids = scope ?? new Set(ds.properties.map((p) => p.id));
  const kpis = opts.kpis ?? computeKpis(ds, ids);
  const operating = operatingIds(ds, ids);
  const props = ds.properties.filter((p) => ids.has(p.id));
  const leases = ds.leases.filter((l) => operating.has(l.propertyId));
  const units = ds.units.filter((u) => operating.has(u.propertyId));
  const ttm = trailingMonths(asOf, 12);
  const in12 = addMonths(asOf, 12);
  const in24 = addMonths(asOf, 24);

  // ----- debt -----
  const loans = ds.loans.filter((l) => l.propertyIds.some((id) => ids.has(id)));
  const loanRisks = loans.map((l) => loanRisk(ds, l, refi));
  const securedIds = new Set(loans.flatMap((l) => l.propertyIds));
  const securityValue = m.sum(ds.properties.filter((p) => securedIds.has(p.id) && p.value != null).map((p) => p.value!));
  const securedPnl = pnl(ds, securedIds, ttm);
  const securedNoi = m.noi(securedPnl);
  const balance = m.sum(loanRisks.map((l) => l.balance));
  const svc = loans.map((l) => debtService(l, addMonths(asOf, -12), asOf));
  const interest = m.sum(svc.map((s) => s.interest));
  const principal = m.sum(svc.map((s) => s.principal));
  const floating = m.sum(loanRisks.filter((l) => l.rateType === "floating").map((l) => l.balance));
  const unhedged = m.sum(loanRisks.map((l) => l.unhedged));
  const rated = loanRisks.filter((l) => l.rate != null && l.balance > 0);
  const avgRate = rated.length ? m.sum(rated.map((l) => l.rate! * l.balance)) / m.sum(rated.map((l) => l.balance)) : null;
  const avgYearsLeft = balance > 0 ? m.sum(loanRisks.map((l) => l.balance * yearsBetween(asOf, l.maturity))) / balance : null;
  const due12 = m.sum(loanRisks.filter((l) => l.maturity <= in12).map((l) => l.balance));
  const due24 = m.sum(loanRisks.filter((l) => l.maturity <= in24).map((l) => l.balance));
  const atMaturity = m.sum(loanRisks.map((l) => l.atMaturity));
  const equityNeeded = m.sum(loanRisks.map((l) => l.equityNeeded));
  const ltv = loans.length ? m.ltv(balance, securityValue) : null;
  const ltvBand = ltv == null ? null : ltv <= 0.6 ? "60" : ltv <= 0.8 ? "80" : "over80";
  const ltvCov = loanRisks.flatMap((l) => l.covenants.filter((c) => c.kind === "ltv" && c.actual != null).map((c) => (c.actual! > 0 ? 1 - c.actual! / c.threshold : null)));
  const noiCov = loanRisks.flatMap((l) => l.covenants.filter((c) => c.kind !== "ltv" && c.actual != null && c.actual > 0).map((c) => 1 - c.threshold / c.actual!));
  const minOf = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? Math.min(...v) : null; };
  const headrooms = loanRisks.flatMap((l) => l.covenants.map((c) => c.headroom));
  const debtCur = new Map<string, { label: string; value: number }>();
  for (const l of loanRisks) add(debtCur, l.currency, l.currency, l.balance);
  const rentCur = new Map<string, { label: string; value: number }>();
  for (const l of leases) add(rentCur, l.contractCurrency ?? ds.currency, l.contractCurrency ?? ds.currency, l.contractedRent * 12);
  const contractedAnnual = m.sum(leases.map((l) => l.contractedRent * 12));
  const byCurrency = shareList(debtCur, balance);
  const rentByCurrency = shareList(rentCur, contractedAnnual);
  let fxMismatch: number | null = null;
  if (balance > 0 && contractedAnnual > 0) {
    // Debt in each currency beyond that currency's share of rent.
    fxMismatch = m.sum(byCurrency.map((d) => Math.max(0, d.pct - (rentByCurrency.find((r) => r.key === d.key)?.pct ?? 0))));
  }
  const rateShock = [100, 200, 300].map((bp) => {
    const extra = unhedged * (bp / 10_000);
    return { bp, interest: interest + extra, icr: loans.length ? m.icr(securedNoi, interest + extra) : null, dscr: loans.length ? m.dscr(securedNoi, principal, interest + extra) : null };
  });
  const letGla = kpis.letGla;

  // ----- income -----
  const commercial = leases.filter((l) => l.leaseType !== "residential");
  const overdue = overdueByLease(ds);
  const leaseMonthly = new Map<string, number>();
  for (const l of leases) leaseMonthly.set(l.leaseId, (leaseMonthly.get(l.leaseId) ?? 0) + l.passingRent);
  const atRisk = { total: 0, events: 0, weak: 0, arrears: 0 };
  let events12 = 0;
  let events24 = 0;
  for (const l of leases) {
    const rent = l.contractedRent * 12;
    const ev = eventDate(l);
    if (ev <= in12 && l.leaseType !== "residential") events12 += rent;
    if (ev <= in24 && l.leaseType !== "residential") events24 += rent;
    const late = (overdue.get(l.leaseId) ?? 0) > Math.max(1, leaseMonthly.get(l.leaseId) ?? 0);
    const residential = l.leaseType === "residential";
    if (ev <= in12 && !residential) atRisk.events += rent;
    else if ((l.creditGrade ?? 0) >= 4) atRisk.weak += rent;
    else if (ds.tracksPayments && late) atRisk.arrears += rent;
    else continue;
    atRisk.total += rent;
  }
  const tenantMap = new Map<string, { key: string; label: string; rent: number; grade: number | null; security: number; nextEvent: string | null; arrears: number }>();
  const arrearsByTenant = new Map<string, number>();
  for (const c of ds.openCharges) if (operating.has(c.propertyId)) arrearsByTenant.set(c.tenantId, (arrearsByTenant.get(c.tenantId) ?? 0) + c.gross - c.paid);
  for (const l of leases) {
    const t = tenantMap.get(l.tenantGroupId) ?? { key: l.tenantGroupId, label: l.tenantName, rent: 0, grade: null, security: 0, nextEvent: null, arrears: 0 };
    t.rent += l.contractedRent * 12;
    t.security += l.security ?? 0;
    if (l.creditGrade != null) t.grade = Math.max(t.grade ?? 0, l.creditGrade);
    const ev = eventDate(l);
    if (!t.nextEvent || ev < t.nextEvent) t.nextEvent = ev;
    tenantMap.set(l.tenantGroupId, t);
  }
  const counted = new Set<string>();
  for (const l of leases) {
    if (counted.has(l.tenantId)) continue;
    counted.add(l.tenantId);
    tenantMap.get(l.tenantGroupId)!.arrears += arrearsByTenant.get(l.tenantId) ?? 0;
  }
  const tenants = [...tenantMap.values()].map(({ key, label, rent, grade, security, nextEvent, arrears }) => ({ key, label, rent, pct: contractedAnnual > 0 ? rent / contractedAnnual : 0, grade, security, nextEvent, arrears })).sort((a, b) => b.rent - a.rent);
  const tenantHhi = hhi(tenants.map((t) => t.pct));
  const sectorMap = new Map<string, { label: string; value: number }>();
  for (const l of leases) add(sectorMap, l.sector ?? "n/a", l.sector ?? "n/a", l.contractedRent * 12);
  const sectors = shareList(sectorMap, contractedAnnual);
  const gradeRent = new Map<number | null, number>();
  for (const l of leases) gradeRent.set(l.creditGrade ?? null, (gradeRent.get(l.creditGrade ?? null) ?? 0) + l.contractedRent * 12);
  const grades = [1, 2, 3, 4, 5, null].map((g) => ({ grade: g, rent: gradeRent.get(g) ?? 0, pct: contractedAnnual > 0 ? (gradeRent.get(g) ?? 0) / contractedAnnual : 0 }));
  const gradedRent = m.sum(grades.filter((g) => g.grade != null).map((g) => g.rent));
  const weakRent = m.sum(grades.filter((g) => (g.grade ?? 0) >= 4).map((g) => g.rent));
  const security = m.sum(leases.map((l) => l.security ?? 0));
  const monthlyRent = contractedAnnual / 12;
  const noSecurityRent = m.sum(leases.filter((l) => !(l.security && l.security > 0)).map((l) => l.contractedRent * 12));
  const unitById = new Map(units.map((u) => [u.id, u]));
  let overRentedAnnual = 0;
  let ervKnownArea = 0;
  for (const l of leases) {
    const u = unitById.get(l.unitId);
    if (!u || u.ervPerSqm == null) continue;
    ervKnownArea += l.area;
    overRentedAnnual += Math.max(0, l.passingRent - u.ervPerSqm * u.gla) * 12;
  }

  // ----- asset -----
  const valued = props.filter((p) => p.value != null && p.value > 0);
  const gav = kpis.gav;
  const totalValue = m.sum(valued.map((p) => p.value!));
  const realValued = valued.filter((p) => !p.valueIsFallback && p.valueDate);
  const ageMonths = (p: PropertyRow) => daysBetween(p.valueDate!, asOf) / 30.4375;
  const valuationAge = realValued.length ? m.sum(realValued.map((p) => ageMonths(p) * p.value!)) / m.sum(realValued.map((p) => p.value!)) : null;
  const byAsset = shareList(new Map(valued.map((p) => [p.id, { label: p.name, value: p.value! }])), totalValue);
  const cityMap = new Map<string, { label: string; value: number }>();
  const typeMap = new Map<string, { label: string; value: number }>();
  for (const p of valued) {
    add(cityMap, p.city ?? "n/a", p.city ?? "n/a", p.value!);
    add(typeMap, p.type, p.type, p.value!);
  }
  // Valuation yield per property: the valuer's, else NOI / value. Value = NOI / yield, so a shift of d gives value x y / (y + d).
  const yieldOf = new Map<string, number>();
  for (const p of ds.properties) {
    if (p.value == null || p.value <= 0 || (!ids.has(p.id) && !securedIds.has(p.id))) continue;
    if (p.type === "land" || p.type === "development") continue;
    const noiP = m.noi(pnl(ds, [p.id], ttm));
    const y = p.capRate && p.capRate > 0 ? p.capRate : noiP > 0 ? noiP / p.value : null;
    if (y != null) yieldOf.set(p.id, y);
  }
  const shifted = (p: PropertyRow, bp: number) => { const y = yieldOf.get(p.id); return y == null ? 0 : p.value! * (y / (y + bp / 10_000) - 1); };
  const yieldShift = [50, 100].map((bp) => {
    const change = m.sum(valued.map((p) => shifted(p, bp)));
    const securedChange = m.sum(ds.properties.filter((p) => securedIds.has(p.id) && p.value != null).map((p) => shifted(p, bp)));
    return { bp, value: totalValue + change, change, ltv: loans.length ? m.ltv(balance, securityValue + securedChange) : null };
  });
  const capex12 = m.sum(ds.capex.filter((c) => ids.has(c.propertyId) && c.month <= in12.slice(0, 7)).map((c) => c.amount));
  const lettable = units.filter((u) => u.lettable);
  const letUnits = new Set(leases.map((l) => l.unitId));
  const longVacantArea = m.sum(lettable.filter((u) => !letUnits.has(u.id) && u.vacantSince && daysBetween(u.vacantSince, asOf) > 365).map((u) => u.gla));
  const lettableArea = m.sum(lettable.map((u) => u.gla));

  // ----- physical -----
  const v = (p: PropertyRow) => p.value ?? 0;
  const seismicMap = new Map<string, { label: string; value: number }>();
  let preCodeUnassessed = 0;
  let seismicExposed = 0;
  let seismicRsI = 0;
  let seismicKnown = 0;
  for (const p of props) {
    const cls = p.risk?.seismic ?? null;
    const old = p.yearBuilt != null && p.yearBuilt < SEISMIC_CODE_YEAR;
    add(seismicMap, cls ?? "unknown", cls ?? "unknown", v(p));
    if (cls || old) seismicKnown += v(p);
    if (cls === "RsI") seismicRsI += v(p);
    if (cls === "RsI" || cls === "RsII" || ((cls == null || cls === "not_assessed") && old)) seismicExposed += v(p);
    if ((cls == null || cls === "not_assessed") && old) preCodeUnassessed += 1;
  }
  const epcMap = new Map<string, { label: string; value: number }>();
  let epcKnown = 0;
  let epcEG = 0;
  let epcFG = 0;
  let energyArea = 0;
  let energySum = 0;
  const areaByProp = new Map<string, number>();
  for (const u of ds.units) if (ids.has(u.propertyId)) areaByProp.set(u.propertyId, (areaByProp.get(u.propertyId) ?? 0) + u.gla);
  for (const p of props) {
    const e = p.risk?.epc ?? null;
    add(epcMap, e ?? "unknown", e ?? "unknown", v(p));
    if (e) epcKnown += v(p);
    if (e === "E" || e === "F" || e === "G") epcEG += v(p);
    if (e === "F" || e === "G") epcFG += v(p);
    const kwh = p.risk?.energyKwhSqmYear;
    const a = areaByProp.get(p.id) ?? 0;
    if (kwh != null && a > 0) { energySum += kwh * a; energyArea += a; }
  }
  let floodKnown = 0;
  let floodIn = 0;
  let insKnown = 0;
  let uninsured = 0;
  let fireKnown = 0;
  let noFire = 0;
  const insuranceEndingSoon: RiskProfile["physical"]["insuranceEndingSoon"] = [];
  const soon = addDays(asOf, INSURANCE_WARN_DAYS);
  for (const p of props) {
    const r = p.risk;
    if (r?.floodZone != null) { floodKnown += v(p); if (r.floodZone) floodIn += v(p); }
    if (r?.sumInsured != null || r?.insuranceEndsOn != null) {
      insKnown += v(p);
      if (r.insuranceEndsOn != null && r.insuranceEndsOn < asOf) uninsured += v(p);
      else if (r.insuranceEndsOn != null && r.insuranceEndsOn <= soon) insuranceEndingSoon.push({ id: p.id, name: p.name, endsOn: r.insuranceEndsOn });
    }
    if (r?.fireSafetyPermit != null) { fireKnown += v(p); if (!r.fireSafetyPermit) noFire += v(p); }
  }
  // A property with no insurance record counts as uninsured once any insurance is recorded in scope.
  const noRecord = m.sum(props.filter((p) => p.risk?.sumInsured == null && p.risk?.insuranceEndsOn == null).map(v));

  // ----- values and levels -----
  const share = (x: number, of: number) => (of > 0 ? x / of : null);
  const values: Record<RiskKey, number | null> = {
    ltv,
    icr: loans.length ? m.icr(securedNoi, interest) : null,
    dscr: loans.length ? m.dscr(securedNoi, principal, interest) : null,
    debtYield: loans.length ? m.ratio(securedNoi, balance) : null,
    breakEven: (() => {
      const p = pnl(ds, operating, ttm);
      const vacantErv = kpis.vacancyCostMonth * 12;
      const potential = contractedAnnual + vacantErv + p.serviceChargeIncome + p.otherIncome;
      const svcOp = loans.filter((l) => l.propertyIds.some((id) => operating.has(id))).map((l) => debtService(l, addMonths(asOf, -12), asOf));
      const debtSvc = m.sum(svcOp.map((s) => s.principal + s.interest));
      return potential > 0 ? (p.opex + debtSvc) / potential : null;
    })(),
    covenantHeadroom: minOf(headrooms),
    due24: share(due24, balance),
    exitLtv: atMaturity > 0 ? m.ratio(atMaturity, securityValue) : null,
    refiGap: atMaturity > 0 ? equityNeeded / atMaturity : null,
    unhedged: share(unhedged, balance),
    icrPlus200: rateShock[1]!.icr,
    fxMismatch,
    incomeAtRisk: share(atRisk.total, contractedAnnual),
    waultBreak: m.wault(commercial.map((l) => ({ rentMonth: l.contractedRent, end: l.end, breakDate: l.breakDate })), asOf, "break"),
    topTenant: tenants[0]?.pct ?? null,
    weakTenants: gradedRent > 0 ? share(weakRent, contractedAnnual) : null,
    securityMonths: monthlyRent > 0 && security > 0 ? security / monthlyRent : monthlyRent > 0 && leases.some((l) => l.security != null) ? 0 : null,
    overRented: ervKnownArea > 0 ? share(overRentedAnnual, contractedAnnual) : null,
    arrears90: ds.tracksPayments && contractedAnnual > 0 ? kpis.arrears.d90plus / contractedAnnual : null,
    vacancy: kpis.occPhysical == null ? null : 1 - kpis.occPhysical,
    longVacancy: share(longVacantArea, lettableArea),
    valuationAge,
    largestAsset: byAsset.length > 1 ? byAsset[0]!.pct : null,
    seismic: seismicKnown > 0 ? share(seismicExposed, totalValue) : null,
    epc: epcKnown > 0 ? share(epcEG, totalValue) : null,
    insurance: insKnown > 0 ? share(uninsured + noRecord, totalValue) : null,
    flood: floodKnown > 0 ? share(floodIn, totalValue) : null,
  };
  const levels = {} as Record<RiskKey, RiskLevel>;
  for (const ind of RISK_TAB_INDICATORS) levels[ind.key] = riskLevel(ind, values[ind.key]);
  // Rules that are not a single threshold.
  if (values.seismic != null) levels.seismic = seismicRsI > 0 ? "bad" : values.seismic > 0 ? "warn" : "good";
  if (values.epc != null) levels.epc = (share(epcFG, totalValue) ?? 0) >= 0.25 ? "bad" : values.epc >= 0.1 ? "warn" : "good";
  if (values.insurance != null && levels.insurance === "good" && insuranceEndingSoon.length) levels.insurance = "warn";
  // A single-asset scope has no concentration across assets.
  if (values.largestAsset == null) levels.largestAsset = "na";
  // Not applicable is fine, not missing: no debt carries no debt risk, and residential-only space has no commercial lease term.
  if (!loans.length) for (const k of ["ltv", "icr", "dscr", "debtYield", "covenantHeadroom", "due24", "exitLtv", "refiGap", "unhedged", "icrPlus200", "fxMismatch"] as const) levels[k] = "good";
  else if (!loanRisks.some((l) => l.covenants.length)) levels.covenantHeadroom = "good";
  if (leases.length && !commercial.length) levels.waultBreak = "good";

  const families = RISK_FAMILIES.map((f) => {
    const ls = RISK_TAB_INDICATORS.filter((i) => i.family === f.key).map((i) => levels[i.key]);
    return { key: f.key, level: worstLevel(ls), bad: ls.filter((l) => l === "bad").length, warn: ls.filter((l) => l === "warn").length };
  });

  const coverage: RiskProfile["coverage"] = [
    { key: "valuation", name: T("Valuation, not cost", "Evaluare, nu cost"), share: share(m.sum(realValued.map((p) => p.value!)), totalValue) },
    { key: "erv", name: T("Market rent for let space", "Chirie de piață pentru spațiul închiriat"), share: share(ervKnownArea, letGla) },
    { key: "grade", name: T("Tenant credit grade", "Nota de credit a chiriașului"), share: share(gradedRent, contractedAnnual) },
    { key: "security", name: T("Deposit or guarantee recorded", "Garanție înregistrată"), share: share(contractedAnnual - noSecurityRent, contractedAnnual) },
    { key: "hedge", name: T("Hedging recorded for floating loans", "Acoperire înregistrată la creditele variabile"), share: floating > 0 ? share(m.sum(loanRisks.filter((l) => l.rateType === "floating" && l.hedgedShare != null).map((l) => l.balance)), floating) : null },
    { key: "seismic", name: T("Seismic class", "Clasa de risc seismic"), share: share(m.sum(props.filter((p) => p.risk?.seismic).map(v)), totalValue) },
    { key: "epc", name: T("Energy class", "Clasa energetică"), share: share(epcKnown, totalValue) },
    { key: "flood", name: T("Flood zone", "Zonă inundabilă"), share: share(floodKnown, totalValue) },
    { key: "insurance", name: T("Insurance", "Asigurare"), share: share(insKnown, totalValue) },
    { key: "fire", name: T("Fire safety permit", "Autorizație ISU"), share: share(fireKnown, totalValue) },
  ];

  return {
    asOf, currency: ds.currency, kpis, values, levels, families, applies: { debt: loans.length > 0, commercialLeases: commercial.length > 0 },
    debt: {
      balance, securityValue, noi: securedNoi, interest, principal, floating, unhedged, avgRate, avgYearsLeft, due12, due24, atMaturity, equityNeeded,
      debtPerSqm: kpis.lettableGla > 0 && balance > 0 ? balance / kpis.lettableGla : null, ltvBand,
      valueFallToBreach: minOf(ltvCov), noiFallToBreach: minOf(noiCov),
      loans: loanRisks.sort((a, b) => a.maturity.localeCompare(b.maturity)), byCurrency, rentByCurrency, rateShock,
    },
    income: {
      contractedAnnual, atRisk, events12, events24, effectiveTenants: tenantHhi ? 1 / tenantHhi : null,
      top10: tenants.length ? m.sum(tenants.slice(0, 10).map((t) => t.pct)) : null,
      tenants, sectors, sectorHhi: hhi(sectors.map((s) => s.pct)), grades, gradedShare: share(gradedRent, contractedAnnual),
      security, noSecurityShare: share(noSecurityRent, contractedAnnual), overRentedAnnual,
      collectionRate: kpis.collectionRate, dso: kpis.dso, arrears: kpis.arrears,
    },
    asset: {
      gav, atCostShare: share(m.sum(valued.filter((p) => p.valueIsFallback).map((p) => p.value!)), totalValue),
      staleValuationShare: share(m.sum(realValued.filter((p) => ageMonths(p) > 12).map((p) => p.value!)), totalValue),
      effectiveAssets: (() => { const h = hhi(byAsset.map((a) => a.pct)); return h ? 1 / h : null; })(),
      byCity: shareList(cityMap, totalValue), byType: shareList(typeMap, totalValue), byAsset, yieldShift, capex12, longVacantArea, lettableArea,
    },
    physical: {
      seismic: shareList(seismicMap, totalValue), epc: shareList(epcMap, totalValue), energyIntensity: energyArea > 0 ? energySum / energyArea : null,
      floodShare: values.flood, uninsuredShare: values.insurance, insuranceEndingSoon,
      noFirePermitShare: fireKnown > 0 ? share(noFire, totalValue) : null, preCodeUnassessed,
    },
    coverage,
  };
}

// ---------- property heatmap ----------

export interface RiskTabRow { id: string; name: string; type: string; city: string | null; value: number | null; levels: Record<RiskKey, RiskLevel>; values: Record<RiskKey, number | null>; bad: number; warn: number }

/** One row per operating property, the most worrying first. */
export function riskTabMatrix(ds: Dataset, dash: Dashboard, refi: RefiParams = DEFAULT_REFI, scope?: Set<string>): RiskTabRow[] {
  const rows: RiskTabRow[] = [];
  for (const p of dash.properties) {
    if (p.type === "land" || p.type === "development") continue;
    if (scope && !scope.has(p.id)) continue;
    const prof = riskProfile(ds, new Set([p.id]), { refi, kpis: p.kpis });
    const prop = ds.properties.find((x) => x.id === p.id);
    const heat = RISK_TAB_INDICATORS.filter((i) => i.heat).map((i) => prof.levels[i.key]);
    rows.push({ id: p.id, name: p.name, type: p.type, city: prop?.city ?? null, value: prop?.value ?? null, levels: prof.levels, values: prof.values, bad: heat.filter((l) => l === "bad").length, warn: heat.filter((l) => l === "warn").length });
  }
  return rows.sort((a, b) => b.bad - a.bad || b.warn - a.warn || (b.value ?? 0) - (a.value ?? 0));
}

// ---------- watchlist ----------

export interface WatchItem {
  level: "bad" | "warn";
  kind: "property" | "loan" | "tenant" | "unit";
  id: string;
  propertyId: string | null;
  title: string;
  text: Txt;
  /** Money involved, for ordering: rent a year, balance or value. */
  amount: number;
  /** A date the text refers to, for the page to print in the reader's format. */
  date?: string;
}

/** The items a risk committee would ask about first, worst and largest first. */
export function watchlist(ds: Dataset, profile: RiskProfile, rows: RiskTabRow[], scope?: Set<string>): WatchItem[] {
  const out: WatchItem[] = [];
  const asOf = ds.asOf;
  const ids = scope ?? new Set(ds.properties.map((p) => p.id));
  const fmtPct = (x: number) => `${(x * 100).toFixed(0)}%`;
  for (const l of profile.debt.loans) {
    const mt = monthsText(Math.round(l.monthsLeft));
    if (l.monthsLeft <= 18 && l.atMaturity > 0) {
      const short = l.equityNeeded > 0;
      out.push({ level: l.monthsLeft <= 12 || short ? "bad" : "warn", kind: "loan", id: l.id, propertyId: l.propertyIds[0] ?? null, title: l.name, amount: l.atMaturity,
        text: short
          ? T(`Ends in ${mt.en}. A new loan would cover ${fmtPct(1 - l.equityNeeded / l.atMaturity)} of the balance. The rest needs equity or a sale.`, `Se termină în ${mt.ro}. Un credit nou ar acoperi ${fmtPct(1 - l.equityNeeded / l.atMaturity)} din sold. Restul cere capital propriu sau o vânzare.`)
          : T(`Ends in ${mt.en}. Start refinancing talks now.`, `Se termină în ${mt.ro}. Începe acum discuțiile de refinanțare.`) });
    }
    for (const c of l.covenants) {
      if (c.headroom == null || c.headroom >= 0.1) continue;
      const name = c.kind.toUpperCase();
      out.push({ level: c.headroom < 0 ? "bad" : "warn", kind: "loan", id: l.id, propertyId: l.propertyIds[0] ?? null, title: l.name, amount: l.balance,
        text: c.headroom < 0 ? T(`${name} covenant breached.`, `Covenant ${name} încălcat.`) : T(`${name} covenant within ${fmtPct(c.headroom)} of its limit.`, `Covenant ${name} la ${fmtPct(c.headroom)} de limită.`) });
    }
    if (l.hedgeGap) out.push({ level: "warn", kind: "loan", id: l.id, propertyId: l.propertyIds[0] ?? null, title: l.name, amount: l.balance,
      text: T("The interest-rate hedge ends before the loan.", "Acoperirea dobânzii se termină înaintea creditului.") });
    if (l.rateType === "floating" && l.balance > 0 && l.unhedged / l.balance > 0.5) out.push({ level: "warn", kind: "loan", id: l.id, propertyId: l.propertyIds[0] ?? null, title: l.name, amount: l.unhedged,
      text: T(`${fmtPct(l.unhedged / l.balance)} of the balance floats with no hedge.`, `${fmtPct(l.unhedged / l.balance)} din sold are dobândă variabilă fără acoperire.`) });
  }
  // Weak tenants paying 5% of rent or more each get a line; smaller ones are counted together by grade.
  const small = new Map<number, { n: number; rent: number; pct: number }>();
  for (const t of profile.income.tenants) {
    if ((t.grade ?? 0) >= 4 && t.pct >= 0.05) out.push({ level: t.grade === 5 ? "bad" : "warn", kind: "tenant", id: t.key, propertyId: null, title: t.label, amount: t.rent,
      text: T(`Credit grade ${t.grade}, ${fmtPct(t.pct)} of rent.`, `Nota de credit ${t.grade}, ${fmtPct(t.pct)} din chirie.`) });
    else if ((t.grade ?? 0) >= 4) {
      const e = small.get(t.grade!) ?? { n: 0, rent: 0, pct: 0 };
      e.n += 1; e.rent += t.rent; e.pct += t.pct;
      small.set(t.grade!, e);
    } else if (t.pct >= 0.2) out.push({ level: t.pct >= 0.4 ? "bad" : "warn", kind: "tenant", id: t.key, propertyId: null, title: t.label, amount: t.rent,
      text: T(`Pays ${fmtPct(t.pct)} of rent.`, `Plătește ${fmtPct(t.pct)} din chirie.`) });
  }
  for (const [grade, e] of small) {
    const word = grade === 5 ? T("distressed", "în dificultate") : T("weak", "slabi");
    out.push({ level: "warn", kind: "tenant", id: `grade-${grade}`, propertyId: null, title: grade === 5 ? "Grade 5" : "Grade 4", amount: e.rent,
      text: T(`${e.n} ${word.en} tenant${e.n === 1 ? "" : "s"} with less than 5% of rent each, ${fmtPct(e.pct)} together. See the largest tenants table.`, `${e.n} chiriași ${word.ro} cu sub 5% din chirie fiecare, ${fmtPct(e.pct)} împreună. Vezi tabelul cu cei mai mari chiriași.`) });
  }
  const tenantProps = new Map<string, string>();
  for (const l of ds.leases) if (ids.has(l.propertyId)) tenantProps.set(l.tenantGroupId, l.propertyId);
  for (const w of out) if (w.kind === "tenant") w.propertyId = tenantProps.get(w.id) ?? null;
  for (const r of rows) {
    if (r.levels.seismic === "bad") out.push({ level: "bad", kind: "property", id: r.id, propertyId: r.id, title: r.name, amount: r.value ?? 0, text: T("Seismic class RsI: the building may collapse in a major earthquake.", "Clasa de risc seismic RsI: clădirea se poate prăbuși la un cutremur major.") });
    const p = ds.properties.find((x) => x.id === r.id);
    if (p?.risk?.insuranceEndsOn && p.risk.insuranceEndsOn < asOf) out.push({ level: "bad", kind: "property", id: r.id, propertyId: r.id, title: r.name, amount: r.value ?? 0, text: T("Insurance has ended.", "Asigurarea a expirat.") });
    else if (p?.risk?.insuranceEndsOn && p.risk.insuranceEndsOn <= addDays(asOf, INSURANCE_WARN_DAYS)) out.push({ level: "warn", kind: "property", id: r.id, propertyId: r.id, title: r.name, amount: r.value ?? 0, text: T("Insurance ends within 60 days.", "Asigurarea expiră în 60 de zile."), date: p.risk.insuranceEndsOn });
    if (r.levels.vacancy === "bad") out.push({ level: "bad", kind: "property", id: r.id, propertyId: r.id, title: r.name, amount: r.value ?? 0, text: T(`${fmtPct(r.values.vacancy ?? 0)} of the space is empty.`, `${fmtPct(r.values.vacancy ?? 0)} din spațiu este liber.`) });
    if (r.levels.incomeAtRisk === "bad") out.push({ level: "bad", kind: "property", id: r.id, propertyId: r.id, title: r.name, amount: r.value ?? 0, text: T(`${fmtPct(r.values.incomeAtRisk ?? 0)} of rent is at risk within 12 months.`, `${fmtPct(r.values.incomeAtRisk ?? 0)} din chirie este expusă în 12 luni.`) });
    if (r.levels.epc === "bad") out.push({ level: "bad", kind: "property", id: r.id, propertyId: r.id, title: r.name, amount: r.value ?? 0, text: T("Energy class F or G: in the group EU rules require to be renovated first.", "Clasa energetică F sau G: în grupul pe care regulile UE îl obligă primul la renovare.") });
  }
  for (const u of unitViews(ds, ids)) {
    if (u.lettable && !u.lease && u.vacantDays != null && u.vacantDays > 365) {
      out.push({ level: "warn", kind: "unit", id: u.id, propertyId: u.propertyId, title: u.code, amount: (u.ervPerSqm ?? 0) * u.gla * 12,
        text: (() => { const mt = monthsText(Math.round(u.vacantDays! / 30.4375)); return T(`Empty for ${mt.en}.`, `Liber de ${mt.ro}.`); })() });
    }
  }
  return out.sort((a, b) => (a.level === b.level ? b.amount - a.amount : a.level === "bad" ? -1 : 1));
}

// ---------- stress test ----------

export interface StressFigures { noi: number; value: number; debt: number; interest: number; principal: number; ltv: number | null; icr: number | null; dscr: number | null; debtYield: number | null; breaches: number; equityToCure: number }
export interface StressResult { base: StressFigures; stressed: StressFigures; loans: { id: string; name: string; base: StressFigures; stressed: StressFigures }[] }

function figures(noi: number, value: number, debt: number, interest: number, principal: number, covenants: LoanRow["covenants"]): StressFigures {
  const ltv = m.ltv(debt, value);
  const icr = m.icr(noi, interest);
  const dscr = m.dscr(noi, principal, interest);
  let breaches = 0;
  let equityToCure = 0;
  for (const c of covenants) {
    const actual = c.kind === "ltv" ? ltv : c.kind === "icr" ? icr : c.kind === "dscr" ? dscr : null;
    const h = m.covenantHeadroom(actual, c.threshold, c.operator);
    if (h != null && h < 0) breaches += 1;
    if (c.kind === "ltv" && ltv != null && ltv > c.threshold) equityToCure = Math.max(equityToCure, debt - c.threshold * value);
  }
  return { noi, value, debt, interest, principal, ltv, icr, dscr, debtYield: m.ratio(noi, debt), breaches, equityToCure };
}

/**
 * Base against stressed: rent falls, costs rise, value falls, and unhedged floating debt reprices.
 * Applied loan by loan on each loan's own security, then added up.
 */
export function stressTest(ds: Dataset, scope: Set<string> | undefined, s: StressParams): StressResult {
  const asOf = ds.asOf;
  const ids = scope ?? new Set(ds.properties.map((p) => p.id));
  const ttm = trailingMonths(asOf, 12);
  const stressPnl = (propIds: Set<string>) => {
    const p = pnl(ds, propIds, ttm);
    return { base: m.noi(p), stressed: m.noi(p) - p.rent * s.rentFall - p.opex * s.costRise };
  };
  const valueOf = (propIds: Set<string>) => m.sum(ds.properties.filter((p) => propIds.has(p.id) && p.value != null).map((p) => p.value!));
  const loans = ds.loans.filter((l) => l.propertyIds.some((id) => ids.has(id))).map((l) => {
    const pids = new Set(l.propertyIds);
    const n = stressPnl(pids);
    const value = valueOf(pids);
    const bal = loanBalance(l, asOf);
    const svc = debtService(l, addMonths(asOf, -12), asOf);
    const extra = unhedgedBalance(l, asOf) * s.rateRise;
    return {
      id: l.id, name: l.name,
      base: figures(n.base, value, bal, svc.interest, svc.principal, l.covenants),
      stressed: figures(n.stressed, value * (1 - s.valueFall), bal, svc.interest + extra, svc.principal, l.covenants),
    };
  });
  const n = stressPnl(ids);
  const value = valueOf(ids);
  const debt = m.sum(loans.map((l) => l.base.debt));
  const principal = m.sum(loans.map((l) => l.base.principal));
  const securedIds = new Set(ds.loans.filter((l) => l.propertyIds.some((id) => ids.has(id))).flatMap((l) => l.propertyIds));
  const securedValue = valueOf(securedIds);
  const securedN = stressPnl(securedIds);
  const total = (k: "base" | "stressed"): StressFigures => {
    const f = figures(k === "base" ? securedN.base : securedN.stressed, k === "base" ? securedValue : securedValue * (1 - s.valueFall), debt, m.sum(loans.map((l) => l[k].interest)), principal, []);
    return {
      ...f, noi: k === "base" ? n.base : n.stressed, value: k === "base" ? value : value * (1 - s.valueFall),
      ltv: loans.length ? f.ltv : null, icr: loans.length ? f.icr : null, dscr: loans.length ? f.dscr : null, debtYield: loans.length ? m.ratio(k === "base" ? securedN.base : securedN.stressed, debt) : null,
      breaches: m.sum(loans.map((l) => l[k].breaches)), equityToCure: m.sum(loans.map((l) => l[k].equityToCure)),
    };
  };
  return { base: total("base"), stressed: total("stressed"), loans };
}

// ---------- unit ----------

export interface UnitRisk {
  unitId: string;
  propertyId: string;
  code: string;
  floor: string;
  gla: number;
  lettable: boolean;
  status: string;
  lease: LeaseRow | null;
  /** Share of the property's contracted rent. */
  shareOfProperty: number | null;
  monthsToEvent: number | null;
  event: "break" | "expiry" | null;
  eventDate: string | null;
  breakNoticeBy: string | null;
  rentPerSqm: number | null;
  ervPerSqm: number | null;
  ervGapPct: number | null;
  securityMonths: number | null;
  arrears: m.ArrearsBuckets;
  /** Average days late over the last 3 months against the 9 months before. */
  payTrend: { recent: number | null; before: number | null };
  vacantDays: number | null;
  vacancyCostMonth: number | null;
  flags: { level: "bad" | "warn"; text: Txt }[];
}

export function unitRisk(ds: Dataset, unitId: string): UnitRisk | null {
  const unit = ds.units.find((x) => x.id === unitId);
  if (!unit) return null;
  return unitRiskList(ds, unit.propertyId).find((x) => x.unitId === unitId) ?? null;
}

/** Units of one property with their risk flags, for the property risk page. */
export function unitRiskList(ds: Dataset, propertyId: string): UnitRisk[] {
  const propRent = m.sum(ds.leases.filter((l) => l.propertyId === propertyId).map((l) => l.contractedRent));
  return unitViews(ds, new Set([propertyId])).map((u) => buildUnitRisk(ds, u, propRent));
}

function buildUnitRisk(ds: Dataset, u: ReturnType<typeof unitViews>[number], propRent: number): UnitRisk {
  const asOf = ds.asOf;
  const lease = u.lease;
  const ev = lease ? eventDate(lease) : null;
  const event = lease ? (lease.breakDate && lease.breakDate < lease.end ? "break" : "expiry") : null;
  const charges = lease ? ds.openCharges.filter((c) => c.leaseId === lease.leaseId) : [];
  const arrears = m.arrearsAging(charges, asOf);
  const stats = lease ? ds.payStats.filter((s) => s.tenantId === lease.tenantId) : [];
  const months = trailingMonths(asOf, 12);
  const avg = (ms: string[]) => {
    const xs = stats.filter((s) => ms.includes(s.month) && s.avgDaysToPay != null);
    return xs.length ? m.sum(xs.map((s) => s.avgDaysToPay!)) / xs.length : null;
  };
  const payTrend = { recent: avg(months.slice(-3)), before: avg(months.slice(0, 9)) };
  const securityMonths = lease && lease.contractedRent > 0 ? (lease.security ?? 0) / lease.contractedRent : null;
  const monthsToEvent = ev ? daysBetween(asOf, ev) / 30.4375 : null;
  const flags: UnitRisk["flags"] = [];
  if (lease) {
    // One-year residential leases are normal: only the last 3 months before the end need a look.
    const horizon = lease.leaseType === "residential" ? 3 : 12;
    if (monthsToEvent != null && monthsToEvent <= horizon) {
      const mt = monthsText(Math.max(0, Math.round(monthsToEvent)));
      flags.push({
        level: lease.leaseType !== "residential" && monthsToEvent <= 6 ? "bad" : "warn",
        text: event === "break" ? T(`The tenant can break the lease in ${mt.en}.`, `Chiriașul poate rezilia în ${mt.ro}.`) : T(`The lease ends in ${mt.en}.`, `Contractul expiră în ${mt.ro}.`),
      });
    }
    if ((lease.creditGrade ?? 0) >= 4) flags.push({ level: lease.creditGrade === 5 ? "bad" : "warn", text: T(`Tenant credit grade ${lease.creditGrade}.`, `Nota de credit a chiriașului: ${lease.creditGrade}.`) });
    if (arrears.d90plus > 0) flags.push({ level: "bad", text: T("Rent more than 90 days late.", "Chirie cu peste 90 de zile întârziere.") });
    else if (arrears.d31_60 + arrears.d61_90 > 0) flags.push({ level: "warn", text: T("Rent more than 30 days late.", "Chirie cu peste 30 de zile întârziere.") });
    if (securityMonths != null && securityMonths < 1) flags.push({ level: securityMonths === 0 ? "bad" : "warn", text: securityMonths === 0 ? T("No deposit or guarantee held.", "Nicio garanție deținută.") : T("Less than one month of rent held as security.", "Garanție mai mică de o lună de chirie.") });
    if (u.ervGapPct != null && u.ervGapPct > 0.15) flags.push({ level: "warn", text: T(`Rent is ${Math.round(u.ervGapPct * 100)}% above market: at risk at renewal.`, `Chiria este cu ${Math.round(u.ervGapPct * 100)}% peste piață: expusă la reînnoire.`) });
    if (payTrend.recent != null && payTrend.before != null && payTrend.recent - payTrend.before > 10) flags.push({ level: "warn", text: T(`Pays ${Math.round(payTrend.recent - payTrend.before)} days later than before.`, `Plătește cu ${Math.round(payTrend.recent - payTrend.before)} zile mai târziu decât înainte.`) });
  } else if (u.lettable && u.vacantDays != null && u.vacantDays > 180) {
    const mt = monthsText(Math.round(u.vacantDays / 30.4375));
    flags.push({ level: u.vacantDays > 365 ? "bad" : "warn", text: T(`Empty for ${mt.en}.`, `Liber de ${mt.ro}.`) });
  }
  return {
    unitId: u.id, propertyId: u.propertyId, code: u.code, floor: u.floorLabel, gla: u.gla, lettable: u.lettable, status: u.status, lease,
    shareOfProperty: lease && propRent > 0 ? lease.contractedRent / propRent : null, monthsToEvent, event, eventDate: ev, breakNoticeBy: null,
    rentPerSqm: u.rentPerSqm, ervPerSqm: u.ervPerSqm, ervGapPct: u.ervGapPct, securityMonths, arrears, payTrend,
    vacantDays: u.vacantDays, vacancyCostMonth: !lease && u.lettable && u.ervPerSqm != null ? u.ervPerSqm * u.gla : null,
    flags: flags.sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1)),
  };
}


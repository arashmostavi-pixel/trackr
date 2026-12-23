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
import { type RiskSettings, DEFAULT_RISK_SETTINGS, leasingGroupOf, pdOf, renewalChance } from "./risk-settings";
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
  { key: "income", name: T("Income and tenants", "Venituri și chiriași"), question: T("How much rent should you expect to lose, and to whom are you exposed?", "Câtă chirie te aștepți să pierzi și față de cine ești expus?") },
  { key: "asset", name: T("Asset and collateral", "Active și garanții"), question: T("Is the value reliable and spread out?", "Este valoarea sigură și diversificată?") },
  { key: "physical", name: T("Physical and regulatory", "Risc fizic și reglementar"), question: T("Could an earthquake, flood or energy rule hit the buildings?", "Pot un cutremur, o inundație sau o regulă de energie afecta clădirile?") },
];

export type RiskKey =
  | "ltv" | "icr" | "dscr" | "debtYield" | "breakEven" | "covenantHeadroom"
  | "due24" | "exitLtv" | "refiGap"
  | "unhedged" | "icrPlus200" | "fxMismatch"
  | "expectedLoss" | "waultBreak" | "topTenant" | "weakTenants" | "securityMonths" | "overRented" | "arrears90"
  | "vacancy" | "longVacancy" | "valuationAge" | "largestAsset"
  | "seismic" | "epc" | "insurance" | "flood";

export type RiskFormat = "pct" | "ratio" | "years" | "months";

/**
 * A limit is a line set by a lender or a law: crossing it has consequences, so it can turn red.
 * A target is the owner's own level of comfort for an exposure that is part of running property:
 * leases end, tenants vary. Being past a target is a prompt to review, never an alarm.
 */
export type RiskKind = "limit" | "target";

export interface RiskTabIndicator {
  key: RiskKey;
  family: RiskFamily;
  format: RiskFormat;
  worse: "above" | "below";
  kind: RiskKind;
  /** Default target, or for a limit the "close to limit" line. */
  warn: number;
  /** For a limit only: the "over limit" line. */
  bad?: number;
  /** Shown in the property heatmap. */
  heat: boolean;
  name: Txt;
  short: Txt;
  /** The formula. */
  rule: Txt;
  /** Why it matters and what an owner can do about it. */
  why: Txt;
}

const L = (key: RiskKey, family: RiskFamily, format: RiskFormat, worse: "above" | "below", warn: number, bad: number, heat: boolean, name: Txt, short: Txt, rule: Txt, why: Txt): RiskTabIndicator =>
  ({ key, family, format, worse, kind: "limit", warn, bad, heat, name, short, rule, why });
const G = (key: RiskKey, family: RiskFamily, format: RiskFormat, worse: "above" | "below", target: number, heat: boolean, name: Txt, short: Txt, rule: Txt, why: Txt): RiskTabIndicator =>
  ({ key, family, format, worse, kind: "target", warn: target, heat, name, short, rule, why });

export const RISK_TAB_INDICATORS: RiskTabIndicator[] = [
  L("ltv", "leverage", "pct", "above", 0.6, 0.7, true, T("Loan to value (LTV)", "Credit raportat la valoare (LTV)"), T("LTV", "LTV"),
    T("Loan balance / value of the properties securing it.", "Soldul creditului / valoarea proprietăților aduse în garanție."),
    T("Most loan agreements cap it. Lower it by repaying part of the loan, adding security or raising the value.", "Majoritatea contractelor de credit îl plafonează. Îl scazi prin rambursare parțială, garanții suplimentare sau creșterea valorii.")),
  L("icr", "leverage", "ratio", "below", 2.0, 1.5, true, T("Interest cover (ICR)", "Acoperirea dobânzii (ICR)"), T("ICR", "ICR"),
    T("NOI / interest paid over the last 12 months.", "NOI / dobânda plătită în ultimele 12 luni."),
    T("Banks test it every quarter or half-year. It improves with rent and with a hedge or a lower margin.", "Băncile îl testează trimestrial sau semestrial. Crește cu chiria și cu o acoperire a dobânzii sau o marjă mai mică.")),
  L("dscr", "leverage", "ratio", "below", 1.3, 1.1, false, T("Debt service cover (DSCR)", "Acoperirea serviciului datoriei (DSCR)"), T("DSCR", "DSCR"),
    T("NOI / principal and interest paid over the last 12 months.", "NOI / principal și dobândă plătite în ultimele 12 luni."),
    T("Below 1.0x the rent does not pay the loan instalments. A longer repayment profile lowers the instalments.", "Sub 1,0x chiria nu acoperă ratele. Un grafic de rambursare mai lung scade ratele.")),
  L("debtYield", "leverage", "pct", "below", 0.1, 0.08, true, T("Debt yield", "Randamentul datoriei"), T("Debt yield", "Rand. datorie"),
    T("NOI over 12 months / loan balance.", "NOI pe 12 luni / soldul creditului."),
    T("Lenders use it because it does not depend on the interest rate or the valuation. It sets how much a new lender will lend.", "Creditorii îl folosesc pentru că nu depinde de dobândă sau de evaluare. Stabilește cât va împrumuta un creditor nou.")),
  G("breakEven", "leverage", "pct", "above", 0.85, false, T("Break-even occupancy", "Grad de ocupare la pragul de rentabilitate"), T("Break-even", "Prag"),
    T("Operating costs and loan payments over 12 months / income with every space let at market rent.", "Costurile de operare și ratele pe 12 luni / venitul cu toate spațiile închiriate la chiria de piață."),
    T("The occupancy at which the building stops paying for itself. The lower, the more empty space you can absorb.", "Gradul de ocupare la care clădirea nu se mai autofinanțează. Cu cât e mai mic, cu atât poți absorbi mai mult spațiu liber.")),
  L("covenantHeadroom", "leverage", "pct", "below", 0.1, 0, false, T("Tightest covenant headroom", "Cea mai mică marjă față de covenant"), T("Headroom", "Marjă"),
    T("Distance to the closest limit in a loan agreement, as a share of the limit.", "Distanța până la cea mai apropiată limită din contractul de credit, ca procent din limită."),
    T("A breach lets the bank charge more, hold back cash or ask for repayment. Talk to the bank before the test date, not after.", "O încălcare permite băncii să ceară mai mult, să rețină numerar sau să ceară rambursarea. Discută cu banca înainte de data testului, nu după.")),

  G("due24", "refinancing", "pct", "above", 0.35, true, T("Debt due within 24 months", "Datorie scadentă în 24 de luni"), T("Due 24m", "Scad. 24 luni"),
    T("Balance of loans that end within 24 months / total balance.", "Soldul creditelor care se termină în 24 de luni / soldul total."),
    T("Loans ending together compete for the same lenders at the same time. Refinancing usually starts 12 months before the end.", "Creditele care se termină împreună concurează pentru aceiași creditori în același timp. Refinanțarea începe de obicei cu 12 luni înainte de final.")),
  G("exitLtv", "refinancing", "pct", "above", 0.65, true, T("LTV at maturity", "LTV la scadență"), T("Exit LTV", "LTV final"),
    T("Balance still owed when the loan ends / today's value of its security.", "Soldul rămas la scadența creditului / valoarea de azi a garanției."),
    T("A new lender will look at this number. Above what lenders accept, the difference has to come from equity or a sale.", "Un creditor nou se va uita la această cifră. Peste ce acceptă creditorii, diferența vine din capital propriu sau dintr-o vânzare.")),
  G("refiGap", "refinancing", "pct", "above", 0.001, true, T("Equity needed to refinance", "Capital necesar la refinanțare"), T("Refi gap", "Deficit refin."),
    T("Balance at maturity that a new loan would not cover under the refinancing test, as a share of that balance.", "Partea din soldul de la scadență pe care un credit nou nu ar acoperi-o la testul de refinanțare, ca procent din acel sold."),
    T("Known years ahead, a gap can be closed with amortisation, a cash sweep or a planned sale. Found late, it forces a sale.", "Știut cu ani înainte, un deficit se acoperă prin amortizare, reținerea numerarului sau o vânzare planificată. Descoperit târziu, forțează o vânzare.")),

  G("unhedged", "rates", "pct", "above", 0.4, true, T("Unhedged floating debt", "Datorie variabilă neacoperită"), T("Unhedged", "Neacoperit"),
    T("Floating-rate balance with no swap or cap / total balance. A floating loan with no hedge recorded counts as unhedged.", "Soldul cu dobândă variabilă fără swap sau cap / soldul total. Un credit variabil fără acoperire înregistrată contează ca neacoperit."),
    T("A cap or a swap fixes the worst case. Many loan agreements require one for most of the balance.", "Un cap sau un swap fixează cazul cel mai rău. Multe contracte de credit cer una pentru cea mai mare parte din sold.")),
  G("icrPlus200", "rates", "ratio", "below", 1.5, false, T("Interest cover if rates rise 2 points", "Acoperirea dobânzii la +2 puncte"), T("ICR +2pp", "ICR +2pp"),
    T("ICR with unhedged floating debt repriced 2 percentage points higher.", "ICR cu datoria variabilă neacoperită la o dobândă mai mare cu 2 puncte procentuale."),
    T("Shows whether a rate rise would push a loan towards its covenant before you can react.", "Arată dacă o creștere a dobânzilor ar împinge un credit spre covenant înainte să poți reacționa.")),
  G("fxMismatch", "rates", "pct", "above", 0.25, false, T("Currency mismatch", "Nepotrivire valutară"), T("FX gap", "Dif. valută"),
    T("Share of debt in a currency the rent is not set in.", "Ponderea datoriei într-o valută în care nu este stabilită chiria."),
    T("When debt and rent are in different currencies, a move in the exchange rate changes the cover with no change in the building.", "Când datoria și chiria sunt în valute diferite, o mișcare a cursului schimbă acoperirea fără vreo schimbare în clădire.")),

  G("expectedLoss", "income", "pct", "above", 0.05, true, T("Expected rent loss, next 12 months", "Pierdere de chirie așteptată, următoarele 12 luni"), T("Exp. loss", "Pierd. așt."),
    T("For each lease that ends or can break within 12 months: the chance the tenant leaves x months empty x rent, plus the letting costs. For each tenant: its yearly default rate x the rent lost if it fails, less deposits held. Divided by a year's rent.", "Pentru fiecare contract care expiră sau poate fi reziliat în 12 luni: șansa ca chiriașul să plece x lunile libere x chiria, plus costurile de reînchiriere. Pentru fiecare chiriaș: rata anuală de neplată x chiria pierdută dacă intră în dificultate, minus garanțiile deținute. Totul împărțit la chiria pe un an."),
    T("Leases ending are normal. What matters is the money you should expect to lose and budget for. A recorded renewal stage changes the chance the tenant stays.", "Contractele care expiră sunt normale. Contează banii pe care să te aștepți să-i pierzi și să-i bugetezi. Stadiul înregistrat al reînnoirii schimbă șansa ca chiriașul să rămână.")),
  G("waultBreak", "income", "years", "below", 3, true, T("Lease length to first break", "Durata până la prima reziliere posibilă"), T("WAULT", "WAULT"),
    T("Rent-weighted years until each commercial lease ends or the tenant can first break it. Residential leases are left out.", "Anii, ponderați cu chiria, până la expirarea fiecărui contract comercial sau prima opțiune de reziliere. Contractele rezidențiale nu intră."),
    T("Lenders and buyers price secure income. Longer leases agreed at renewal lengthen it.", "Creditorii și cumpărătorii plătesc pentru venit sigur. Contractele mai lungi la reînnoire o cresc.")),
  G("topTenant", "income", "pct", "above", 0.2, true, T("Largest tenant", "Cel mai mare chiriaș"), T("Top tenant", "Primul chiriaș"),
    T("Share of rent paid by the largest tenant group.", "Ponderea chiriei plătite de cel mai mare grup de chiriași."),
    T("One large tenant is not a problem in itself. It means its credit, its lease terms and its security deserve the closest watch.", "Un chiriaș mare nu e o problemă în sine. Înseamnă că bonitatea, condițiile contractului și garanțiile lui merită cea mai atentă urmărire.")),
  G("weakTenants", "income", "pct", "above", 0.1, true, T("Rent from weak tenants", "Chirie de la chiriași slabi"), T("Weak", "Slabi"),
    T("Share of rent from tenants graded 4 (weak) or 5 (distressed).", "Ponderea chiriei de la chiriași cu nota 4 (slab) sau 5 (în dificultate)."),
    T("Ask these tenants for a larger deposit or a bank guarantee at the next chance, and watch their payments monthly.", "Cere acestor chiriași o garanție mai mare sau o scrisoare de garanție bancară la prima ocazie și urmărește-le plățile lunar.")),
  G("securityMonths", "income", "months", "below", 2, false, T("Deposits and guarantees held", "Garanții deținute"), T("Security", "Garanții"),
    T("Deposits and bank or parent guarantees held / monthly rent, in months of rent.", "Depozitele și garanțiile bancare sau ale grupului / chiria lunară, în luni de chirie."),
    T("Security pays the rent while a failed tenant's space is recovered. It is the cheapest protection to ask for at signing.", "Garanția plătește chiria cât timp recuperezi spațiul unui chiriaș în dificultate. Este protecția cea mai ieftină de cerut la semnare.")),
  G("overRented", "income", "pct", "above", 0.1, false, T("Rent above market", "Chirie peste piață"), T("Over-rented", "Peste piață"),
    T("Rent above market rent, as a share of rent.", "Chiria peste nivelul pieței, ca procent din chirie."),
    T("Expect this part to fall at renewal. Budget for it rather than for today's rent.", "Așteaptă-te ca această parte să scadă la reînnoire. Bugetează așa, nu la chiria de azi.")),
  G("arrears90", "income", "pct", "above", 0.01, false, T("Rent more than 90 days late", "Chirie cu peste 90 de zile întârziere"), T("90+ days", "90+ zile"),
    T("Unpaid amounts more than 90 days past due / a year's rent.", "Sume neplătite cu peste 90 de zile peste scadență / chiria pe un an."),
    T("Old debt is rarely paid in full. Draw on the deposit or guarantee, agree a payment plan, or start recovery.", "Datoriile vechi se recuperează rar integral. Execută garanția, convine un plan de plată sau începe recuperarea.")),

  G("vacancy", "asset", "pct", "above", 0.1, true, T("Empty space", "Spațiu liber"), T("Vacancy", "Neocupat"),
    T("Lettable area that is not let.", "Suprafața închiriabilă neînchiriată."),
    T("Some empty space is normal between tenants. Compare it with the market's vacancy for the same type and city.", "Puțin spațiu liber e normal între chiriași. Compară-l cu gradul de neocupare al pieței pentru același tip și oraș.")),
  G("longVacancy", "asset", "pct", "above", 0.03, false, T("Empty for more than 12 months", "Liber de peste 12 luni"), T("Long empty", "Liber lung"),
    T("Lettable area empty for more than 12 months / lettable area.", "Suprafața liberă de peste 12 luni / suprafața închiriabilă."),
    T("Space that does not let in a year usually needs a different price, fit-out or use.", "Spațiul care nu se închiriază într-un an cere de obicei alt preț, altă amenajare sau altă destinație.")),
  G("valuationAge", "asset", "months", "above", 12, true, T("Age of valuation", "Vechimea evaluării"), T("Valuation", "Evaluare"),
    T("Months since the latest valuation, weighted by value.", "Luni de la cea mai recentă evaluare, ponderate cu valoarea."),
    T("Banks ask for a revaluation at least once a year for commercial property, and every LTV depends on it.", "Băncile cer reevaluarea cel puțin anual pentru imobilele comerciale, iar fiecare LTV depinde de ea.")),
  G("largestAsset", "asset", "pct", "above", 0.35, false, T("Largest asset", "Cel mai mare activ"), T("Top asset", "Primul activ"),
    T("Share of total value in the single most valuable property.", "Ponderea din valoarea totală a celei mai valoroase proprietăți."),
    T("A choice of strategy, not a fault. It tells you which building's risks deserve the most attention.", "O alegere de strategie, nu o greșeală. Îți arată ce clădire merită cea mai mare atenție.")),

  G("seismic", "physical", "pct", "above", 0.001, true, T("Seismic exposure", "Expunere seismică"), T("Seismic", "Seismic"),
    T("Share of value in seismic class RsI or RsII, or built before 1978 with no technical survey.", "Ponderea valorii în clasa de risc seismic RsI sau RsII, sau construită înainte de 1978 fără expertiză tehnică."),
    T("An RsI building is a legal and safety matter: it is the one case shown in red. For older buildings, a technical survey settles the question.", "O clădire RsI este o problemă legală și de siguranță: este singurul caz afișat cu roșu. Pentru clădirile vechi, o expertiză tehnică lămurește situația.")),
  G("epc", "physical", "pct", "above", 0.2, true, T("Energy class E to G", "Clasă energetică E-G"), T("EPC E-G", "Clasă E-G"),
    T("Share of value in energy class E, F or G.", "Ponderea valorii în clasa energetică E, F sau G."),
    T("EU rules require the least efficient non-residential buildings to improve first, by 2030 and 2033. A renovation estimate turns this into a budget line.", "Regulile UE cer ca primele să se îmbunătățească clădirile nerezidențiale cele mai puțin eficiente, până în 2030 și 2033. O estimare de renovare transformă asta într-o linie de buget.")),
  G("insurance", "physical", "pct", "above", 0.001, false, T("Value without insurance in force", "Valoare fără asigurare în vigoare"), T("Uninsured", "Neasigurat"),
    T("Share of value with no insurance on record or with a policy that has ended.", "Ponderea valorii fără asigurare înregistrată sau cu polița expirată."),
    T("An ended policy is shown in red: loan agreements require cover and a loss would be uninsured. Renewals are planned 60 days ahead.", "O poliță expirată apare cu roșu: contractele de credit cer asigurare, iar o pagubă nu ar fi acoperită. Reînnoirile se planifică cu 60 de zile înainte.")),
  G("flood", "physical", "pct", "above", 0.25, false, T("Value in flood zones", "Valoare în zone inundabile"), T("Flood", "Inundații"),
    T("Share of value in a flood risk zone.", "Ponderea valorii în zone cu risc de inundații."),
    T("Check that the insurance policy covers floods for these buildings.", "Verifică dacă polița de asigurare acoperă inundațiile pentru aceste clădiri.")),
];

export const riskIndicator = (k: RiskKey) => RISK_TAB_INDICATORS.find((i) => i.key === k)!;

/** The organization's thresholds for a signal: its own if set, else Nerva's. */
export function thresholdOf(i: RiskTabIndicator, s?: RiskSettings): { warn: number; bad: number | null } {
  const o = s?.thresholds[i.key];
  const warn = o?.warn ?? i.warn;
  if (i.kind === "target") return { warn, bad: null };
  return { warn, bad: o?.bad ?? i.bad ?? null };
}

/** The level of one value: a limit can be good, warn or bad; a target only good or warn. */
export function levelOf(i: RiskTabIndicator, v: number | null | undefined, s?: RiskSettings): RiskLevel {
  const t = thresholdOf(i, s);
  return riskLevel({ worse: i.worse, warn: t.warn, bad: t.bad ?? (i.worse === "above" ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY) }, v ?? null);
}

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

function loanRisk(ds: Dataset, loan: LoanRow, refi: RefiParams, settings: RiskSettings): LoanRisk {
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
    levelOf(riskIndicator("ltv"), r.ltv, settings),
    levelOf(riskIndicator("exitLtv"), r.exitLtv, settings),
    levelOf(riskIndicator("refiGap"), atMaturity > 0 ? r.equityNeeded / atMaturity : null, settings),
    // The bank's own covenants are limits: a breach is red.
    ...covenants.map((c) => levelOf(riskIndicator("covenantHeadroom"), c.headroom, settings)),
    // A funding gap with a year or less to go is the one refinancing case that needs a decision now.
    r.monthsLeft <= 12 && r.equityNeeded > 0 ? "bad" : "good",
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
  settings: RiskSettings;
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
    /** Expected rent loss over the next 12 months, by cause. */
    expected: { void: number; letting: number; credit: number; total: number };
    outlooks: LeaseOutlook[];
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

/**
 * One lease, looked at the way a valuer's cash-flow model does. The chance the tenant stays comes
 * from the leasing assumptions for its building type, moved by the renewal stage you record. If the
 * tenant goes, the space stays empty for the assumed months and costs letting fees and rent-free
 * months to fill. Separately, any tenant can fail: its yearly default rate x the rent lost before
 * the space is back and re-let, less the deposits held. All amounts are expected values over the
 * next 12 months.
 */
export interface LeaseOutlook {
  leaseId: string;
  propertyId: string;
  unitIds: string[];
  tenantId: string;
  tenantName: string;
  tenantGroupId: string;
  tenantKind: string | null;
  leaseType: string;
  grade: number | null;
  event: "break" | "expiry";
  eventDate: string;
  monthsTo: number;
  rentMonth: number;
  marketMonth: number | null;
  security: number;
  stage: string | null;
  group: ReturnType<typeof leasingGroupOf>;
  baseChance: number;
  chance: number;
  downtime: number;
  pd: number;
  voidLoss: number;
  lettingCost: number;
  creditLoss: number;
  total: number;
  /** A year's rent at market minus today's, if market rent is known. */
  reversionYear: number | null;
  /** When renewal talks should start. */
  talkBy: string;
}

export function leaseOutlooks(ds: Dataset, propertyIds: Set<string>, settings: RiskSettings = DEFAULT_RISK_SETTINGS): LeaseOutlook[] {
  const asOf = ds.asOf;
  const typeOf = new Map(ds.properties.map((p) => [p.id, p.type]));
  const unitById = new Map(ds.units.map((u) => [u.id, u]));
  const byLease = new Map<string, LeaseRow[]>();
  for (const l of ds.leases) {
    if (!propertyIds.has(l.propertyId)) continue;
    const xs = byLease.get(l.leaseId) ?? [];
    xs.push(l);
    byLease.set(l.leaseId, xs);
  }
  const out: LeaseOutlook[] = [];
  for (const [leaseId, rows] of byLease) {
    const f = rows[0]!;
    const rentMonth = m.sum(rows.map((r) => r.contractedRent));
    const ervs = rows.map((r) => { const u = unitById.get(r.unitId); return u?.ervPerSqm != null ? u.ervPerSqm * u.gla : null; });
    const marketMonth = ervs.every((x) => x != null) ? m.sum(ervs as number[]) : null;
    const security = m.sum(rows.map((r) => r.security ?? 0));
    const ev = eventDate(f);
    const monthsTo = Math.max(0, daysBetween(asOf, ev) / 30.4375);
    const group = leasingGroupOf(typeOf.get(f.propertyId) ?? "other", f.leaseType);
    const a = settings.leasing[group];
    const chance = renewalChance(a.renewal, f.renewalStage);
    const leaveChance = 1 - chance;
    const within = monthsTo <= 12;
    const voidLoss = within ? leaveChance * Math.min(a.downtime, Math.max(0, 12 - monthsTo)) * rentMonth : 0;
    const relet = marketMonth ?? rentMonth;
    const lettingCost = within ? leaveChance * (a.lettingCost * relet * 12 + a.freeRent * relet) : 0;
    const pd = pdOf(settings, f.tenantKind === "natural_person" ? null : f.creditGrade);
    const creditLoss = pd * Math.max(0, (settings.recoveryMonths + a.downtime) * rentMonth - security);
    const talk = f.leaseType === "residential" ? settings.talkMonths.residential : settings.talkMonths.commercial;
    out.push({
      leaseId, propertyId: f.propertyId, unitIds: rows.map((r) => r.unitId), tenantId: f.tenantId, tenantName: f.tenantName, tenantGroupId: f.tenantGroupId,
      tenantKind: f.tenantKind ?? null, leaseType: f.leaseType, grade: f.tenantKind === "natural_person" ? null : f.creditGrade ?? null,
      event: f.breakDate && f.breakDate < f.end ? "break" : "expiry", eventDate: ev, monthsTo, rentMonth, marketMonth, security,
      stage: f.renewalStage ?? null, group, baseChance: a.renewal, chance, downtime: a.downtime, pd,
      voidLoss, lettingCost, creditLoss, total: voidLoss + lettingCost + creditLoss,
      reversionYear: marketMonth == null ? null : (marketMonth - rentMonth) * 12,
      talkBy: addMonths(ev, -talk),
    });
  }
  return out.sort((x, y) => x.eventDate.localeCompare(y.eventDate));
}

export function riskProfile(ds: Dataset, scope?: Set<string>, opts: { refi?: RefiParams; kpis?: Kpis; settings?: RiskSettings } = {}): RiskProfile {
  const refi = opts.refi ?? DEFAULT_REFI;
  const settings = opts.settings ?? DEFAULT_RISK_SETTINGS;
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
  const loanRisks = loans.map((l) => loanRisk(ds, l, refi, settings));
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
  const outlooks = leaseOutlooks(ds, operating, settings);
  const expected = { void: m.sum(outlooks.map((o) => o.voidLoss)), letting: m.sum(outlooks.map((o) => o.lettingCost)), credit: m.sum(outlooks.map((o) => o.creditLoss)), total: 0 };
  expected.total = expected.void + expected.letting + expected.credit;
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
    overRentedAnnual += Math.max(0, l.contractedRent - u.ervPerSqm * u.gla) * 12;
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
    expectedLoss: contractedAnnual > 0 ? expected.total / contractedAnnual : null,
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
  for (const ind of RISK_TAB_INDICATORS) levels[ind.key] = levelOf(ind, values[ind.key], settings);
  // Rules that are not a single threshold.
  // The only reds outside lender limits: an RsI building, an ended insurance policy, a funding gap within a year.
  if (values.seismic != null && seismicRsI > 0) levels.seismic = "bad";
  if (values.insurance != null && uninsured > 0) levels.insurance = "bad";
  else if (values.insurance != null && levels.insurance === "good" && insuranceEndingSoon.length) levels.insurance = "warn";
  if (loanRisks.some((l) => l.monthsLeft <= 12 && l.equityNeeded > 0)) levels.refiGap = "bad";
  void epcFG;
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
    asOf, currency: ds.currency, kpis, values, levels, families, settings, applies: { debt: loans.length > 0, commercialLeases: commercial.length > 0 },
    debt: {
      balance, securityValue, noi: securedNoi, interest, principal, floating, unhedged, avgRate, avgYearsLeft, due12, due24, atMaturity, equityNeeded,
      debtPerSqm: kpis.lettableGla > 0 && balance > 0 ? balance / kpis.lettableGla : null, ltvBand,
      valueFallToBreach: minOf(ltvCov), noiFallToBreach: minOf(noiCov),
      loans: loanRisks.sort((a, b) => a.maturity.localeCompare(b.maturity)), byCurrency, rentByCurrency, rateShock,
    },
    income: {
      contractedAnnual, atRisk, expected, outlooks, events12, events24, effectiveTenants: tenantHhi ? 1 / tenantHhi : null,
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
export function riskTabMatrix(ds: Dataset, dash: Dashboard, refi: RefiParams = DEFAULT_REFI, scope?: Set<string>, settings?: RiskSettings): RiskTabRow[] {
  const rows: RiskTabRow[] = [];
  for (const p of dash.properties) {
    if (p.type === "land" || p.type === "development") continue;
    if (scope && !scope.has(p.id)) continue;
    const prof = riskProfile(ds, new Set([p.id]), { refi, kpis: p.kpis, settings });
    const prop = ds.properties.find((x) => x.id === p.id);
    const heat = RISK_TAB_INDICATORS.filter((i) => i.heat).map((i) => prof.levels[i.key]);
    rows.push({ id: p.id, name: p.name, type: p.type, city: prop?.city ?? null, value: prop?.value ?? null, levels: prof.levels, values: prof.values, bad: heat.filter((l) => l === "bad").length, warn: heat.filter((l) => l === "warn").length });
  }
  return rows.sort((a, b) => b.bad - a.bad || b.warn - a.warn || (b.value ?? 0) - (a.value ?? 0));
}

// ---------- action plan ----------

/**
 * Where an item stands. "Planned" and "on track" are normal work; "late" means the usual lead time
 * has passed with nothing recorded; "decision" means something has to be decided, such as funding
 * a refinancing gap or re-letting space a tenant is leaving.
 */
export type PlanStatus = "decision" | "late" | "now" | "planned" | "on_track";

export interface PlanItem {
  key: string;
  kind: "lease" | "leases" | "loan" | "covenant" | "hedge" | "insurance" | "seismic" | "energy" | "tenant" | "arrears" | "vacancy" | "data";
  status: PlanStatus;
  /** Colour: red only for a covenant breach, an ended insurance policy, an RsI building or a funding gap within a year. */
  severity: RiskLevel;
  propertyId: string | null;
  propertyName: string | null;
  unitId: string | null;
  leaseId: string | null;
  loanId: string | null;
  /** The tenant the item is about, for a link to its page. */
  tenantId?: string | null;
  title: string;
  /** When to act: the usual lead time before the event. */
  actBy: string | null;
  /** The event itself: lease end or break, loan maturity, policy end. */
  eventDate: string | null;
  /** Money: the expected cost, or the amount at stake. */
  impact: number;
  impactKind: "expected" | "at_stake" | "per_year" | "per_month";
  situation: Txt;
  next: Txt;
  stage: string | null;
}

const STATUS_ORDER: Record<PlanStatus, number> = { decision: 0, late: 1, now: 2, planned: 3, on_track: 4 };

const moneyText = (n: number, cur: string): Txt => {
  const f = (loc: string) => new Intl.NumberFormat(loc, { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(Math.round(n));
  return { en: f("en-GB"), ro: f("ro-RO") };
};
const pctText = (x: number) => `${Math.round(x * 100)}%`;

/** The expected cost of one lease event, in full, whenever it falls: chance of leaving x (empty months x rent + letting costs). */
export const eventCost = (o: LeaseOutlook, s: RiskSettings) => {
  const a = s.leasing[o.group];
  const relet = o.marketMonth ?? o.rentMonth;
  return (1 - o.chance) * (a.downtime * o.rentMonth + a.lettingCost * relet * 12 + a.freeRent * relet);
};

/** The plan item for one commercial lease with an end or break ahead. */
export function leasePlanItem(o: LeaseOutlook, s: RiskSettings, asOf: string, cur: string, propertyName: string | null): PlanItem {
  const a = s.leasing[o.group];
  const mt = monthsText(Math.max(0, Math.round(o.monthsTo)));
  const cost = eventCost(o, s);
  const costT = moneyText(cost, cur);
  const ifLeave = moneyText(a.downtime * o.rentMonth + a.lettingCost * (o.marketMonth ?? o.rentMonth) * 12 + a.freeRent * (o.marketMonth ?? o.rentMonth), cur);
  const what = o.event === "break" ? T(`The tenant can break the lease in ${mt.en}.`, `Chiriașul poate rezilia contractul în ${mt.ro}.`) : T(`The lease ends in ${mt.en}.`, `Contractul expiră în ${mt.ro}.`);
  const notes: Txt[] = [];
  if (o.reversionYear != null && o.rentMonth > 0) {
    const gap = o.reversionYear / (o.rentMonth * 12);
    if (gap > 0.05) notes.push(T(`Market rent is ${pctText(gap)} above today's: a renewal at market adds ${moneyText(o.reversionYear, cur).en} a year.`, `Chiria de piață este cu ${pctText(gap)} peste cea de azi: o reînnoire la nivelul pieței aduce ${moneyText(o.reversionYear, cur).ro} pe an.`));
    else if (gap < -0.05) notes.push(T(`Rent is ${pctText(-gap)} above market: expect it to fall at renewal, by about ${moneyText(-o.reversionYear, cur).en} a year.`, `Chiria este cu ${pctText(-gap)} peste piață: așteaptă-te să scadă la reînnoire, cu aproximativ ${moneyText(-o.reversionYear, cur).ro} pe an.`));
  }
  if ((o.grade ?? 0) >= 4) notes.push(T(`The tenant is graded ${o.grade}: check its latest accounts before offering a long renewal, and ask for a bank guarantee.`, `Chiriașul are nota ${o.grade}: verifică ultimele situații financiare înainte de o reînnoire lungă și cere o scrisoare de garanție bancară.`));
  let status: PlanStatus;
  let severity: RiskLevel;
  let situation: Txt;
  let next: Txt;
  switch (o.stage) {
    case "signed":
      status = "on_track"; severity = "good";
      situation = T(`${what.en} The renewal is signed.`, `${what.ro} Reînnoirea este semnată.`);
      next = T("Enter the new end date on the lease so the figures follow.", "Introdu noua dată de expirare în contract, ca cifrele să se actualizeze.");
      break;
    case "heads_of_terms":
    case "negotiating":
    case "contacted": {
      // Three months before the end, talks without a signature are work for now, not "on track".
      const close = o.monthsTo <= 3;
      status = close ? "now" : "on_track"; severity = close ? "na" : "good";
      situation = o.stage === "contacted"
        ? T(`${what.en} The tenant has been contacted, no terms yet.`, `${what.ro} Chiriașul a fost contactat, fără condiții încă.`)
        : T(`${what.en} Renewal talks are under way, nothing signed yet.`, `${what.ro} Discuțiile de reînnoire sunt în curs, nimic semnat încă.`);
      next = o.stage === "heads_of_terms"
        ? T("Terms are agreed: sign before the end date.", "Condițiile sunt agreate: semnează înainte de data de expirare.")
        : T(`${close ? "Agree terms and sign before the end date." : "Keep going."} If the tenant leaves, expect ${ifLeave.en} in lost rent and letting costs.`, `${close ? "Stabilește condițiile și semnează înainte de data de expirare." : "Continuă."} Dacă chiriașul pleacă, așteaptă-te la ${ifLeave.ro} chirie pierdută și costuri de reînchiriere.`);
      break;
    }
    case "lost":
      status = "decision"; severity = "warn";
      situation = T(`${what.en} The tenant has said it is leaving.`, `${what.ro} Chiriașul a anunțat că pleacă.`);
      next = T(`Market the space now and agree the asking rent with your agent. Expect about ${monthsText(a.downtime).en} empty and ${ifLeave.en} in lost rent and letting costs.`, `Scoate spațiul la închiriat acum și stabilește chiria cerută cu agentul. Așteaptă-te la aproximativ ${monthsText(a.downtime).ro} fără chiriaș și ${ifLeave.ro} chirie pierdută și costuri de reînchiriere.`);
      break;
    default: {
      status = asOf < o.talkBy ? "planned" : o.monthsTo <= 3 ? "late" : "now";
      severity = status === "late" ? "warn" : "na";
      situation = T(`${what.en} No renewal talks recorded.`, `${what.ro} Nicio discuție de reînnoire înregistrată.`);
      const open = o.event === "break"
        ? T("Ask the tenant whether it plans to use the break. A small incentive to give it up often costs less than empty space.", "Întreabă chiriașul dacă vrea să folosească opțiunea de reziliere. Un mic stimulent pentru a renunța la ea costă adesea mai puțin decât un spațiu gol.")
        : T("Open renewal talks.", "Începe discuțiile de reînnoire.");
      next = T(
        `${open.en} With a ${pctText(o.chance)} chance of renewal for this type of space, the expected cost is ${costT.en}: if the tenant leaves, about ${monthsText(a.downtime).en} empty and ${ifLeave.en} in total.`,
        `${open.ro} Cu o șansă de reînnoire de ${pctText(o.chance)} pentru acest tip de spațiu, costul așteptat este ${costT.ro}: dacă chiriașul pleacă, aproximativ ${monthsText(a.downtime).ro} fără chiriaș și ${ifLeave.ro} în total.`,
      );
    }
  }
  if (notes.length && o.stage !== "signed") next = T(`${next.en} ${notes.map((n) => n.en).join(" ")}`, `${next.ro} ${notes.map((n) => n.ro).join(" ")}`);
  return {
    key: `lease-${o.leaseId}`, kind: "lease", status, severity, propertyId: o.propertyId, propertyName, unitId: o.unitIds[0] ?? null, leaseId: o.leaseId, loanId: null, tenantId: o.tenantId,
    title: o.tenantName, actBy: o.talkBy, eventDate: o.eventDate, impact: cost, impactKind: "expected", situation, next, stage: o.stage,
  };
}

/**
 * The things to do, each with when to act, why, the next step and the money involved. Ordered by
 * what needs a decision, then by date. Ordinary lease ends appear as planned work, not as alarms.
 */
export function actionPlan(ds: Dataset, profile: RiskProfile, scope?: Set<string>): PlanItem[] {
  const s = profile.settings;
  const asOf = ds.asOf;
  const cur = ds.currency;
  const ids = scope ?? new Set(ds.properties.map((p) => p.id));
  const name = new Map(ds.properties.map((p) => [p.id, p.name]));
  const out: PlanItem[] = [];
  const base = { unitId: null, leaseId: null, loanId: null, stage: null } as const;

  // Leases. Commercial: one item each from the lead time before the end or break, plus 6 months of notice.
  // Residential: one item per building for the leases ending within the residential lead time.
  const horizonC = addMonths(asOf, s.talkMonths.commercial + 6);
  const horizonR = addMonths(asOf, s.talkMonths.residential);
  const resi = new Map<string, LeaseOutlook[]>();
  for (const o of profile.income.outlooks) {
    if (o.leaseType === "residential") {
      if (o.eventDate <= horizonR && o.stage !== "signed") resi.set(o.propertyId, [...(resi.get(o.propertyId) ?? []), o]);
      continue;
    }
    if (o.eventDate > horizonC) continue;
    out.push(leasePlanItem(o, s, asOf, cur, name.get(o.propertyId) ?? null));
  }
  for (const [pid, os] of resi) {
    const rent = m.sum(os.map((o) => o.rentMonth));
    const cost = m.sum(os.map((o) => eventCost(o, s)));
    out.push({
      ...base, key: `resi-${pid}`, kind: "leases", status: "now", severity: "na", propertyId: pid, propertyName: name.get(pid) ?? null, title: name.get(pid) ?? "",
      actBy: asOf, eventDate: os[0]!.eventDate, impact: cost, impactKind: "expected",
      situation: T(`${os.length} apartment lease${os.length === 1 ? "" : "s"} end within ${monthsText(s.talkMonths.residential).en}, ${moneyText(rent, cur).en} of rent a month.`, `${os.length} contracte de apartament expiră în ${monthsText(s.talkMonths.residential).ro}, ${moneyText(rent, cur).ro} chirie pe lună.`),
      next: T(`Ask each tenant whether they will stay and list the flats that will free up. Expected cost: ${moneyText(cost, cur).en}.`, `Întreabă fiecare chiriaș dacă rămâne și pregătește anunțurile pentru apartamentele care se eliberează. Cost așteptat: ${moneyText(cost, cur).ro}.`),
    });
  }

  // Loans.
  for (const l of profile.debt.loans) {
    const pid = l.propertyIds.find((x) => ids.has(x)) ?? l.propertyIds[0] ?? null;
    const lb = { ...base, loanId: l.id, propertyId: pid, propertyName: pid ? name.get(pid) ?? null : null, title: l.name };
    if (l.atMaturity > 0 && l.monthsLeft <= s.refiLeadMonths + 12) {
      const actBy = addMonths(l.maturity, -s.refiLeadMonths);
      const gap = l.equityNeeded > 0;
      const mt = monthsText(Math.round(l.monthsLeft));
      const status: PlanStatus = gap && asOf >= actBy ? "decision" : asOf >= actBy ? "now" : "planned";
      out.push({
        ...lb, key: `loan-${l.id}`, kind: "loan", status, severity: gap && l.monthsLeft <= 12 ? "bad" : gap ? "warn" : "na", actBy, eventDate: l.maturity,
        impact: gap ? l.equityNeeded : l.atMaturity, impactKind: "at_stake",
        situation: T(`Ends in ${mt.en} with ${moneyText(l.atMaturity, cur).en} still owed.`, `Se termină în ${mt.ro}, cu ${moneyText(l.atMaturity, cur).ro} de plată.`),
        next: gap
          ? T(`Under the refinancing test a new loan would raise ${moneyText(l.maxNewLoan ?? 0, cur).en}. Plan ${moneyText(l.equityNeeded, cur).en} from equity, cash held back from rent or a partial sale, and open talks with lenders ${monthsText(s.refiLeadMonths).en} before the end.`, `La testul de refinanțare, un credit nou ar aduce ${moneyText(l.maxNewLoan ?? 0, cur).ro}. Planifică ${moneyText(l.equityNeeded, cur).ro} din capital propriu, numerar reținut din chirii sau o vânzare parțială și începe discuțiile cu creditorii cu ${monthsText(s.refiLeadMonths).ro} înainte de final.`)
          : T(`At today's figures a new loan covers the balance. Ask two or three lenders for terms ${monthsText(s.refiLeadMonths).en} before the end.`, `La cifrele de azi, un credit nou acoperă soldul. Cere oferte de la doi-trei creditori cu ${monthsText(s.refiLeadMonths).ro} înainte de final.`),
      });
    }
    for (const c of l.covenants) {
      if (c.headroom == null || c.headroom >= 0.1) continue;
      const nm = c.kind.toUpperCase();
      out.push({
        ...lb, key: `cov-${l.id}-${c.kind}`, kind: "covenant", status: c.headroom < 0 ? "decision" : "now", severity: c.headroom < 0 ? "bad" : "warn", actBy: asOf, eventDate: null,
        impact: l.balance, impactKind: "at_stake",
        situation: c.headroom < 0 ? T(`The ${nm} limit in the loan agreement is breached.`, `Limita ${nm} din contractul de credit este depășită.`) : T(`${nm} is ${pctText(c.headroom)} from the limit in the loan agreement.`, `${nm} este la ${pctText(c.headroom)} de limita din contractul de credit.`),
        next: c.kind === "ltv"
          ? T("Talk to the bank before the next test date. The usual cures are a partial repayment, extra security or a new valuation.", "Discută cu banca înainte de următoarea dată de testare. Remediile obișnuite sunt o rambursare parțială, garanții suplimentare sau o nouă evaluare.")
          : T("Talk to the bank before the next test date. The usual cures are cash put aside, a partial repayment or a temporary waiver.", "Discută cu banca înainte de următoarea dată de testare. Remediile obișnuite sunt numerar pus deoparte, o rambursare parțială sau o derogare temporară."),
      });
    }
    if (l.hedgeGap && l.hedgeEndsOn) {
      const actBy = addMonths(l.hedgeEndsOn, -6);
      out.push({
        ...lb, key: `hedge-${l.id}`, kind: "hedge", status: asOf >= actBy ? "now" : "planned", severity: "na", actBy, eventDate: l.hedgeEndsOn,
        impact: l.balance * (l.hedgedShare ?? 0) * 0.02, impactKind: "per_year",
        situation: T("The interest-rate hedge ends before the loan.", "Acoperirea dobânzii se termină înaintea creditului."),
        next: T(`Ask the bank to price a new cap or swap for the remaining term. Without it, each point of rate rise costs ${moneyText(l.balance * (l.hedgedShare ?? 0) * 0.01, cur).en} a year.`, `Cere băncii o ofertă pentru un nou cap sau swap pe perioada rămasă. Fără el, fiecare punct de creștere a dobânzii costă ${moneyText(l.balance * (l.hedgedShare ?? 0) * 0.01, cur).ro} pe an.`),
      });
    }
    const loan = ds.loans.find((x) => x.id === l.id);
    if (l.rateType === "floating" && loan?.hedgeKind === "none" && l.balance > 0 && l.unhedged / l.balance > 0.5) {
      out.push({
        ...lb, key: `unhedged-${l.id}`, kind: "hedge", status: "planned", severity: "na", actBy: null, eventDate: null, impact: l.unhedged * 0.02, impactKind: "per_year",
        situation: T(`${pctText(l.unhedged / l.balance)} of the balance floats with no hedge.`, `${pctText(l.unhedged / l.balance)} din sold are dobândă variabilă fără acoperire.`),
        next: T(`A 2-point rise would cost ${moneyText(l.unhedged * 0.02, cur).en} a year. Ask the bank for cap and swap prices and decide whether to keep the exposure.`, `O creștere de 2 puncte ar costa ${moneyText(l.unhedged * 0.02, cur).ro} pe an. Cere băncii prețuri pentru cap și swap și decide dacă păstrezi expunerea.`),
      });
    }
  }

  // Buildings: insurance, seismic, energy.
  for (const p of ds.properties) {
    if (!ids.has(p.id)) continue;
    const r = p.risk;
    const pb = { ...base, propertyId: p.id, propertyName: p.name, title: p.name };
    if (r?.insuranceEndsOn) {
      const actBy = addDays(r.insuranceEndsOn, -INSURANCE_WARN_DAYS);
      if (r.insuranceEndsOn < asOf) out.push({ ...pb, key: `ins-${p.id}`, kind: "insurance", status: "decision", severity: "bad", actBy: asOf, eventDate: r.insuranceEndsOn, impact: p.value ?? 0, impactKind: "at_stake",
        situation: T("The insurance policy has ended.", "Polița de asigurare a expirat."),
        next: T("Renew it now: a loss would be uninsured, and loan agreements require cover. Then enter the new end date.", "Reînnoiește-o acum: o pagubă nu ar fi acoperită, iar contractele de credit cer asigurare. Apoi introdu noua dată de expirare.") });
      else if (asOf >= actBy) out.push({ ...pb, key: `ins-${p.id}`, kind: "insurance", status: "now", severity: "na", actBy, eventDate: r.insuranceEndsOn, impact: p.value ?? 0, impactKind: "at_stake",
        situation: T(`The insurance policy ends within ${INSURANCE_WARN_DAYS} days.`, `Polița de asigurare expiră în ${INSURANCE_WARN_DAYS} de zile.`),
        next: T("Ask the broker for renewal terms. Check that the sum insured still covers rebuilding.", "Cere brokerului condițiile de reînnoire. Verifică dacă suma asigurată acoperă încă reconstrucția.") });
    }
    if (r?.seismic === "RsI") out.push({ ...pb, key: `seis-${p.id}`, kind: "seismic", status: "decision", severity: "bad", actBy: null, eventDate: null, impact: p.value ?? 0, impactKind: "at_stake",
      situation: T("Seismic class RsI: the building may collapse in a major earthquake.", "Clasa de risc seismic RsI: clădirea se poate prăbuși la un cutremur major."),
      next: T("Get the strengthening design and its cost, and check the owner's obligations and use restrictions under Law 212/2022 with a lawyer.", "Obține proiectul de consolidare și costul lui și verifică cu un avocat obligațiile proprietarului și restricțiile de folosință conform Legii 212/2022.") });
    else if ((r?.seismic == null || r.seismic === "not_assessed") && p.yearBuilt != null && p.yearBuilt < SEISMIC_CODE_YEAR) out.push({ ...pb, key: `seis-${p.id}`, kind: "seismic", status: "planned", severity: "na", actBy: null, eventDate: null, impact: p.value ?? 0, impactKind: "at_stake",
      situation: T(`Built in ${p.yearBuilt}, before the 1978 design code, with no seismic survey recorded.`, `Construită în ${p.yearBuilt}, înainte de normativul din 1978, fără expertiză seismică înregistrată.`),
      next: T("Commission a technical survey (expertiză tehnică) and record the class. Lenders and buyers will ask for it.", "Comandă o expertiză tehnică și înregistrează clasa. Creditorii și cumpărătorii o vor cere.") });
    if (r?.epc === "F" || r?.epc === "G") out.push({ ...pb, key: `epc-${p.id}`, kind: "energy", status: "planned", severity: "na", actBy: null, eventDate: null, impact: p.value ?? 0, impactKind: "at_stake",
      situation: T(`Energy class ${r.epc}.`, `Clasa energetică ${r.epc}.`),
      next: T("Get a renovation estimate and put it in the capital plan. EU rules require the least efficient buildings to improve first, and tenants and lenders increasingly ask for it.", "Obține o estimare de renovare și include-o în planul de investiții. Regulile UE cer îmbunătățirea mai întâi a clădirilor cele mai puțin eficiente, iar chiriașii și creditorii o cer tot mai des.") });
  }

  // Tenants: weak grades on a meaningful share of rent, and old debt.
  const tenantProp = new Map<string, string>();
  for (const o of profile.income.outlooks) tenantProp.set(o.tenantGroupId, o.propertyId);
  for (const t of profile.income.tenants) {
    const pid = tenantProp.get(t.key) ?? null;
    if ((t.grade ?? 0) >= 4 && t.pct >= 0.05) {
      const months = t.rent > 0 ? t.security / (t.rent / 12) : 0;
      out.push({ ...base, key: `grade-${t.key}`, tenantId: t.key, kind: "tenant", status: "now", severity: t.grade === 5 ? "warn" : "na", propertyId: pid, propertyName: pid ? name.get(pid) ?? null : null, title: t.label, actBy: null, eventDate: null,
        impact: t.rent, impactKind: "at_stake",
        situation: T(`Credit grade ${t.grade}, ${pctText(t.pct)} of rent, ${monthsText(Math.round(months)).en} of rent held as security.`, `Nota de credit ${t.grade}, ${pctText(t.pct)} din chirie, garanții de ${monthsText(Math.round(months)).ro} de chirie.`),
        next: T("Ask for a bank guarantee or a parent company guarantee to cover at least three months, and check payments every month.", "Cere o scrisoare de garanție bancară sau garanția companiei-mamă pentru cel puțin trei luni și verifică plățile lunar.") });
    }
  }
  const old = new Map<string, number>();
  for (const c of ds.openCharges) if (ids.has(c.propertyId) && daysBetween(c.dueDate, asOf) > 90) old.set(c.tenantId, (old.get(c.tenantId) ?? 0) + c.gross - c.paid);
  const tenantName = new Map(ds.leases.map((l) => [l.tenantId, { name: l.tenantName, pid: l.propertyId }]));
  for (const [tid, amt] of old) {
    if (amt < 1) continue;
    const tn = tenantName.get(tid);
    out.push({ ...base, key: `arr-${tid}`, tenantId: tid, kind: "arrears", status: "now", severity: "warn", propertyId: tn?.pid ?? null, propertyName: tn ? name.get(tn.pid) ?? null : null, title: tn?.name ?? "", actBy: null, eventDate: null,
      impact: amt, impactKind: "at_stake",
      situation: T(`${moneyText(amt, cur).en} more than 90 days late.`, `${moneyText(amt, cur).ro} cu peste 90 de zile întârziere.`),
      next: T("Draw on the deposit or guarantee, agree a written payment plan, or start recovery. Old debt is rarely paid in full.", "Execută garanția, convine în scris un plan de plată sau începe recuperarea. Datoriile vechi se recuperează rar integral.") });
  }

  // Space empty for more than a year.
  for (const u of unitViews(ds, ids)) {
    if (!u.lettable || u.lease || u.vacantDays == null || u.vacantDays <= 365) continue;
    const cost = (u.ervPerSqm ?? 0) * u.gla;
    out.push({ ...base, key: `vac-${u.id}`, kind: "vacancy", status: "now", severity: "na", propertyId: u.propertyId, propertyName: name.get(u.propertyId) ?? null, unitId: u.id, title: u.code, actBy: null, eventDate: null,
      impact: cost, impactKind: "per_month",
      situation: T(`Empty for ${monthsText(Math.round(u.vacantDays / 30.4375)).en}.`, `Liber de ${monthsText(Math.round(u.vacantDays / 30.4375)).ro}.`),
      next: T("Review the asking rent, the incentives and the fit-out with your agent. Space that has not let in a year usually needs one of the three to change.", "Revizuiește cu agentul chiria cerută, stimulentele și amenajarea. Spațiul neînchiriat de un an cere de obicei schimbarea uneia dintre ele.") });
  }

  // Data that the figures above rely on.
  for (const c of profile.coverage) {
    if (c.share == null || c.share >= 0.8) continue;
    out.push({ ...base, key: `data-${c.key}`, kind: "data", status: "planned", severity: "na", propertyId: null, propertyName: null, title: c.name.en, actBy: null, eventDate: null, impact: 0, impactKind: "at_stake",
      situation: T(`${c.name.en}: ${pctText(c.share)} filled in.`, `${c.name.ro}: ${pctText(c.share)} completat.`),
      next: T("Fill it in on each property's risk page or import it from Excel. Until then, Nerva uses its default assumptions.", "Completează pe pagina de risc a fiecărei proprietăți sau importă din Excel. Până atunci, Nerva folosește ipotezele implicite.") });
  }

  return out.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.actBy ?? "9999").localeCompare(b.actBy ?? "9999") || b.impact - a.impact);
}

// ---------- stress test ----------

export interface StressFigures { noi: number; value: number; debt: number; interest: number; principal: number; ltv: number | null; icr: number | null; dscr: number | null; debtYield: number | null; breaches: number; equityToCure: number }
export interface StressResult { base: StressFigures; stressed: StressFigures; loans: { id: string; name: string; base: StressFigures; stressed: StressFigures }[] }

export function figures(noi: number, value: number, debt: number, interest: number, principal: number, covenants: LoanRow["covenants"]): StressFigures {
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
  /** The lease's outlook: renewal chance used and expected costs. */
  outlook: LeaseOutlook | null;
  /** The lease's plan item, for a commercial lease with an end or break ahead. */
  plan: PlanItem | null;
  /** Share of the property's contracted rent. */
  shareOfProperty: number | null;
  monthsToEvent: number | null;
  event: "break" | "expiry" | null;
  eventDate: string | null;
  rentPerSqm: number | null;
  ervPerSqm: number | null;
  ervGapPct: number | null;
  securityMonths: number | null;
  arrears: m.ArrearsBuckets;
  /** Average days late over the last 3 months against the 9 months before. */
  payTrend: { recent: number | null; before: number | null };
  vacantDays: number | null;
  vacancyCostMonth: number | null;
  /** Points worth a look. Never red: a unit's own events are ordinary work. */
  notes: { level: "warn" | "na"; text: Txt }[];
}

export function unitRisk(ds: Dataset, unitId: string, settings: RiskSettings = DEFAULT_RISK_SETTINGS): UnitRisk | null {
  const unit = ds.units.find((x) => x.id === unitId);
  if (!unit) return null;
  return unitRiskList(ds, unit.propertyId, settings).find((x) => x.unitId === unitId) ?? null;
}

/** Units of one property with their outlook and notes, for the property risk page. */
export function unitRiskList(ds: Dataset, propertyId: string, settings: RiskSettings = DEFAULT_RISK_SETTINGS): UnitRisk[] {
  const propRent = m.sum(ds.leases.filter((l) => l.propertyId === propertyId).map((l) => l.contractedRent));
  const outlooks = new Map(leaseOutlooks(ds, new Set([propertyId]), settings).map((o) => [o.leaseId, o]));
  const pname = ds.properties.find((p) => p.id === propertyId)?.name ?? null;
  const horizon = addMonths(ds.asOf, settings.talkMonths.commercial + 6);
  return unitViews(ds, new Set([propertyId])).map((u) => {
    const o = u.lease ? outlooks.get(u.lease.leaseId) ?? null : null;
    const plan = o && o.leaseType !== "residential" && o.eventDate <= horizon ? leasePlanItem(o, settings, ds.asOf, ds.currency, pname) : null;
    return buildUnitRisk(ds, u, propRent, o, plan);
  });
}

function buildUnitRisk(ds: Dataset, u: ReturnType<typeof unitViews>[number], propRent: number, outlook: LeaseOutlook | null, plan: PlanItem | null): UnitRisk {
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
  const notes: UnitRisk["notes"] = [];
  if (lease) {
    if (arrears.d90plus > 0) notes.push({ level: "warn", text: T("Rent more than 90 days late.", "Chirie cu peste 90 de zile întârziere.") });
    else if (arrears.d31_60 + arrears.d61_90 > 0) notes.push({ level: "na", text: T("Rent more than 30 days late.", "Chirie cu peste 30 de zile întârziere.") });
    if (lease.tenantKind !== "natural_person" && (lease.creditGrade ?? 0) >= 4) notes.push({ level: "warn", text: T(`Tenant credit grade ${lease.creditGrade}.`, `Nota de credit a chiriașului: ${lease.creditGrade}.`) });
    if (securityMonths != null && securityMonths < 1 && lease.leaseType !== "residential") notes.push({ level: "na", text: securityMonths === 0 ? T("No deposit or guarantee recorded.", "Nicio garanție înregistrată.") : T("Less than one month of rent held as security.", "Garanție mai mică de o lună de chirie.") });
    if (u.ervGapPct != null && u.ervGapPct > 0.15) notes.push({ level: "na", text: T(`Rent is ${Math.round(u.ervGapPct * 100)}% above market: expect it to fall at renewal.`, `Chiria este cu ${Math.round(u.ervGapPct * 100)}% peste piață: așteaptă-te să scadă la reînnoire.`) });
    if (payTrend.recent != null && payTrend.before != null && payTrend.recent - payTrend.before > 10) notes.push({ level: "warn", text: T(`Pays ${Math.round(payTrend.recent - payTrend.before)} days later than before.`, `Plătește cu ${Math.round(payTrend.recent - payTrend.before)} zile mai târziu decât înainte.`) });
  } else if (u.lettable && u.vacantDays != null && u.vacantDays > 180) {
    const mt = monthsText(Math.round(u.vacantDays / 30.4375));
    notes.push({ level: u.vacantDays > 365 ? "warn" : "na", text: T(`Empty for ${mt.en}.`, `Liber de ${mt.ro}.`) });
  }
  return {
    unitId: u.id, propertyId: u.propertyId, code: u.code, floor: u.floorLabel, gla: u.gla, lettable: u.lettable, status: u.status, lease, outlook, plan,
    shareOfProperty: lease && propRent > 0 ? lease.contractedRent / propRent : null, monthsToEvent, event, eventDate: ev,
    rentPerSqm: u.rentPerSqm, ervPerSqm: u.ervPerSqm, ervGapPct: u.ervGapPct, securityMonths, arrears, payTrend,
    vacantDays: u.vacantDays, vacancyCostMonth: !lease && u.lettable && u.ervPerSqm != null ? u.ervPerSqm * u.gla : null,
    notes: notes.sort((a, b) => (a.level === b.level ? 0 : a.level === "warn" ? -1 : 1)),
  };
}

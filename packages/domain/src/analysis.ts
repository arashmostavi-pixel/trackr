/**
 * Portfolio analysis: stress tests and scenarios, risk factors, liquidity, performance attribution,
 * debt risk and portfolio optimisation. Every figure is a fixed, published rule over the dataset;
 * nothing is estimated by a model. See METRICS.md, "Analysis".
 */
import { debtService, loanBalance, pnl } from "./compute";
import { addDays, addMonths, daysBetween, forwardMonths, monthEnd, monthKey, trailingMonths, yearsBetween } from "./dates";
import * as m from "./metrics";
import { figures, loanRate, riskIndicator, riskProfile, type RefiParams, type StressFigures, thresholdOf, unhedgedBalance } from "./risk-profile";
import { DEFAULT_RISK_SETTINGS, leasingGroupOf, pdOf, renewalChance, type RiskSettings } from "./risk-settings";
import type { Dataset, LeaseRow, LoanRow, PropertyRow } from "./types";

// ---------- scope ----------

const operating = (p: PropertyRow) => p.type !== "land" && p.type !== "development";
const scopeIds = (ds: Dataset, scope?: Set<string>) => new Set(ds.properties.filter((p) => !scope || scope.has(p.id)).map((p) => p.id));
const loansIn = (ds: Dataset, ids: Set<string>) => ds.loans.filter((l) => l.propertyIds.some((id) => ids.has(id)) && loanBalance(l, ds.asOf) > 0.5);

// ---------- scenarios ----------

/**
 * One scenario, as changes from today. All fractions: rent -0.1 is rents 10% lower.
 * - rent: change in rent levels on every lease.
 * - vacancy: extra share of rent and service charge lost to empty space.
 * - yieldShift: change in valuation yields (0.005 = 50 basis points); values move inversely.
 * - value: a further change in values on top of what NOI and yields imply.
 * - rate: rise in interest on floating debt not covered by a hedge in force.
 * - costs: change in operating costs.
 * - fx: change in the value of the other currency (EUR or RON) against the reporting currency.
 * - topTenants: how many of the largest tenants (by rent, groups counted once) stop paying.
 */
export interface Shock { rent: number; vacancy: number; yieldShift: number; value: number; rate: number; costs: number; fx: number; topTenants: number }

export const NO_SHOCK: Shock = { rent: 0, vacancy: 0, yieldShift: 0, value: 0, rate: 0, costs: 0, fx: 0, topTenants: 0 };

export interface Scenario { key: string; name: { en: string; ro: string }; note: { en: string; ro: string }; shock: Shock }

/** Nerva's preset scenarios. Organizations add their own; these are not a supervisor's. */
export const SCENARIO_PRESETS: Scenario[] = [
  { key: "moderate", name: { en: "Moderate downturn", ro: "Recesiune moderată" }, note: { en: "Rents 5% lower, 5% more empty space, yields 0.5 points higher, rates 1 point higher, costs 5% higher.", ro: "Chirii cu 5% mai mici, 5% mai mult spațiu liber, randamente cu 0,5 puncte mai mari, dobânzi cu 1 punct mai mari, costuri cu 5% mai mari." }, shock: { ...NO_SHOCK, rent: -0.05, vacancy: 0.05, yieldShift: 0.005, rate: 0.01, costs: 0.05 } },
  { key: "severe", name: { en: "Severe downturn", ro: "Recesiune severă" }, note: { en: "Rents 10% lower, 10% more empty space, yields 1 point higher, rates 2 points higher, costs 10% higher.", ro: "Chirii cu 10% mai mici, 10% mai mult spațiu liber, randamente cu 1 punct mai mari, dobânzi cu 2 puncte mai mari, costuri cu 10% mai mari." }, shock: { ...NO_SHOCK, rent: -0.1, vacancy: 0.1, yieldShift: 0.01, rate: 0.02, costs: 0.1 } },
  { key: "deep", name: { en: "Deep downturn", ro: "Criză profundă" }, note: { en: "Rents 20% lower, 15% more empty space, yields 1.5 points higher, rates 3 points higher, and the largest tenant stops paying.", ro: "Chirii cu 20% mai mici, 15% mai mult spațiu liber, randamente cu 1,5 puncte mai mari, dobânzi cu 3 puncte mai mari, iar cel mai mare chiriaș nu mai plătește." }, shock: { ...NO_SHOCK, rent: -0.2, vacancy: 0.15, yieldShift: 0.015, rate: 0.03, costs: 0.05, topTenants: 1 } },
  { key: "rates", name: { en: "Interest rates up", ro: "Dobânzi în creștere" }, note: { en: "Rates 3 points higher; valuation yields follow by 0.75 points. Rents unchanged.", ro: "Dobânzi cu 3 puncte mai mari; randamentele de evaluare cresc cu 0,75 puncte. Chiriile nu se schimbă." }, shock: { ...NO_SHOCK, rate: 0.03, yieldShift: 0.0075 } },
  { key: "fx", name: { en: "Currency moves 15%", ro: "Cursul se mișcă 15%" }, note: { en: "The other currency loses 15% against the reporting currency: rent and debt agreed in it are worth 15% less.", ro: "Cealaltă monedă pierde 15% față de moneda de raportare: chiria și datoria în acea monedă valorează cu 15% mai puțin." }, shock: { ...NO_SHOCK, fx: -0.15 } },
  { key: "tenant", name: { en: "Two largest tenants leave", ro: "Pleacă cei mai mari doi chiriași" }, note: { en: "The two largest tenant groups stop paying and their space stays empty.", ro: "Cele mai mari două grupuri de chiriași nu mai plătesc, iar spațiul rămâne liber." }, shock: { ...NO_SHOCK, topTenants: 2 } },
];

export function mergeShock(raw: unknown): Shock {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (k: keyof Shock, lo: number, hi: number) => {
    const v = typeof r[k] === "number" ? (r[k] as number) : Number(r[k]);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0;
  };
  return {
    rent: n("rent", -0.9, 1), vacancy: n("vacancy", 0, 0.9), yieldShift: n("yieldShift", -0.05, 0.1), value: n("value", -0.9, 1),
    rate: n("rate", -0.05, 0.15), costs: n("costs", -0.5, 2), fx: n("fx", -0.6, 0.6), topTenants: Math.round(n("topTenants", 0, 10)),
  };
}

export interface ScenarioProperty {
  id: string; name: string; type: string; city: string | null;
  base: { noi: number; value: number; debt: number; ltv: number | null };
  stressed: { noi: number; value: number; debt: number; ltv: number | null };
  /** Valuation yield used: the valuer's, else NOI / value. */
  yield: number | null;
}

export interface ScenarioTotals extends StressFigures { equity: number }

export interface ScenarioResult {
  shock: Shock;
  base: ScenarioTotals;
  stressed: ScenarioTotals;
  properties: ScenarioProperty[];
  loans: { id: string; name: string; lender: string; base: StressFigures; stressed: StressFigures }[];
  /** Tenant groups that stop paying under `topTenants`. */
  lostTenants: { key: string; label: string; rentAnnual: number }[];
}

interface PropBase { rent: number; sc: number; other: number; opex: number; noi: number; value: number; yield: number | null; otherCcyShare: number }

function propertyBase(ds: Dataset, p: PropertyRow, months: string[]): PropBase {
  const x = pnl(ds, [p.id], months);
  const noi = m.noi(x);
  const value = p.value ?? 0;
  const leases = ds.leases.filter((l) => l.propertyId === p.id);
  const rent = m.sum(leases.map((l) => l.contractedRent));
  const other = m.sum(leases.filter((l) => (l.contractCurrency ?? ds.currency) !== ds.currency).map((l) => l.contractedRent));
  const y = p.capRate != null && p.capRate > 0 ? p.capRate : value > 0 && noi > 0 ? noi / value : null;
  return { rent: x.rent, sc: x.serviceChargeIncome, other: x.otherIncome, opex: x.opex, noi, value, yield: y, otherCcyShare: rent > 0 ? other / rent : 0 };
}

/** Rent a year per tenant group, largest first. */
function tenantGroups(ds: Dataset, ids: Set<string>) {
  const g = new Map<string, { key: string; label: string; rentAnnual: number }>();
  for (const l of ds.leases) {
    if (!ids.has(l.propertyId)) continue;
    const cur = g.get(l.tenantGroupId) ?? { key: l.tenantGroupId, label: l.tenantName, rentAnnual: 0 };
    cur.rentAnnual += l.contractedRent * 12;
    g.set(l.tenantGroupId, cur);
  }
  return [...g.values()].sort((a, b) => b.rentAnnual - a.rentAnnual);
}

/**
 * Applies a scenario. Per property, NOI is recomputed from the shocked rent, service charge and
 * costs; value follows NOI at the property's valuation yield (value = NOI / yield), moved by the
 * yield shift and any further value change. Loans are measured on their own security, with the
 * extra interest on unhedged floating debt; debt in the other currency moves with `fx`.
 */
export function runScenario(ds: Dataset, scope: Set<string> | undefined, shock: Shock): ScenarioResult {
  const ids = scopeIds(ds, scope);
  const months = trailingMonths(ds.asOf, 12);
  const lostTenants = shock.topTenants > 0 ? tenantGroups(ds, scopeIds(ds)).slice(0, shock.topTenants) : [];
  const lost = new Set(lostTenants.map((t) => t.key));
  const props = new Map<string, { p: PropertyRow; b: PropBase; noi: number; value: number }>();
  for (const p of ds.properties) {
    if (!operating(p)) {
      const v = p.value ?? 0;
      props.set(p.id, { p, b: { rent: 0, sc: 0, other: 0, opex: 0, noi: 0, value: v, yield: null, otherCcyShare: 0 }, noi: 0, value: v * (1 + shock.value) });
      continue;
    }
    const b = propertyBase(ds, p, months);
    const leases = ds.leases.filter((l) => l.propertyId === p.id);
    const contracted = m.sum(leases.map((l) => l.contractedRent));
    const lostShare = contracted > 0 ? m.sum(leases.filter((l) => lost.has(l.tenantGroupId)).map((l) => l.contractedRent)) / contracted : 0;
    const fxFactor = 1 + shock.fx * b.otherCcyShare;
    const keep = (1 - shock.vacancy) * (1 - lostShare);
    const rent = b.rent * (1 + shock.rent) * keep * fxFactor;
    const sc = b.sc * keep;
    const opex = b.opex * (1 + shock.costs);
    const noi = rent + sc + b.other - opex;
    let value = b.value;
    if (b.value > 0) {
      const incomeFactor = b.noi > 0 ? Math.max(0, noi) / b.noi : 1;
      const yieldFactor = b.yield != null && b.yield + shock.yieldShift > 0.005 ? b.yield / (b.yield + shock.yieldShift) : 1;
      value = b.value * incomeFactor * yieldFactor * (1 + shock.value);
    }
    props.set(p.id, { p, b, noi, value });
  }
  const sumOf = (pids: Iterable<string>, k: "base" | "stressed", f: "noi" | "value") => {
    let t = 0;
    for (const id of pids) { const x = props.get(id); if (x) t += k === "base" ? (f === "noi" ? x.b.noi : x.b.value) : x[f]; }
    return t;
  };
  const otherCcy = (l: LoanRow) => (l.currency ?? ds.currency) !== ds.currency;
  const loans = loansIn(ds, ids).map((l) => {
    const pids = new Set(l.propertyIds);
    const bal = loanBalance(l, ds.asOf);
    const svc = debtService(l, addMonths(ds.asOf, -12), ds.asOf);
    const fx = otherCcy(l) ? 1 + shock.fx : 1;
    const extra = unhedgedBalance(l, ds.asOf) * shock.rate * fx;
    return {
      id: l.id, name: l.name, lender: l.lender,
      base: figures(sumOf(pids, "base", "noi"), sumOf(pids, "base", "value"), bal, svc.interest, svc.principal, l.covenants),
      stressed: figures(sumOf(pids, "stressed", "noi"), sumOf(pids, "stressed", "value"), bal * fx, svc.interest * fx + extra, svc.principal * fx, l.covenants),
    };
  });
  // Debt allocated to each property by its share of the value securing each loan.
  const alloc = (k: "base" | "stressed") => {
    const out = new Map<string, number>();
    for (const l of loans) {
      const src = ds.loans.find((x) => x.id === l.id)!;
      const total = sumOf(src.propertyIds, "base", "value");
      for (const id of src.propertyIds) {
        const share = total > 0 ? (props.get(id)?.b.value ?? 0) / total : 1 / src.propertyIds.length;
        out.set(id, (out.get(id) ?? 0) + l[k].debt * share);
      }
    }
    return out;
  };
  const debtBase = alloc("base");
  const debtStress = alloc("stressed");
  const properties: ScenarioProperty[] = [...ids].map((id) => {
    const x = props.get(id)!;
    const db = debtBase.get(id) ?? 0;
    const dsd = debtStress.get(id) ?? 0;
    return {
      id, name: x.p.name, type: x.p.type, city: x.p.city, yield: x.b.yield,
      base: { noi: x.b.noi, value: x.b.value, debt: db, ltv: db > 0 ? m.ltv(db, x.b.value) : null },
      stressed: { noi: x.noi, value: x.value, debt: dsd, ltv: dsd > 0 ? m.ltv(dsd, x.value) : null },
    };
  }).sort((a, b) => b.base.value - a.base.value);
  const totals = (k: "base" | "stressed"): ScenarioTotals => {
    const noi = sumOf(ids, k, "noi");
    const value = sumOf(ids, k, "value");
    const debt = m.sum(loans.map((l) => l[k].debt));
    const interest = m.sum(loans.map((l) => l[k].interest));
    const principal = m.sum(loans.map((l) => l[k].principal));
    const secured = new Set(loans.flatMap((l) => ds.loans.find((x) => x.id === l.id)!.propertyIds));
    const securedValue = sumOf(secured, k, "value");
    const securedNoi = sumOf(secured, k, "noi");
    const f = figures(securedNoi, securedValue, debt, interest, principal, []);
    return {
      ...f, noi, value,
      ltv: loans.length ? f.ltv : null, icr: loans.length ? f.icr : null, dscr: loans.length ? f.dscr : null,
      debtYield: loans.length ? m.ratio(securedNoi, debt) : null,
      breaches: m.sum(loans.map((l) => l[k].breaches)), equityToCure: m.sum(loans.map((l) => l[k].equityToCure)),
      equity: value - debt,
    };
  };
  return { shock, base: totals("base"), stressed: totals("stressed"), properties, loans, lostTenants };
}

/** Several scenarios side by side. */
export function compareScenarios(ds: Dataset, scope: Set<string> | undefined, list: { key: string; shock: Shock }[]) {
  return list.map((s) => ({ key: s.key, result: runScenario(ds, scope, s.shock) }));
}

// ---------- risk factors ----------

export interface Factor { key: keyof Shock | "topTenants"; name: { en: string; ro: string }; down: Shock; up: Shock; downLabel: string; upLabel: string }

/** Standard moves for the sensitivity table: each factor alone, both ways where both ways exist. */
export const FACTORS: Factor[] = [
  { key: "rent", name: { en: "Rent levels ±10%", ro: "Nivelul chiriilor ±10%" }, down: { ...NO_SHOCK, rent: -0.1 }, up: { ...NO_SHOCK, rent: 0.1 }, downLabel: "-10%", upLabel: "+10%" },
  { key: "vacancy", name: { en: "Empty space +5 points", ro: "Spațiu liber +5 puncte" }, down: { ...NO_SHOCK, vacancy: 0.05 }, up: NO_SHOCK, downLabel: "+5 pt", upLabel: "" },
  { key: "yieldShift", name: { en: "Valuation yields ±0.5 points", ro: "Randamente de evaluare ±0,5 puncte" }, down: { ...NO_SHOCK, yieldShift: 0.005 }, up: { ...NO_SHOCK, yieldShift: -0.005 }, downLabel: "+0.5 pt", upLabel: "-0.5 pt" },
  { key: "rate", name: { en: "Interest rates ±1 point", ro: "Dobânzi ±1 punct" }, down: { ...NO_SHOCK, rate: 0.01 }, up: { ...NO_SHOCK, rate: -0.01 }, downLabel: "+1 pt", upLabel: "-1 pt" },
  { key: "costs", name: { en: "Operating costs ±10%", ro: "Costuri de exploatare ±10%" }, down: { ...NO_SHOCK, costs: 0.1 }, up: { ...NO_SHOCK, costs: -0.1 }, downLabel: "+10%", upLabel: "-10%" },
  { key: "fx", name: { en: "Other currency ±10%", ro: "Cealaltă monedă ±10%" }, down: { ...NO_SHOCK, fx: -0.1 }, up: { ...NO_SHOCK, fx: 0.1 }, downLabel: "-10%", upLabel: "+10%" },
  { key: "topTenants", name: { en: "Largest tenant leaves", ro: "Pleacă cel mai mare chiriaș" }, down: { ...NO_SHOCK, topTenants: 1 }, up: NO_SHOCK, downLabel: "1", upLabel: "" },
];

export interface FactorRow {
  key: string; name: { en: string; ro: string }; downLabel: string; upLabel: string;
  down: { noi: number; value: number; equity: number; ltv: number | null; icr: number | null };
  up: { noi: number; value: number; equity: number; ltv: number | null; icr: number | null } | null;
  /** Change in equity on the bad side, as a share of equity today. */
  equityPct: number | null;
}

export interface Exposure { key: string; label: string; amount: number; pct: number }

/**
 * Sensitivity to each factor on its own (a tornado), ordered by the damage on the bad side, and
 * where rent, value and debt are concentrated.
 */
export function riskFactors(ds: Dataset, scope?: Set<string>, settings: RiskSettings = DEFAULT_RISK_SETTINGS) {
  const base = runScenario(ds, scope, NO_SHOCK);
  const pick = (r: ScenarioResult) => ({ noi: r.stressed.noi - base.base.noi, value: r.stressed.value - base.base.value, equity: r.stressed.equity - base.base.equity, ltv: r.stressed.ltv, icr: r.stressed.icr });
  const rows: FactorRow[] = FACTORS.map((f) => {
    const down = pick(runScenario(ds, scope, f.down));
    const hasUp = f.upLabel !== "";
    return { key: f.key, name: f.name, downLabel: f.downLabel, upLabel: f.upLabel, down, up: hasUp ? pick(runScenario(ds, scope, f.up)) : null, equityPct: base.base.equity > 0 ? down.equity / base.base.equity : null };
  }).sort((a, b) => a.down.equity - b.down.equity);
  const ids = scopeIds(ds, scope);
  const leases = ds.leases.filter((l) => ids.has(l.propertyId));
  const props = ds.properties.filter((p) => ids.has(p.id));
  const loans = loansIn(ds, ids);
  const share = (lines: { key: string; label: string; amount: number }[]): Exposure[] => {
    const g = new Map<string, { key: string; label: string; amount: number }>();
    for (const x of lines) { const c = g.get(x.key) ?? { key: x.key, label: x.label, amount: 0 }; c.amount += x.amount; g.set(x.key, c); }
    const total = m.sum([...g.values()].map((x) => x.amount));
    return [...g.values()].map((x) => ({ ...x, pct: total > 0 ? x.amount / total : 0 })).sort((a, b) => b.amount - a.amount);
  };
  const typeOf = new Map(props.map((p) => [p.id, p.type]));
  const cityOf = new Map(props.map((p) => [p.id, p.city ?? "–"]));
  const hhi = (xs: Exposure[]) => (xs.length ? m.sum(xs.map((x) => x.pct * x.pct)) : null);
  const exposures = {
    rentByType: share(leases.map((l) => ({ key: typeOf.get(l.propertyId) ?? "other", label: typeOf.get(l.propertyId) ?? "other", amount: l.contractedRent * 12 }))),
    rentByCity: share(leases.map((l) => ({ key: cityOf.get(l.propertyId)!, label: cityOf.get(l.propertyId)!, amount: l.contractedRent * 12 }))),
    rentBySector: share(leases.map((l) => ({ key: l.sector ?? "none", label: l.sector ?? "none", amount: l.contractedRent * 12 }))),
    rentByCurrency: share(leases.map((l) => ({ key: l.contractCurrency ?? ds.currency, label: l.contractCurrency ?? ds.currency, amount: l.contractedRent * 12 }))),
    rentByGrade: share(leases.map((l) => ({ key: String(l.tenantKind === "natural_person" ? "person" : l.creditGrade ?? "none"), label: String(l.tenantKind === "natural_person" ? "person" : l.creditGrade ?? "none"), amount: l.contractedRent * 12 }))),
    valueByType: share(props.filter((p) => p.value).map((p) => ({ key: p.type, label: p.type, amount: p.value! }))),
    valueByCity: share(props.filter((p) => p.value).map((p) => ({ key: p.city ?? "–", label: p.city ?? "–", amount: p.value! }))),
    debtByLender: share(loans.map((l) => ({ key: l.lender, label: l.lender, amount: loanBalance(l, ds.asOf) }))),
    // A partly hedged loan counts in both rows, each with its own part of the balance.
    debtByRate: share(loans.flatMap((l) => {
      const bal = loanBalance(l, ds.asOf);
      if (l.rateType !== "floating") return [{ key: "fixed", label: "", amount: bal }];
      const open = unhedgedBalance(l, ds.asOf);
      return [{ key: "hedged", label: "", amount: bal - open }, { key: "floating", label: "", amount: open }].filter((x) => x.amount > 0);
    })),
    debtByCurrency: share(loans.map((l) => ({ key: l.currency ?? ds.currency, label: l.currency ?? ds.currency, amount: loanBalance(l, ds.asOf) }))),
  };
  const expectedLoss = m.sum(leases.map((l) => pdOf(settings, l.tenantKind === "natural_person" ? null : l.creditGrade) * l.contractedRent * (settings.recoveryMonths + 6)));
  return {
    base: base.base, rows, exposures,
    concentration: { rentByType: hhi(exposures.rentByType), rentByCity: hhi(exposures.rentByCity), rentBySector: hhi(exposures.rentBySector), valueByCity: hhi(exposures.valueByCity), debtByLender: hhi(exposures.debtByLender) },
    /** Value / equity: how much a 1% fall in value moves equity. */
    leverageMultiple: base.base.equity > 0 ? base.base.value / base.base.equity : null,
    creditLossYear: expectedLoss,
  };
}

// ---------- liquidity ----------

export interface LiquidityParams {
  openingCash: number;
  /** Cash the organization wants never to fall below. */
  minimumCash: number;
  months: number;
  /** Assume loans are refinanced at maturity up to what the refinancing test allows. */
  refinance: boolean;
  /** Extra stress on collections (0.1 = 10% less collected) and on floating rates. */
  collectionStress: number;
  rateRise: number;
}

export const DEFAULT_LIQUIDITY: LiquidityParams = { openingCash: 0, minimumCash: 0, months: 24, refinance: true, collectionStress: 0, rateRise: 0 };

export interface LiquidityMonth {
  month: string;
  rent: number; serviceCharge: number; collected: number;
  opex: number; capex: number; interest: number; principal: number; balloon: number; refinanced: number;
  net: number; cash: number;
}

/**
 * Month-by-month cash. Rent and service charge are expected values: each lease runs to its end,
 * then the tenant stays with the chance from the leasing assumptions (moved by the renewal stage),
 * or the space is re-let after the usual empty and rent-free months at market rent where known.
 * What is collected is that times the collection rate of the last 12 months. Costs are the
 * budget, else the last 12 months' average; capital works are the CAPEX plan; debt service is the
 * repayment schedule. A loan's final payment is refinanced up to the largest new loan the
 * refinancing test allows; the rest is paid from cash.
 */
export function liquidityForecast(ds: Dataset, scope: Set<string> | undefined, params: LiquidityParams, settings: RiskSettings = DEFAULT_RISK_SETTINGS, refi?: RefiParams) {
  const ids = scopeIds(ds, scope);
  const months = forwardMonths(ds.asOf, Math.max(1, Math.min(60, params.months)));
  const ttm = trailingMonths(ds.asOf, 12);
  const billing = ds.billing.filter((b) => ids.has(b.propertyId) && ttm.includes(b.month));
  const collectionRate = ds.tracksPayments ? (m.collectionRate(billing) ?? 1) : 1;
  const collect = Math.max(0, Math.min(1, collectionRate * (1 - params.collectionStress)));
  const opexTtm = pnl(ds, [...ids].filter((id) => operating(ds.properties.find((p) => p.id === id)!)), ttm).opex / 12;
  const typeOf = new Map(ds.properties.map((p) => [p.id, p.type]));
  const leases = ds.leases.filter((l) => ids.has(l.propertyId));
  const unitArea = new Map(ds.units.map((u) => [u.id, u]));
  const expectedRent = (l: LeaseRow, first: string, last: string) => {
    const g = settings.leasing[leasingGroupOf(typeOf.get(l.propertyId) ?? "other", l.leaseType)];
    const share = (from: string, to: string) => {
      const a = from > first ? from : first;
      const b = to < last ? to : last;
      if (a > b) return 0;
      return (daysBetween(a, b) + 1) / (daysBetween(first, last) + 1);
    };
    if (l.start && l.start > last) return { rent: 0, sc: 0 };
    const before = share(l.start ?? first, l.end);
    if (l.end >= last) return { rent: l.contractedRent * before, sc: l.serviceCharge * before };
    const chance = renewalChance(g.renewal, l.renewalStage);
    const u = unitArea.get(l.unitId);
    const market = u?.ervPerSqm && l.area ? u.ervPerSqm * l.area : l.contractedRent;
    const reletFrom = addMonths(l.end, Math.round(g.downtime + g.freeRent));
    const scFrom = addMonths(l.end, Math.round(g.downtime));
    const after = share(addDays(l.end, 1), last);
    const rent = l.contractedRent * before + chance * l.contractedRent * after + (1 - chance) * market * share(reletFrom, last);
    const sc = l.serviceCharge * before + chance * l.serviceCharge * after + (1 - chance) * l.serviceCharge * share(scFrom, last);
    return { rent, sc };
  };
  const loans = loansIn(ds, ids);
  const profile = params.refinance ? riskProfile(ds, scope, { refi, settings }) : null;
  const gap = new Map(profile?.debt.loans.map((l) => [l.id, l.equityNeeded]) ?? []);
  let cash = params.openingCash;
  const out: LiquidityMonth[] = months.map((month) => {
    const first = `${month}-01`;
    const last = monthEnd(first);
    let rent = 0, sc = 0;
    for (const l of leases) { const e = expectedRent(l, first, last); rent += e.rent; sc += e.sc; }
    let budgeted: number | null = null;
    let capex = 0;
    for (const id of ids) {
      const b = ds.budgets.filter((x) => x.propertyId === id && x.month === month && !["rental_income", "service_charge_income", "other_income"].includes(x.line));
      if (b.length) budgeted = (budgeted ?? 0) + m.sum(b.map((x) => x.amount));
      capex += m.sum(ds.capex.filter((c) => c.propertyId === id && c.month === month).map((c) => c.amount));
    }
    const opex = budgeted ?? opexTtm;
    let interest = 0, principal = 0, balloon = 0, refinanced = 0;
    for (const l of loans) {
      for (const s of l.schedule.filter((x) => monthKey(x.date) === month)) {
        const atMaturity = monthKey(l.maturity) === month;
        interest += s.interest + unhedgedBalance(l, ds.asOf) * params.rateRise / 12;
        if (atMaturity) {
          const due = s.principal + s.balance;
          balloon += due;
          if (params.refinance) refinanced += Math.max(0, due - (gap.get(l.id) ?? 0));
        } else principal += s.principal;
      }
    }
    const collected = (rent + sc) * collect;
    const net = collected - opex - capex - interest - principal - balloon + refinanced;
    cash += net;
    return { month, rent, serviceCharge: sc, collected, opex, capex, interest, principal, balloon, refinanced, net, cash };
  });
  const low = out.reduce((a, b) => (b.cash < a.cash ? b : a), out[0]!);
  const firstBelow = out.find((x) => x.cash < params.minimumCash) ?? null;
  const next12 = out.slice(0, 12);
  const debtService12 = m.sum(next12.map((x) => x.interest + x.principal));
  const burn = m.sum(next12.map((x) => x.net)) / next12.length;
  return {
    params, collectionRate: collect, months: out,
    lowest: { month: low.month, cash: low.cash },
    firstBelowMinimum: firstBelow ? firstBelow.month : null,
    balloons: m.sum(out.map((x) => x.balloon)), refinanced: m.sum(out.map((x) => x.refinanced)),
    /** Months of debt service the opening cash pays for. */
    cashCover: debtService12 > 0 && params.openingCash > 0 ? params.openingCash / (debtService12 / 12) : null,
    /** Months until cash runs out at the average monthly net of the next 12 months; null when cash grows. */
    runway: burn < 0 ? Math.max(0, params.openingCash) / -burn : null,
    netYear: m.sum(next12.map((x) => x.net)),
  };
}

// ---------- performance attribution ----------

export interface AttributionRow {
  id: string; name: string; type: string; city: string | null;
  valueStart: number; valueEnd: number; capex: number; noi: number;
  /** Denominator: value at the start plus half the capital spent. */
  capitalEmployed: number;
  incomeReturn: number | null; capitalReturn: number | null; totalReturn: number | null;
  weight: number;
  /** Share of the portfolio's total return that came from this property. */
  contribution: number | null;
  valueIsFallback: boolean;
}

/**
 * Returns over the 12 months between two datasets, property by property, in the usual way of
 * property return indices: income return = NOI / (value at start + half the capital spent);
 * capital return = (value at end - value at start - capital spent) / the same; total = the two
 * together. A property's contribution is its weight times its return. Segments are compared with
 * the portfolio average (allocation is the weight difference times the segment's lead; here there
 * is no outside benchmark, so the portfolio average is the reference).
 */
export function performanceAttribution(ds: Dataset, prev: Dataset, scope?: Set<string>) {
  const ids = scopeIds(ds, scope);
  const months = trailingMonths(ds.asOf, 12);
  const before = new Map(prev.properties.map((p) => [p.id, p]));
  const rows: AttributionRow[] = [];
  for (const p of ds.properties) {
    if (!ids.has(p.id)) continue;
    const b = before.get(p.id);
    if (!b || b.value == null || p.value == null) continue;
    const capex = Math.max(0, (p.totalCost ?? 0) - (b.totalCost ?? 0));
    const noi = operating(p) ? m.noi(pnl(ds, [p.id], months)) : 0;
    const employed = b.value + capex / 2;
    rows.push({
      id: p.id, name: p.name, type: p.type, city: p.city, valueStart: b.value, valueEnd: p.value, capex, noi, capitalEmployed: employed,
      incomeReturn: m.ratio(noi, employed), capitalReturn: employed > 0 ? (p.value - b.value - capex) / employed : null,
      totalReturn: employed > 0 ? (noi + p.value - b.value - capex) / employed : null,
      weight: 0, contribution: null, valueIsFallback: p.valueIsFallback || b.valueIsFallback,
    });
  }
  const employed = m.sum(rows.map((r) => r.capitalEmployed));
  for (const r of rows) {
    r.weight = employed > 0 ? r.capitalEmployed / employed : 0;
    r.contribution = r.totalReturn == null ? null : r.weight * r.totalReturn;
  }
  const noi = m.sum(rows.map((r) => r.noi));
  const gain = m.sum(rows.map((r) => r.valueEnd - r.valueStart - r.capex));
  const total = {
    valueStart: m.sum(rows.map((r) => r.valueStart)), valueEnd: m.sum(rows.map((r) => r.valueEnd)), capex: m.sum(rows.map((r) => r.capex)), noi, gain, capitalEmployed: employed,
    incomeReturn: m.ratio(noi, employed), capitalReturn: employed > 0 ? gain / employed : null, totalReturn: employed > 0 ? (noi + gain) / employed : null,
  };
  // Leverage: the return on the owner's money after interest.
  const loans = loansIn(prev, ids).concat(loansIn(ds, ids).filter((l) => !prev.loans.some((x) => x.id === l.id)));
  const debtStart = m.sum(loans.map((l) => loanBalance(l, prev.asOf)));
  const interest = m.sum(loans.map((l) => debtService(l, prev.asOf, ds.asOf).interest));
  const equityStart = total.valueStart - debtStart;
  const levered = equityStart > 0 ? (noi - interest + gain) / (equityStart + total.capex / 2) : null;
  const segment = (key: (r: AttributionRow) => string) => {
    const g = new Map<string, AttributionRow[]>();
    for (const r of rows) g.set(key(r), [...(g.get(key(r)) ?? []), r]);
    return [...g.entries()].map(([k, rs]) => {
      const e = m.sum(rs.map((r) => r.capitalEmployed));
      const tr = e > 0 ? m.sum(rs.map((r) => r.noi + r.valueEnd - r.valueStart - r.capex)) / e : null;
      const w = employed > 0 ? e / employed : 0;
      return {
        key: k, weight: w, incomeReturn: m.ratio(m.sum(rs.map((r) => r.noi)), e), totalReturn: tr,
        contribution: tr == null ? null : w * tr,
        /** Weight x (segment return - portfolio return): how much this segment lifted or held back the average. */
        relative: tr == null || total.totalReturn == null ? null : w * (tr - total.totalReturn),
      };
    }).sort((a, b) => (b.contribution ?? 0) - (a.contribution ?? 0));
  };
  // Contracted rent bridge, a year of rent at each date: what ended, what was let, what changed.
  const rentOf = (d: Dataset) => {
    const g = new Map<string, number>();
    for (const l of d.leases) if (ids.has(l.propertyId)) g.set(l.leaseId, (g.get(l.leaseId) ?? 0) + l.contractedRent * 12);
    return g;
  };
  const r0 = rentOf(prev);
  const r1 = rentOf(ds);
  let ended = 0, added = 0, changed = 0;
  for (const [id, v] of r0) { const now = r1.get(id); if (now == null) ended -= v; else changed += now - v; }
  for (const [id, v] of r1) if (!r0.has(id)) added += v;
  const prevMonths = trailingMonths(prev.asOf, 12);
  const opIds = [...ids].filter((id) => operating(ds.properties.find((p) => p.id === id)!));
  const p0 = pnl(prev, opIds, prevMonths);
  const p1 = pnl(ds, opIds, months);
  return {
    from: prev.asOf, to: ds.asOf, rows: rows.sort((a, b) => (b.contribution ?? 0) - (a.contribution ?? 0)), total,
    levered: { equityStart, debtStart, interest, returnOnEquity: levered },
    byType: segment((r) => r.type), byCity: segment((r) => r.city ?? "–"),
    rentBridge: { start: m.sum([...r0.values()]), ended, added, changed, end: m.sum([...r1.values()]) },
    noiBridge: {
      start: m.noi(p0), rent: p1.rent - p0.rent, serviceCharge: p1.serviceChargeIncome - p0.serviceChargeIncome,
      otherIncome: p1.otherIncome - p0.otherIncome, opex: -(p1.opex - p0.opex), end: m.noi(p1),
    },
    missing: ds.properties.filter((p) => ids.has(p.id) && !rows.some((r) => r.id === p.id)).map((p) => p.name),
  };
}

// ---------- debt risk ----------

export interface DebtLoanView {
  id: string; name: string; lender: string; currency: string; rateType: string; rate: number | null;
  balance: number; maturity: string; yearsLeft: number; hedged: number; unhedged: number;
  noi: number; value: number; interest: number; principal: number;
  ltv: number | null; icr: number | null; dscr: number | null; debtYield: number | null;
  /** Each test with how far it is from failing. Loan covenants first; else the organization's limits. */
  tests: { kind: string; source: "covenant" | "limit"; operator: "max" | "min"; threshold: number; actual: number | null; headroom: number | null; noiFall: number | null; valueFall: number | null; rateRise: number | null }[];
  interestUp: { up1: number; up2: number; up3: number };
}

/**
 * Debt in one place: cost, maturity, fixed and floating, lenders and currencies; each loan's tests
 * with the distance to breach (how far NOI or value can fall, or rates rise, before it fails);
 * maturities by year; and interest if rates rise 1, 2 or 3 points on unhedged floating debt.
 */
export function debtAnalysis(ds: Dataset, scope?: Set<string>, settings: RiskSettings = DEFAULT_RISK_SETTINGS) {
  const ids = scopeIds(ds, scope);
  const months = trailingMonths(ds.asOf, 12);
  const limit = (k: "ltv" | "icr" | "dscr") => thresholdOf(riskIndicator(k), settings);
  const loans: DebtLoanView[] = loansIn(ds, ids).map((l) => {
    const pids = new Set(l.propertyIds);
    const value = m.sum(ds.properties.filter((p) => pids.has(p.id) && p.value != null).map((p) => p.value!));
    const noi = m.noi(pnl(ds, pids, months));
    const balance = loanBalance(l, ds.asOf);
    const svc = debtService(l, addMonths(ds.asOf, -12), ds.asOf);
    const unhedged = unhedgedBalance(l, ds.asOf);
    const ltv = m.ltv(balance, value);
    const icr = m.icr(noi, svc.interest);
    const dscr = m.dscr(noi, svc.principal, svc.interest);
    const debtYield = m.ratio(noi, balance);
    const actualOf = (k: string) => (k === "ltv" ? ltv : k === "icr" ? icr : k === "dscr" ? dscr : k === "debt_yield" || k === "debtYield" ? debtYield : null);
    const distance = (kind: string, operator: "max" | "min", threshold: number) => {
      let noiFall: number | null = null, valueFall: number | null = null, rateRise: number | null = null;
      if (kind === "ltv" && value > 0 && threshold > 0) valueFall = 1 - balance / (threshold * value);
      if (kind === "icr" && noi > 0) { noiFall = 1 - (threshold * svc.interest) / noi; rateRise = unhedged > 0 ? (noi / threshold - svc.interest) / unhedged : null; }
      if (kind === "dscr" && noi > 0) { noiFall = 1 - (threshold * (svc.interest + svc.principal)) / noi; rateRise = unhedged > 0 ? (noi / threshold - svc.interest - svc.principal) / unhedged : null; }
      if ((kind === "debt_yield" || kind === "debtYield") && noi > 0) noiFall = 1 - (threshold * balance) / noi;
      return { noiFall, valueFall, rateRise, operator };
    };
    const own = l.covenants.map((c) => {
      const actual = actualOf(c.kind);
      return { kind: c.kind, source: "covenant" as const, threshold: c.threshold, actual, headroom: m.covenantHeadroom(actual, c.threshold, c.operator), ...distance(c.kind, c.operator, c.threshold) };
    });
    const covered = new Set(l.covenants.map((c) => c.kind));
    const limits = (["ltv", "icr", "dscr"] as const).filter((k) => !covered.has(k)).map((k) => {
      const threshold = limit(k).bad ?? (k === "ltv" ? 0.7 : k === "icr" ? 1.5 : 1.1);
      const operator = k === "ltv" ? ("max" as const) : ("min" as const);
      const actual = actualOf(k);
      return { kind: k, source: "limit" as const, threshold, actual, headroom: m.covenantHeadroom(actual, threshold, operator), ...distance(k, operator, threshold) };
    });
    return {
      id: l.id, name: l.name, lender: l.lender, currency: l.currency ?? ds.currency, rateType: l.rateType ?? "fixed", rate: loanRate(l, ds.asOf),
      balance, maturity: l.maturity, yearsLeft: yearsBetween(ds.asOf, l.maturity), hedged: balance - unhedged, unhedged,
      noi, value, interest: svc.interest, principal: svc.principal, ltv, icr, dscr, debtYield,
      tests: [...own, ...limits],
      interestUp: { up1: svc.interest + unhedged * 0.01, up2: svc.interest + unhedged * 0.02, up3: svc.interest + unhedged * 0.03 },
    };
  }).sort((a, b) => a.maturity.localeCompare(b.maturity));
  const total = m.sum(loans.map((l) => l.balance));
  const w = (f: (l: DebtLoanView) => number | null) => {
    const xs = loans.filter((l) => f(l) != null);
    const t = m.sum(xs.map((l) => l.balance));
    return t > 0 ? m.sum(xs.map((l) => l.balance * f(l)!)) / t : null;
  };
  const ladder = new Map<string, { year: string; scheduled: number; final: number }>();
  for (const l of loansIn(ds, ids)) {
    for (const s of l.schedule) {
      if (s.date <= ds.asOf) continue;
      const year = s.date.slice(0, 4);
      const row = ladder.get(year) ?? { year, scheduled: 0, final: 0 };
      if (monthKey(s.date) === monthKey(l.maturity)) row.final += s.principal + s.balance;
      else row.scheduled += s.principal;
      ladder.set(year, row);
    }
  }
  const tightest = loans.flatMap((l) => l.tests.map((t) => ({ loan: l.name, loanId: l.id, ...t }))).filter((t) => t.headroom != null).sort((a, b) => a.headroom! - b.headroom!)[0] ?? null;
  return {
    loans, total,
    averageRate: w((l) => l.rate),
    averageYears: w((l) => l.yearsLeft),
    fixedShare: total > 0 ? m.sum(loans.filter((l) => l.rateType !== "floating").map((l) => l.balance)) / total : null,
    hedgedShare: total > 0 ? m.sum(loans.map((l) => (l.rateType === "floating" ? l.hedged : 0))) / total : null,
    floatingOpen: m.sum(loans.map((l) => l.unhedged)),
    interest: m.sum(loans.map((l) => l.interest)),
    interestUp: { up1: m.sum(loans.map((l) => l.interestUp.up1)), up2: m.sum(loans.map((l) => l.interestUp.up2)), up3: m.sum(loans.map((l) => l.interestUp.up3)) },
    ladder: [...ladder.values()].sort((a, b) => a.year.localeCompare(b.year)),
    due12: m.sum(loans.filter((l) => l.yearsLeft <= 1).map((l) => l.balance)),
    tightest,
  };
}

// ---------- portfolio optimisation ----------

export interface PropertyReview {
  id: string; name: string; type: string; city: string | null;
  value: number; noi: number; debt: number; equity: number;
  /** NOI / value. */
  yield: number | null;
  /** (NOI - expected rent loss) / value: the yield after the risks the Risks tab prices. */
  riskAdjustedYield: number | null;
  /** Cash after interest / equity. */
  cashOnEquity: number | null;
  vacancyShare: number;
  shareOfValue: number;
  verdict: "keep" | "improve" | "review";
  reasons: { en: string; ro: string }[];
}

export interface Opportunity { kind: "let_vacant" | "reversion" | "costs" | "refinance"; propertyId: string; propertyName: string; unitId: string | null; label: string; yearly: number; valueUplift: number | null }

/**
 * Explainable portfolio choices: each property's return after its risks against the cost of debt;
 * what selling one would do; how to use spare cash to repay debt; and the value each improvement
 * would add (letting empty space, rents to market, costs to the portfolio median).
 */
export function portfolioOptimization(ds: Dataset, scope?: Set<string>, settings: RiskSettings = DEFAULT_RISK_SETTINGS, opts: { repayCash?: number; saleCost?: number } = {}) {
  const ids = scopeIds(ds, scope);
  const months = trailingMonths(ds.asOf, 12);
  const base = runScenario(ds, scope, NO_SHOCK);
  const debt = debtAnalysis(ds, scope, settings);
  const costOfDebt = debt.averageRate;
  const profile = riskProfile(ds, scope, { settings });
  const lossBy = new Map<string, number>();
  for (const o of profile.income.outlooks) lossBy.set(o.propertyId, (lossBy.get(o.propertyId) ?? 0) + o.total);
  const totalValue = m.sum(base.properties.map((p) => p.base.value));
  const interestBy = new Map<string, number>();
  for (const l of loansIn(ds, ids)) {
    const svc = debtService(l, addMonths(ds.asOf, -12), ds.asOf);
    const vals = l.propertyIds.map((id) => ds.properties.find((p) => p.id === id)?.value ?? 0);
    const t = m.sum(vals);
    l.propertyIds.forEach((id, i) => interestBy.set(id, (interestBy.get(id) ?? 0) + svc.interest * (t > 0 ? vals[i]! / t : 1 / vals.length)));
  }
  const units = ds.units.filter((u) => ids.has(u.propertyId) && u.lettable);
  const letIds = new Set(ds.leases.map((l) => l.unitId));
  const yields = base.properties.map((p) => m.ratio(p.base.noi, p.base.value)).filter((x): x is number => x != null).sort((a, b) => a - b);
  const median = yields.length ? yields[Math.floor(yields.length / 2)]! : null;
  const reviews: PropertyReview[] = base.properties.filter((p) => p.base.value > 0 && operating(ds.properties.find((x) => x.id === p.id)!)).map((p) => {
    const loss = lossBy.get(p.id) ?? 0;
    const y = m.ratio(p.base.noi, p.base.value);
    const ray = p.base.value > 0 ? (p.base.noi - loss) / p.base.value : null;
    const equity = p.base.value - p.base.debt;
    const coe = equity > 0 ? (p.base.noi - (interestBy.get(p.id) ?? 0)) / equity : null;
    const pu = units.filter((u) => u.propertyId === p.id);
    const gla = m.sum(pu.map((u) => u.gla));
    const vac = gla > 0 ? m.sum(pu.filter((u) => !letIds.has(u.id)).map((u) => u.gla)) / gla : 0;
    const reasons: PropertyReview["reasons"] = [];
    let verdict: PropertyReview["verdict"] = "keep";
    if (ray != null && costOfDebt != null && ray < costOfDebt && p.base.debt > 0) {
      verdict = "review";
      reasons.push({ en: `After expected losses it yields ${(ray * 100).toFixed(1)}%, below the ${(costOfDebt * 100).toFixed(1)}% the debt costs: borrowing against it lowers the return.`, ro: `După pierderile așteptate are randament de ${(ray * 100).toFixed(1)}%, sub costul datoriei de ${(costOfDebt * 100).toFixed(1)}%: creditul pe ea scade randamentul.` });
    }
    if (ray != null && median != null && ray < median - 0.015) {
      if (verdict === "keep") verdict = "improve";
      reasons.push({ en: `Yields ${((median - ray) * 100).toFixed(1)} points below the portfolio median after risks.`, ro: `Randament cu ${((median - ray) * 100).toFixed(1)} puncte sub mediana portofoliului, după riscuri.` });
    }
    if (vac > 0.15) {
      if (verdict === "keep") verdict = "improve";
      reasons.push({ en: `${Math.round(vac * 100)}% of the space is empty.`, ro: `${Math.round(vac * 100)}% din spațiu este liber.` });
    }
    if (totalValue > 0 && p.base.value / totalValue > 0.35) reasons.push({ en: `Holds ${Math.round((p.base.value / totalValue) * 100)}% of the portfolio's value.`, ro: `Reprezintă ${Math.round((p.base.value / totalValue) * 100)}% din valoarea portofoliului.` });
    if (p.base.ltv != null && p.base.ltv > (thresholdOf(riskIndicator("ltv"), settings).bad ?? 0.7)) {
      verdict = "review";
      reasons.push({ en: `Debt is ${Math.round(p.base.ltv * 100)}% of its value.`, ro: `Datoria este ${Math.round(p.base.ltv * 100)}% din valoarea ei.` });
    }
    if (!reasons.length) reasons.push({ en: "Return after risks is in line with the portfolio.", ro: "Randamentul după riscuri este în linie cu portofoliul." });
    return { id: p.id, name: p.name, type: p.type, city: p.city, value: p.base.value, noi: p.base.noi, debt: p.base.debt, equity, yield: y, riskAdjustedYield: ray, cashOnEquity: coe, vacancyShare: vac, shareOfValue: totalValue > 0 ? p.base.value / totalValue : 0, verdict, reasons };
  }).sort((a, b) => (a.riskAdjustedYield ?? 1) - (b.riskAdjustedYield ?? 1));

  // Selling one property: proceeds after sale costs repay its share of debt.
  const saleCost = opts.saleCost ?? 0.02;
  const leases = ds.leases.filter((l) => ids.has(l.propertyId));
  const top = (ls: LeaseRow[]) => {
    const g = new Map<string, number>();
    for (const l of ls) g.set(l.tenantGroupId, (g.get(l.tenantGroupId) ?? 0) + l.contractedRent);
    const t = m.sum([...g.values()]);
    return t > 0 ? Math.max(...g.values()) / t : null;
  };
  // LTV and interest cover are measured on the buildings that secure loans, here as everywhere else.
  const securedIds = new Set(loansIn(ds, ids).flatMap((l) => l.propertyIds));
  const secured = base.properties.filter((p) => securedIds.has(p.id));
  const sales = reviews.map((r) => {
    const rest = base.properties.filter((p) => p.id !== r.id);
    const value = m.sum(rest.map((p) => p.base.value));
    const noi = m.sum(rest.map((p) => p.base.noi));
    const repaid = Math.min(r.debt, r.value * (1 - saleCost));
    const debtAfter = base.base.debt - repaid;
    const interestAfter = base.base.interest - (interestBy.get(r.id) ?? 0);
    return {
      id: r.id, name: r.name, proceeds: r.value * (1 - saleCost), debtRepaid: repaid, cashFree: r.value * (1 - saleCost) - repaid,
      after: { value, noi, debt: debtAfter, ltv: debtAfter > 0 ? m.ltv(debtAfter, m.sum(secured.filter((p) => p.id !== r.id).map((p) => p.base.value))) : null, icr: debtAfter > 0 ? m.icr(m.sum(secured.filter((p) => p.id !== r.id).map((p) => p.base.noi)), Math.max(0, interestAfter)) : null, topTenant: top(leases.filter((l) => l.propertyId !== r.id)) },
    };
  });

  // Repaying debt with spare cash: first what cures a breached test, then the dearest debt.
  let cash = Math.max(0, opts.repayCash ?? 0);
  const repay: { loanId: string; name: string; amount: number; why: "cure" | "rate"; interestSaved: number }[] = [];
  const left = new Map(debt.loans.map((l) => [l.id, l.balance]));
  for (const l of debt.loans) {
    if (cash <= 0) break;
    const ltvTest = l.tests.find((t) => t.kind === "ltv" && t.headroom != null && t.headroom < 0);
    if (!ltvTest) continue;
    const need = Math.min(cash, l.balance - ltvTest.threshold * l.value);
    if (need <= 0) continue;
    repay.push({ loanId: l.id, name: l.name, amount: need, why: "cure", interestSaved: need * (l.rate ?? 0) });
    left.set(l.id, l.balance - need);
    cash -= need;
  }
  for (const l of [...debt.loans].sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))) {
    if (cash <= 0) break;
    const bal = left.get(l.id) ?? 0;
    if (bal <= 0) continue;
    const amount = Math.min(cash, bal);
    const prev = repay.find((r) => r.loanId === l.id);
    if (prev) { prev.amount += amount; prev.interestSaved += amount * (l.rate ?? 0); } else repay.push({ loanId: l.id, name: l.name, amount, why: "rate", interestSaved: amount * (l.rate ?? 0) });
    left.set(l.id, bal - amount);
    cash -= amount;
  }
  const paid = m.sum(repay.map((r) => r.amount));
  const saved = m.sum(repay.map((r) => r.interestSaved));
  const debtAfter = base.base.debt - paid;
  const repayment = {
    cash: opts.repayCash ?? 0, steps: repay, unused: cash, interestSaved: saved,
    after: { debt: debtAfter, ltv: debtAfter > 0 ? m.ltv(debtAfter, m.sum(secured.map((p) => p.base.value))) : null, icr: debtAfter > 0 ? m.icr(m.sum(secured.map((p) => p.base.noi)), Math.max(0, base.base.interest - saved)) : null },
  };

  // Value each improvement adds, capitalised at the property's yield.
  const yieldOf = new Map(base.properties.map((p) => [p.id, p.yield]));
  const nameOf = new Map(ds.properties.map((p) => [p.id, p.name]));
  const opportunities: Opportunity[] = [];
  for (const u of units) {
    if (letIds.has(u.id) || !u.ervPerSqm) continue;
    const yearly = u.ervPerSqm * u.gla * 12;
    const y = yieldOf.get(u.propertyId);
    opportunities.push({ kind: "let_vacant", propertyId: u.propertyId, propertyName: nameOf.get(u.propertyId) ?? "", unitId: u.id, label: u.code, yearly, valueUplift: y ? yearly / y : null });
  }
  for (const l of leases) {
    const u = ds.units.find((x) => x.id === l.unitId);
    if (!u?.ervPerSqm || l.area <= 0) continue;
    const gap = u.ervPerSqm * l.area - l.contractedRent;
    const months = daysBetween(ds.asOf, l.end) / 30.4375;
    if (gap <= l.contractedRent * 0.05 || months > 24) continue;
    const y = yieldOf.get(l.propertyId);
    opportunities.push({ kind: "reversion", propertyId: l.propertyId, propertyName: nameOf.get(l.propertyId) ?? "", unitId: l.unitId, label: `${u.code}, ${l.tenantName}`, yearly: gap * 12, valueUplift: y ? (gap * 12) / y : null });
  }
  const ratios = base.properties.map((p) => {
    const x = pnl(ds, [p.id], months);
    return { id: p.id, ratio: m.opexRatio(x), opex: x.opex, rent: x.rent };
  }).filter((r) => r.ratio != null && r.rent > 0);
  const sorted = [...ratios].sort((a, b) => a.ratio! - b.ratio!);
  const medianRatio = sorted.length ? sorted[Math.floor(sorted.length / 2)]!.ratio! : null;
  if (medianRatio != null) {
    for (const r of ratios) {
      const saving = r.opex - medianRatio * r.rent;
      if (saving <= r.opex * 0.1) continue;
      const y = yieldOf.get(r.id);
      opportunities.push({ kind: "costs", propertyId: r.id, propertyName: nameOf.get(r.id) ?? "", unitId: null, label: "", yearly: saving, valueUplift: y ? saving / y : null });
    }
  }
  opportunities.sort((a, b) => (b.valueUplift ?? b.yearly) - (a.valueUplift ?? a.yearly));
  const today = { value: base.base.value, debt: base.base.debt, ltv: base.base.ltv, icr: base.base.icr, topTenant: top(leases) };
  return { today, costOfDebt, medianYield: median, reviews, sales, repayment, opportunities, medianCostRatio: medianRatio };
}

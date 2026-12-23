/** Turns a Dataset into the numbers the dashboard shows. Pure: no database, no clock. */
import { addMonths, daysBetween, forwardMonths, monthEnd, monthKey, monthStart, trailingMonths } from "./dates";
import * as m from "./metrics";
import { type Dataset, INCOME_LINES, type LeaseRow, type LoanRow, type PnlLine, type UnitRow } from "./types";

export interface Kpis {
  propertyCount: number;
  units: number;
  vacantUnits: number;
  lettableGla: number;
  letGla: number;
  gav: number | null;
  gavHasFallback: boolean;
  passingRent: number;
  contractedRent: number;
  erv: number;
  noiTtm: number;
  noiPriorTtm: number;
  noiBudgetTtm: number | null;
  rentTtm: number;
  opexTtm: number;
  grossYield: number | null;
  netYield: number | null;
  yieldOnCost: number | null;
  occPhysical: number | null;
  occEconomic: number | null;
  /** Empty units left out of economic occupancy because they have no market rent. */
  emptyWithoutErv: number;
  vacancyCostMonth: number;
  underRented: number;
  overRented: number;
  reversionPct: number | null;
  waultExpiry: number | null;
  waultBreak: number | null;
  collectionRate: number | null;
  arrears: m.ArrearsBuckets;
  dso: number | null;
  top10Concentration: number | null;
  opexPerSqm: number | null;
  opexRatio: number | null;
  scRecovery: number | null;
  debt: number;
  ltv: number | null;
  dscr: number | null;
  icr: number | null;
}

export interface UnitView extends UnitRow {
  lease: LeaseRow | null;
  status: "let" | "vacant" | "expiring" | "under_rented" | "arrears" | "not_lettable";
  rentPerSqm: number | null;
  ervGapPct: number | null;
  arrears: number;
  monthsToExpiry: number | null;
  vacantDays: number | null;
}

export interface CovenantView {
  loanId: string;
  loanName: string;
  covenantId: string;
  kind: string;
  operator: "max" | "min";
  threshold: number;
  actual: number | null;
  headroom: number | null;
  /** The fall in value (LTV) or in NOI (DSCR, ICR) that would breach the covenant. */
  cushion: number | null;
}

export interface PnlMonth {
  month: string;
  rent: number;
  serviceCharge: number;
  otherIncome: number;
  opex: number;
  noi: number;
  budgetNoi: number | null;
}

const isIncome = (l: PnlLine) => INCOME_LINES.includes(l);

/** Everything about one property, grouped once so no metric has to scan the whole dataset. */
interface Slice {
  units: UnitRow[];
  leases: LeaseRow[];
  openCharges: Dataset["openCharges"];
  billing: Map<string, { billed: number; collected: number }>;
  pnl: Map<string, m.PnlInput>;
  budget: Map<string, { noi: number; opex: number }>;
  capex: Map<string, number>;
}

const sliceCache = new WeakMap<Dataset, Map<string, Slice>>();

function slices(ds: Dataset): Map<string, Slice> {
  const hit = sliceCache.get(ds);
  if (hit) return hit;
  const map = new Map<string, Slice>();
  const get = (id: string) => {
    let s = map.get(id);
    if (!s) {
      s = { units: [], leases: [], openCharges: [], billing: new Map(), pnl: new Map(), budget: new Map(), capex: new Map() };
      map.set(id, s);
    }
    return s;
  };
  const month = (s: Slice, k: string) => {
    let p = s.pnl.get(k);
    if (!p) {
      p = { rent: 0, serviceChargeIncome: 0, otherIncome: 0, opex: 0, recoverableOpex: 0 };
      s.pnl.set(k, p);
    }
    return p;
  };
  for (const p of ds.properties) get(p.id);
  for (const u of ds.units) get(u.propertyId).units.push(u);
  for (const l of ds.leases) get(l.propertyId).leases.push(l);
  for (const c of ds.openCharges) get(c.propertyId).openCharges.push(c);
  for (const b of ds.billing) {
    const s = get(b.propertyId);
    const e = s.billing.get(b.month) ?? { billed: 0, collected: 0 };
    e.billed += b.billed;
    e.collected += b.collected;
    s.billing.set(b.month, e);
  }
  for (const i of ds.income) {
    const e = month(get(i.propertyId), i.month);
    if (i.line === "rental_income") e.rent += i.amount;
    else if (i.line === "service_charge_income") e.serviceChargeIncome += i.amount;
    else e.otherIncome += i.amount;
  }
  for (const x of ds.expenses) {
    const e = month(get(x.propertyId), x.month);
    e.opex += x.amount;
    if (x.recoverable) e.recoverableOpex += x.amount;
  }
  for (const b of ds.budgets) {
    const s = get(b.propertyId);
    const e = s.budget.get(b.month) ?? { noi: 0, opex: 0 };
    if (isIncome(b.line)) e.noi += b.amount;
    else {
      e.noi -= b.amount;
      e.opex += b.amount;
    }
    s.budget.set(b.month, e);
  }
  for (const c of ds.capex) {
    const s = get(c.propertyId);
    s.capex.set(c.month, (s.capex.get(c.month) ?? 0) + c.amount);
  }
  sliceCache.set(ds, map);
  return map;
}

const pick = <T,>(ds: Dataset, ids: Iterable<string>, f: (s: Slice) => T[]): T[] => {
  const all = slices(ds);
  const out: T[] = [];
  for (const id of ids) {
    const s = all.get(id);
    if (s) out.push(...f(s));
  }
  return out;
};

export function loanBalance(loan: LoanRow, asOf: string) {
  const past = loan.schedule.filter((s) => s.date <= asOf);
  return past.length ? past[past.length - 1]!.balance : loan.facility;
}

export function debtService(loan: LoanRow, from: string, to: string) {
  const lines = loan.schedule.filter((s) => s.date > from && s.date <= to);
  return { principal: m.sum(lines.map((l) => l.principal)), interest: m.sum(lines.map((l) => l.interest)) };
}

/** Income, costs and NOI for a set of properties over a set of months. */
export function pnl(ds: Dataset, propertyIds: Iterable<string>, months: string[]): m.PnlInput {
  const all = slices(ds);
  const out: m.PnlInput = { rent: 0, serviceChargeIncome: 0, otherIncome: 0, opex: 0, recoverableOpex: 0 };
  for (const id of propertyIds) {
    const s = all.get(id);
    if (!s) continue;
    for (const month of months) {
      const p = s.pnl.get(month);
      if (!p) continue;
      out.rent += p.rent;
      out.serviceChargeIncome += p.serviceChargeIncome;
      out.otherIncome += p.otherIncome;
      out.opex += p.opex;
      out.recoverableOpex += p.recoverableOpex;
    }
  }
  return out;
}

/** Budgeted NOI: budgeted income lines minus budgeted cost lines. Null when no budget exists. */
export function budgetNoi(ds: Dataset, propertyIds: Iterable<string>, months: string[]): number | null {
  const all = slices(ds);
  let found = false;
  let total = 0;
  for (const id of propertyIds) {
    const s = all.get(id);
    if (!s) continue;
    for (const month of months) {
      const b = s.budget.get(month);
      if (!b) continue;
      found = true;
      total += b.noi;
    }
  }
  return found ? total : null;
}

export function unitViews(ds: Dataset, propertyIds?: Set<string>): UnitView[] {
  const leaseByUnit = new Map(ds.leases.map((l) => [l.unitId, l]));
  const arrearsByLease = new Map<string, number>();
  for (const c of ds.openCharges) arrearsByLease.set(c.leaseId, (arrearsByLease.get(c.leaseId) ?? 0) + c.gross - c.paid);
  return ds.units
    .filter((u) => !propertyIds || propertyIds.has(u.propertyId))
    .map((u) => {
      const lease = leaseByUnit.get(u.id) ?? null;
      // The agreed rent: a tenant in its rent-free months is not under-rented.
      const rentPerSqm = lease && u.gla > 0 ? lease.contractedRent / u.gla : null;
      const ervGapPct = rentPerSqm != null && u.ervPerSqm ? (rentPerSqm - u.ervPerSqm) / u.ervPerSqm : null;
      const arrears = lease ? (arrearsByLease.get(lease.leaseId) ?? 0) : 0;
      const monthsToExpiry = lease ? daysBetween(ds.asOf, lease.end) / 30.4375 : null;
      let status: UnitView["status"] = "let";
      if (!u.lettable) status = "not_lettable";
      else if (!lease) status = "vacant";
      else if (arrears > Math.max(50, lease.passingRent * 0.5)) status = "arrears";
      else if (monthsToExpiry != null && monthsToExpiry < 12) status = "expiring";
      else if (ervGapPct != null && ervGapPct < -0.15) status = "under_rented";
      return {
        ...u, lease, status, rentPerSqm, ervGapPct, arrears, monthsToExpiry,
        vacantDays: !lease && u.vacantSince ? daysBetween(u.vacantSince, ds.asOf) : null,
      };
    });
}

export function computeKpis(ds: Dataset, propertyIds: Set<string>): Kpis {
  // biome-ignore format: kept compact
  const props = ds.properties.filter((p) => propertyIds.has(p.id));
  // Land and development count in value and debt only.
  const operating = new Set(props.filter((p) => p.type !== "land" && p.type !== "development").map((p) => p.id));
  const units = pick(ds, operating, (s) => s.units);
  const leases = pick(ds, operating, (s) => s.leases);
  const leaseByUnit = new Map(leases.map((l) => [l.unitId, l]));

  const occ = units.map<m.OccUnit>((u) => {
    const l = leaseByUnit.get(u.id);
    return { gla: u.gla, lettable: u.lettable, let: !!l, passingRentMonth: l?.passingRent ?? 0, ervMonth: u.ervPerSqm == null ? null : u.ervPerSqm * u.gla };
  });
  const lettable = occ.filter((u) => u.lettable);
  const lettableGla = m.sum(lettable.map((u) => u.gla));

  const valued = props.filter((p) => p.value != null);
  const gav = valued.length ? m.sum(valued.map((p) => p.value!)) : null;
  const operatingGav = m.sum(props.filter((p) => operating.has(p.id) && p.value != null).map((p) => p.value!));
  const totalCost = m.sum(props.filter((p) => operating.has(p.id) && p.totalCost != null).map((p) => p.totalCost!));

  const passingRent = m.sum(leases.map((l) => l.passingRent)) * 12;
  // A building without a value stays out of the yields: its rent would count against no value.
  const valuedIds = new Set(props.filter((x) => operating.has(x.id) && x.value != null).map((x) => x.id));
  const valuedRent = m.sum(leases.filter((l) => valuedIds.has(l.propertyId)).map((l) => l.passingRent)) * 12;
  const contractedRent = m.sum(leases.map((l) => l.contractedRent)) * 12;
  const erv = m.sum(lettable.map((u) => (u.ervMonth ?? 0) * 12));

  const ttm = trailingMonths(ds.asOf, 12);
  const p = pnl(ds, operating, ttm);
  const valuedPnl = valuedIds.size === operating.size ? p : pnl(ds, valuedIds, ttm);
  const prior = pnl(ds, operating, trailingMonths(ds.asOf, 12, 12));
  const noiTtm = m.noi(p);

  const unitById = new Map(units.map((u) => [u.id, u]));
  const rev = m.reversion(
    leases.map((l) => {
      const u = unitById.get(l.unitId);
      return { passingRentMonth: l.contractedRent, ervMonth: u?.ervPerSqm == null ? null : u.ervPerSqm * u.gla };
    }),
  );
  const term = leases.map((l) => ({ rentMonth: l.contractedRent, end: l.end, breakDate: l.breakDate }));

  const all = slices(ds);
  const billingFor = (months: string[]) => {
    const out: { billed: number; collected: number }[] = [];
    for (const id of propertyIds) for (const mo of months) {
      const b = all.get(id)?.billing.get(mo);
      if (b) out.push(b);
    }
    return out;
  };
  const arrears = m.arrearsAging(pick(ds, propertyIds, (s) => s.openCharges), ds.asOf);
  const billed90 = m.sum(billingFor(trailingMonths(ds.asOf, 3)).map((b) => b.billed));

  const loans = ds.loans.filter((l) => l.propertyIds.some((id) => propertyIds.has(id)));
  const debt = m.sum(loans.map((l) => loanBalance(l, ds.asOf)));
  const securedIds = new Set(loans.flatMap((l) => l.propertyIds));
  const securedGav = m.sum(ds.properties.filter((x) => securedIds.has(x.id) && x.value != null).map((x) => x.value!));
  const securedNoi = m.noi(pnl(ds, securedIds, ttm));
  const service = loans.map((l) => debtService(l, addMonths(ds.asOf, -12), ds.asOf));
  const principal = m.sum(service.map((s) => s.principal));
  const interest = m.sum(service.map((s) => s.interest));

  return {
    propertyCount: props.length,
    units: lettable.length,
    vacantUnits: lettable.filter((u) => !u.let).length,
    lettableGla,
    letGla: m.sum(lettable.filter((u) => u.let).map((u) => u.gla)),
    gav,
    gavHasFallback: props.some((x) => x.valueIsFallback),
    passingRent,
    contractedRent,
    erv,
    noiTtm,
    noiPriorTtm: m.noi(prior),
    noiBudgetTtm: budgetNoi(ds, operating, ttm),
    rentTtm: p.rent,
    opexTtm: p.opex,
    grossYield: m.grossYield(valuedRent, operatingGav),
    netYield: m.netYield(valuedRent, valuedPnl.opex - valuedPnl.recoverableOpex, operatingGav),
    yieldOnCost: m.yieldOnCost(noiTtm, totalCost),
    occPhysical: m.physicalOccupancy(occ),
    occEconomic: m.economicOccupancy(occ),
    emptyWithoutErv: lettable.filter((u) => !u.let && u.gla > 0 && u.ervMonth == null).length,
    vacancyCostMonth: m.vacancyCostPerMonth(occ),
    underRented: rev.underRented,
    overRented: rev.overRented,
    reversionPct: rev.netPct,
    waultExpiry: m.wault(term, ds.asOf, "expiry"),
    waultBreak: m.wault(term, ds.asOf, "break"),
    collectionRate: ds.tracksPayments ? m.collectionRate(billingFor(ttm)) : null,
    arrears,
    dso: ds.tracksPayments ? m.dso(arrears.total, billed90) : null,
    top10Concentration: m.topNConcentration(leases.map((l) => ({ key: l.tenantGroupId, label: l.tenantName, rentMonth: l.contractedRent }))),
    opexPerSqm: m.opexPerSqm(p.opex, lettableGla),
    opexRatio: m.opexRatio(p),
    scRecovery: m.serviceChargeRecovery(p),
    debt,
    ltv: loans.length ? m.ltv(debt, securedGav) : null,
    dscr: loans.length ? m.dscr(securedNoi, principal, interest) : null,
    icr: loans.length ? m.icr(securedNoi, interest) : null,
  };
}

export function covenantViews(ds: Dataset, propertyIds?: Set<string>): CovenantView[] {
  const ttm = trailingMonths(ds.asOf, 12);
  const out: CovenantView[] = [];
  for (const loan of ds.loans) {
    if (propertyIds && !loan.propertyIds.some((id) => propertyIds.has(id))) continue;
    const ids = new Set(loan.propertyIds);
    const value = m.sum(ds.properties.filter((p) => ids.has(p.id) && p.value != null).map((p) => p.value!));
    const noi = m.noi(pnl(ds, ids, ttm));
    const balance = loanBalance(loan, ds.asOf);
    const svc = debtService(loan, addMonths(ds.asOf, -12), ds.asOf);
    for (const c of loan.covenants) {
      let actual: number | null = null;
      let cushion: number | null = null;
      if (c.kind === "ltv") {
        actual = m.ltv(balance, value);
        cushion = c.threshold > 0 ? value - balance / c.threshold : null;
      } else if (c.kind === "dscr") {
        actual = m.dscr(noi, svc.principal, svc.interest);
        cushion = noi - c.threshold * (svc.principal + svc.interest);
      } else if (c.kind === "icr") {
        actual = m.icr(noi, svc.interest);
        cushion = noi - c.threshold * svc.interest;
      }
      out.push({
        loanId: loan.id, loanName: loan.name, covenantId: c.id, kind: c.kind, operator: c.operator, threshold: c.threshold,
        actual, headroom: m.covenantHeadroom(actual, c.threshold, c.operator), cushion,
      });
    }
  }
  return out;
}

export function pnlSeries(ds: Dataset, propertyIds: Set<string>, months = 36): PnlMonth[] {
  const operating = new Set(ds.properties.filter((p) => propertyIds.has(p.id) && p.type !== "land" && p.type !== "development").map((p) => p.id));
  return trailingMonths(ds.asOf, months).map((month) => {
    const p = pnl(ds, operating, [month]);
    return { month, rent: p.rent, serviceCharge: p.serviceChargeIncome, otherIncome: p.otherIncome, opex: p.opex, noi: m.noi(p), budgetNoi: budgetNoi(ds, operating, [month]) };
  });
}

export interface CashFlowMonth { month: string; rent: number; serviceCharge: number; opex: number; debtService: number; capex: number; net: number }

/**
 * 12-month forward cash flow from contracted income only: a lease stops at its end
 * date, no renewal is assumed. Costs come from the approved budget, or from the
 * trailing-12-month average when a month has no budget.
 */
export function forwardCashFlow(ds: Dataset, propertyIds: Set<string>): CashFlowMonth[] {
  const leases = pick(ds, propertyIds, (s) => s.leases);
  const all = slices(ds);
  const ttmOpex = pnl(ds, propertyIds, trailingMonths(ds.asOf, 12)).opex / 12;
  const loans = ds.loans.filter((l) => l.propertyIds.some((id) => propertyIds.has(id)));
  return forwardMonths(ds.asOf, 12).map((month) => {
    const first = `${month}-01`;
    const last = monthEnd(first);
    const active = leases.filter((l) => l.end >= first && (l.start == null || l.start <= last));
    const share = (l: LeaseRow) => (l.end >= last ? 1 : (daysBetween(first, l.end) + 1) / (daysBetween(first, last) + 1));
    const rent = m.sum(active.map((l) => l.contractedRent * share(l)));
    const serviceCharge = m.sum(active.map((l) => l.serviceCharge * share(l)));
    let budgeted: number | null = null;
    let capex = 0;
    for (const id of propertyIds) {
      const s = all.get(id);
      const b = s?.budget.get(month);
      if (b) budgeted = (budgeted ?? 0) + b.opex;
      capex += s?.capex.get(month) ?? 0;
    }
    const opex = budgeted ?? ttmOpex;
    const debt = m.sum(loans.flatMap((l) => l.schedule.filter((s) => monthKey(s.date) === month).map((s) => s.principal + s.interest)));
    return { month, rent, serviceCharge, opex, debtService: debt, capex, net: rent + serviceCharge - opex - debt - capex };
  });
}

export interface Dashboard {
  asOf: string;
  currency: string;
  portfolio: Kpis;
  properties: { id: string; name: string; type: string; status: string; kpis: Kpis }[];
  expiryProfile: { label: string; expiryPct: number; breakPct: number; expiryRent: number }[];
  topTenants: { key: string; label: string; rentAnnual: number; pct: number }[];
  sectors: { key: string; label: string; rentAnnual: number; pct: number }[];
  maturityLadder: { year: string; principal: number }[];
  covenants: CovenantView[];
  pnl: PnlMonth[];
  cashFlow: CashFlowMonth[];
  /** Year-to-date NOI against budget, for the budget-versus-actual tile. */
  ytd: { noi: number; budget: number | null };
}

export function computeDashboard(ds: Dataset, scope?: Set<string>): Dashboard {
  const ids = scope ?? new Set(ds.properties.map((p) => p.id));
  const operating = new Set(ds.properties.filter((p) => ids.has(p.id) && p.type !== "land" && p.type !== "development").map((p) => p.id));
  const leases = pick(ds, operating, (s) => s.leases);
  const term = leases.map((l) => ({ rentMonth: l.contractedRent, end: l.end, breakDate: l.breakDate }));
  const exp = m.expiryProfile(term, ds.asOf, "expiry");
  const brk = m.expiryProfile(term, ds.asOf, "break");
  const loans = ds.loans.filter((l) => l.propertyIds.some((id) => ids.has(id)));
  const ytdMonths = trailingMonths(ds.asOf, 12).filter((x) => x.slice(0, 4) === ds.asOf.slice(0, 4));

  return {
    asOf: ds.asOf,
    currency: ds.currency,
    portfolio: computeKpis(ds, ids),
    properties: ds.properties.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, name: p.name, type: p.type, status: p.status, kpis: computeKpis(ds, new Set([p.id])) })),
    expiryProfile: exp.map((b, i) => ({ label: b.label, expiryPct: b.pct, breakPct: brk[i]!.pct, expiryRent: b.rentAnnual })),
    topTenants: m.shares(leases.map((l) => ({ key: l.tenantGroupId, label: l.tenantName, rentMonth: l.contractedRent }))).slice(0, 10),
    sectors: m.shares(leases.map((l) => ({ key: l.sector ?? "n/a", label: l.sector ?? "n/a", rentMonth: l.contractedRent }))),
    maturityLadder: m.maturityLadder(loans.map((l) => l.schedule), ds.asOf),
    covenants: covenantViews(ds, ids),
    pnl: pnlSeries(ds, ids),
    cashFlow: forwardCashFlow(ds, ids),
    ytd: { noi: m.noi(pnl(ds, operating, ytdMonths)), budget: budgetNoi(ds, operating, ytdMonths) },
  };
}

export { monthStart };

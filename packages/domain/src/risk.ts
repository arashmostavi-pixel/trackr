/**
 * The two heatmaps. Both are plain rules over figures the dashboard already shows:
 * every cell carries its number, and every colour comes from a fixed, published threshold.
 */
import { type Dashboard, type Kpis } from "./compute";
import * as m from "./metrics";
import type { Dataset } from "./types";

export type RiskLevel = "good" | "warn" | "bad" | "na";

export interface RiskIndicator {
  key: "vacancy" | "arrears" | "walt" | "expiring" | "topTenant" | "ltv" | "dscr";
  format: "pct" | "years" | "ratio";
  /** "above": a higher value is worse. "below": a lower value is worse. */
  worse: "above" | "below";
  /** "limit": a lender's line, can be red. "target": the owner's comfort level, at worst ochre. */
  kind: "limit" | "target";
  /** The value from which the cell is ochre, and beyond which it is red. */
  warn: number;
  bad: number;
  name: { en: string; ro: string };
  rule: { en: string; ro: string };
}

export const RISK_INDICATORS: RiskIndicator[] = [
  { key: "vacancy", kind: "target", format: "pct", worse: "above", warn: 0.05, bad: 0.15,
    name: { en: "Empty space", ro: "Spațiu liber" },
    rule: { en: "Lettable area that is not let. Ochre from 5%; above 15% it reads high.", ro: "Suprafața închiriabilă neînchiriată. Ocru de la 5%; peste 15% apare ca ridicat." } },
  { key: "arrears", kind: "target", format: "pct", worse: "above", warn: 0.02, bad: 0.05,
    name: { en: "Late rent", ro: "Chirii întârziate" },
    rule: { en: "Unpaid amounts more than 30 days late, as a share of a year's rent. Ochre from 2%; above 5% it reads high.", ro: "Sume neplătite cu peste 30 de zile întârziere, raportate la chiria pe un an. Ocru de la 2%; peste 5% apare ca ridicat." } },
  { key: "walt", kind: "target", format: "years", worse: "below", warn: 3, bad: 1.5,
    name: { en: "Lease length left", ro: "Durată rămasă" },
    rule: { en: "Rent-weighted years until leases end (WAULT). Ochre below 3 years; below 1.5 it reads high. Not coloured for apartments.", ro: "Anii până la expirarea contractelor, ponderați cu chiria (WAULT). Ocru sub 3 ani; sub 1,5 apare ca ridicat. Nu se colorează la apartamente." } },
  { key: "expiring", kind: "target", format: "pct", worse: "above", warn: 0.1, bad: 0.25,
    name: { en: "Rent ending in 12 months", ro: "Chirie care expiră în 12 luni" },
    rule: { en: "Share of contracted rent whose lease ends within 12 months. Ochre from 10%; above 25% it reads high. Not coloured for apartments.", ro: "Ponderea chiriei contractate care expiră în 12 luni. Ocru de la 10%; peste 25% apare ca ridicat. Nu se colorează la apartamente." } },
  { key: "topTenant", kind: "target", format: "pct", worse: "above", warn: 0.2, bad: 0.4,
    name: { en: "Biggest tenant", ro: "Cel mai mare chiriaș" },
    rule: { en: "Share of the property's rent paid by its largest tenant. Ochre from 20%; above 40% it reads high.", ro: "Ponderea din chiria proprietății plătită de cel mai mare chiriaș. Ocru de la 20%; peste 40% apare ca ridicat." } },
  { key: "ltv", kind: "limit", format: "pct", worse: "above", warn: 0.6, bad: 0.75,
    name: { en: "Loan to value", ro: "Credit raportat la valoare" },
    rule: { en: "Loan balance / value of the properties securing it. A lender's line: ochre from 60%, red above 75%.", ro: "Soldul creditului / valoarea proprietăților care îl garantează. Limită a creditorului: ocru de la 60%, roșu peste 75%." } },
  { key: "dscr", kind: "limit", format: "ratio", worse: "below", warn: 1.25, bad: 1.1,
    name: { en: "Debt cover", ro: "Acoperirea datoriei" },
    rule: { en: "NOI / loan payments over 12 months (DSCR). A lender's line: ochre below 1.25x, red below 1.10x.", ro: "NOI / plățile la credit pe 12 luni (DSCR). Limită a creditorului: ocru sub 1,25x, roșu sub 1,10x." } },
];

/** Green, ochre or red for one value. A missing value is "na", never green. */
export function riskLevel(ind: Pick<RiskIndicator, "worse" | "warn" | "bad">, value: number | null): RiskLevel {
  if (value == null || !Number.isFinite(value)) return "na";
  if (ind.worse === "above") return value > ind.bad ? "bad" : value >= ind.warn ? "warn" : "good";
  return value < ind.bad ? "bad" : value < ind.warn ? "warn" : "good";
}

export interface RiskCell { key: RiskIndicator["key"]; value: number | null; level: RiskLevel | "info" }
export interface RiskRow { id: string; name: string; type: string; cells: RiskCell[]; bad: number; warn: number }

/** The values behind one property's row. Exported so the tests can check each by hand. */
export function riskValues(k: Kpis, tracksPayments: boolean, expiring: number | null, topTenant: number | null): Record<RiskIndicator["key"], number | null> {
  return {
    vacancy: k.occPhysical == null ? null : 1 - k.occPhysical,
    arrears: tracksPayments && k.passingRent > 0 ? (k.arrears.total - k.arrears.d0_30) / k.passingRent : null,
    walt: k.waultExpiry,
    expiring,
    topTenant,
    ltv: k.ltv,
    dscr: k.dscr,
  };
}

/** One row per operating property, the most worrying first. Land and developments have no rent and are left out. */
export function riskMatrix(ds: Dataset, dash: Dashboard): RiskRow[] {
  const rows: RiskRow[] = [];
  for (const p of dash.properties) {
    if (p.type === "land" || p.type === "development") continue;
    const leases = ds.leases.filter((l) => l.propertyId === p.id);
    const term = leases.map((l) => ({ rentMonth: l.contractedRent, end: l.end, breakDate: l.breakDate }));
    const hasRent = m.sum(term.map((t) => t.rentMonth)) > 0;
    const expiring = hasRent ? m.expiryProfile(term, ds.asOf, "expiry", 1)[0]!.pct : null;
    const top = hasRent ? (m.shares(leases.map((l) => ({ key: l.tenantGroupId, label: l.tenantName, rentMonth: l.contractedRent })))[0]?.pct ?? null) : null;
    const values = riskValues(p.kpis, ds.tracksPayments, expiring, top);
    // Apartments let for a year at a time: short leases are normal there, so lease length and
    // rent ending are shown but not coloured.
    const shortLeases = p.type === "residential" || (leases.length > 0 && leases.every((l) => l.leaseType === "residential"));
    const cells = RISK_INDICATORS.map<RiskCell>((ind) => ({ key: ind.key, value: values[ind.key], level: shortLeases && (ind.key === "walt" || ind.key === "expiring") ? (values[ind.key] == null ? "na" : "info") : riskLevel(ind, values[ind.key]) }));
    // Only a lender's line counts as red; a target past its level is something to review.
    const isLimit = (k: RiskCell["key"]) => RISK_INDICATORS.find((i) => i.key === k)!.kind === "limit";
    rows.push({ id: p.id, name: p.name, type: p.type, cells, bad: cells.filter((c) => c.level === "bad" && isLimit(c.key)).length, warn: cells.filter((c) => c.level === "warn" || (c.level === "bad" && !isLimit(c.key))).length });
  }
  return rows.sort((a, b) => b.bad - a.bad || b.warn - a.warn || a.name.localeCompare(b.name));
}

export interface ExpiryRow { id: string | null; name: string; rentAnnual: number; cells: { label: string; pct: number; rentAnnual: number }[] }

/**
 * Lease expiries by property and year: the share of each property's contracted rent that ends in
 * each of the next five 12-month periods, and later. The last row is the whole portfolio.
 */
export function expiryMatrix(ds: Dataset, dash: Dashboard, years = 5): ExpiryRow[] {
  const rows: ExpiryRow[] = [];
  const all: m.TermLine[] = [];
  for (const p of dash.properties) {
    if (p.type === "land" || p.type === "development") continue;
    const term = ds.leases.filter((l) => l.propertyId === p.id).map((l) => ({ rentMonth: l.contractedRent, end: l.end, breakDate: l.breakDate }));
    const rent = m.sum(term.map((t) => t.rentMonth)) * 12;
    if (rent <= 0) continue;
    all.push(...term);
    rows.push({ id: p.id, name: p.name, rentAnnual: rent, cells: m.expiryProfile(term, ds.asOf, "expiry", years).map((b) => ({ label: b.label, pct: b.pct, rentAnnual: b.rentAnnual })) });
  }
  rows.sort((a, b) => b.cells[0]!.pct - a.cells[0]!.pct || b.rentAnnual - a.rentAnnual);
  if (rows.length > 1) rows.push({ id: null, name: "", rentAnnual: m.sum(all.map((t) => t.rentMonth)) * 12, cells: m.expiryProfile(all, ds.asOf, "expiry", years).map((b) => ({ label: b.label, pct: b.pct, rentAnnual: b.rentAnnual })) });
  return rows;
}

/** Five steps of ink for a share of rent: 0, under 10%, under 25%, under 50%, 50% and more. */
export const expiryStep = (pct: number): 0 | 1 | 2 | 3 | 4 => (pct <= 0 ? 0 : pct < 0.1 ? 1 : pct < 0.25 ? 2 : pct < 0.5 ? 3 : 4);

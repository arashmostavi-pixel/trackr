/**
 * Units built to sell: where the stock stands, how fast it sells and what is still to collect.
 * Prices exclude VAT. Every figure is in the project's currency.
 */
import { addDays, addMonths } from "./dates";

import { RESERVATION_DAYS, type SaleStage } from "@trackr/importer";

export { RESERVATION_DAYS, type SaleStage, stageDates } from "@trackr/importer";

export interface SaleRow {
  id: string;
  unitLabel: string;
  unitType: string;
  stage: SaleStage;
  areaSqm: number | null;
  listPrice: number;
  agreedPrice: number | null;
  reservedOn: string | null;
  reservedUntil: string | null;
  preContractOn: string | null;
  signedOn: string | null;
  depositAmount: number | null;
  collected: number;
}

export interface SalesSummary {
  units: number;
  byStage: Record<SaleStage, number>;
  /** Units still to sell (available + reserved). */
  stockUnits: number;
  stockSqm: number;
  /** List price of available and reserved units. */
  stockValue: number;
  /** Agreed (or list) price of units under pre-contract or sold. */
  soldValue: number;
  soldSqm: number;
  /** Sold or under pre-contract, as a share of units for sale (withdrawn excluded). */
  soldShare: number | null;
  avgListPerSqm: number | null;
  avgSoldPerSqm: number | null;
  /** Agreed prices against list prices of the same units: -0.03 = 3% below list. */
  discount: number | null;
  collected: number;
  toCollect: number;
  /** Units committed (pre-contract or sale) per month over the last 6 months. */
  pacePerMonth: number;
  /** Months to sell what is left at that pace; null when nothing sold recently. */
  monthsOfStock: number | null;
  /** Total value if every unit sells: sold value + stock at list. */
  grossDevelopmentValue: number;
  reservationsExpiring: SaleRow[];
  reservationsLapsed: SaleRow[];
  /** Reservations with a deposit above 5% of the price (Law 2025 on reservations caps it at 5%). */
  depositAboveCap: SaleRow[];
}

const COMMITTED: SaleStage[] = ["pre_contract", "sold"];
export const RESERVATION_DEPOSIT_CAP = 0.05;

/** The date a unit was committed: final contract, else pre-contract. */
export const committedOn = (s: SaleRow) => s.signedOn ?? s.preContractOn;

export function salesSummary(rows: SaleRow[], asOf: string): SalesSummary {
  const byStage: Record<SaleStage, number> = { available: 0, reserved: 0, pre_contract: 0, sold: 0, withdrawn: 0 };
  for (const r of rows) byStage[r.stage] += 1;
  const stock = rows.filter((r) => r.stage === "available" || r.stage === "reserved");
  const done = rows.filter((r) => COMMITTED.includes(r.stage));
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const price = (r: SaleRow) => r.agreedPrice ?? r.listPrice;
  const withArea = (xs: SaleRow[]) => xs.filter((r) => r.areaSqm != null && r.areaSqm > 0);
  const perSqm = (xs: SaleRow[], f: (r: SaleRow) => number) => {
    const a = withArea(xs);
    const area = sum(a.map((r) => r.areaSqm!));
    return area > 0 ? sum(a.map(f)) / area : null;
  };
  const priced = done.filter((r) => r.agreedPrice != null && r.listPrice > 0);
  const listOfPriced = sum(priced.map((r) => r.listPrice));
  const from = addMonths(asOf, -6);
  const recent = done.filter((r) => { const d = committedOn(r); return d != null && d > from && d <= asOf; }).length;
  const pace = recent / 6;
  const forSale = rows.length - byStage.withdrawn;
  const soldValue = sum(done.map(price));
  const stockValue = sum(stock.map((r) => r.listPrice));
  const collected = sum(done.map((r) => r.collected)) + sum(stock.map((r) => r.collected));
  const reserved = rows.filter((r) => r.stage === "reserved");
  const soon = addDays(asOf, 7);
  return {
    units: rows.length,
    byStage,
    stockUnits: stock.length,
    stockSqm: sum(withArea(stock).map((r) => r.areaSqm!)),
    stockValue,
    soldValue,
    soldSqm: sum(withArea(done).map((r) => r.areaSqm!)),
    soldShare: forSale > 0 ? done.length / forSale : null,
    avgListPerSqm: perSqm(stock, (r) => r.listPrice),
    avgSoldPerSqm: perSqm(done, price),
    discount: listOfPriced > 0 ? sum(priced.map((r) => r.agreedPrice!)) / listOfPriced - 1 : null,
    collected,
    toCollect: Math.max(0, soldValue - sum(done.map((r) => r.collected))),
    pacePerMonth: pace,
    monthsOfStock: pace > 0 ? stock.length / pace : null,
    grossDevelopmentValue: soldValue + stockValue,
    reservationsExpiring: reserved.filter((r) => r.reservedUntil != null && r.reservedUntil >= asOf && r.reservedUntil <= soon),
    reservationsLapsed: reserved.filter((r) => r.reservedUntil != null && r.reservedUntil < asOf),
    depositAboveCap: reserved.filter((r) => r.depositAmount != null && r.depositAmount > price(r) * RESERVATION_DEPOSIT_CAP + 0.005),
  };
}

/** New list price after a % change, rounded to whole units of currency. */
export const repriced = (price: number, pct: number) => Math.round(price * (1 + pct / 100));

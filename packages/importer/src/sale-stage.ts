/** Sale stages of units built to sell, and the dates each stage carries. Pure. */
export type SaleStage = "available" | "reserved" | "pre_contract" | "sold" | "withdrawn";
export type SaleUnitType = "apartment" | "house" | "commercial" | "parking" | "storage" | "land_plot" | "other";

/** Reservations last at most 60 days under the 2025 law on sales of homes off-plan. */
export const RESERVATION_DAYS = 60;

const addDays = (v: string, n: number) => new Date(Date.parse(`${v}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The dates to fill in when a unit moves to a stage, keeping what is already there. */
export function stageDates(
  stage: SaleStage,
  cur: { reservedOn: string | null; reservedUntil: string | null; preContractOn: string | null; signedOn: string | null },
  today: string,
) {
  const out = { ...cur };
  if (stage === "available") return { reservedOn: null, reservedUntil: null, preContractOn: null, signedOn: null };
  if (stage === "reserved") {
    out.reservedOn ??= today;
    out.reservedUntil ??= addDays(out.reservedOn, RESERVATION_DAYS);
    out.preContractOn = null;
    out.signedOn = null;
  }
  if (stage === "pre_contract") {
    out.preContractOn ??= today;
    out.signedOn = null;
  }
  if (stage === "sold") out.signedOn ??= today;
  return out;
}


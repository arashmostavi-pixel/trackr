import type { Locale } from "./i18n";

const STAGE = {
  available: ["Available", "Disponibil"], reserved: ["Reserved", "Rezervat"], pre_contract: ["Pre-contract", "Antecontract"],
  sold: ["Sold", "Vândut"], withdrawn: ["Moved to rentals", "Mutat la închiriere"],
} as const;
const TYPE = {
  apartment: ["Apartment", "Apartament"], house: ["House", "Casă"], commercial: ["Commercial", "Spațiu comercial"], parking: ["Parking", "Parcare"],
  storage: ["Storage", "Boxă"], land_plot: ["Plot", "Teren"], other: ["Other", "Altul"],
} as const;

export const stageLabel = (l: Locale, s: string) => (STAGE as Record<string, readonly [string, string]>)[s]?.[l === "ro" ? 1 : 0] ?? s;
export const typeName = (l: Locale, t: string) => (TYPE as Record<string, readonly [string, string]>)[t]?.[l === "ro" ? 1 : 0] ?? t;
export const SALE_STAGES = ["available", "reserved", "pre_contract", "sold"] as const;
export const SALE_TYPES = Object.keys(TYPE);
/** Badge colour classes already in the stylesheet. */
export const stageClass: Record<string, string> = { available: "let", reserved: "expiring", pre_contract: "under_rented", sold: "info", withdrawn: "vacant" };

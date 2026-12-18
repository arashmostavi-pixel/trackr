import { fold } from "./ro";
import { type Line, RENT_EXEMPTION_RO, round2, type VatCategory } from "./ubl";

/**
 * From Trackr's charges (what each lease owes) to invoice lines, and from received supplier
 * invoices to a booking proposal. Pure functions: the web layer reads the rows and saves the
 * results.
 */

export type ChargeKind = "rent" | "service_charge" | "utilities" | "parking" | "penalty" | "other";

export interface ChargeIn {
  id: string;
  type: ChargeKind;
  periodFrom: string;
  periodTo: string;
  dueDate: string;
  net: number;
  vat: number;
  /** The charge's own currency (the lease's contract currency). */
  currency: string;
  unitCode: string | null;
  propertyName: string;
}

const LABEL: Record<ChargeKind, string> = {
  rent: "Chirie",
  service_charge: "Taxă de servicii (service charge)",
  utilities: "Utilități refacturate",
  parking: "Parcare",
  penalty: "Penalități de întârziere",
  other: "Alte servicii",
};

const ro = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const RATES = [21, 19, 11, 9, 5];

/** The VAT rate a charge carries, snapped to a legal Romanian rate; 0 means exempt. */
export function vatRateOf(net: number, vat: number): number {
  if (!net || Math.abs(vat) < 0.005) return 0;
  const pct = (vat / net) * 100;
  return RATES.reduce((best, r) => (Math.abs(r - pct) < Math.abs(best - pct) ? r : best), RATES[0]!);
}

export interface LinesResult {
  lines: Line[];
  /** BT-22 note about the exchange rate, when amounts were converted. */
  rateNote: string | null;
  exemptionReason: string | null;
}

/**
 * Invoice lines in the invoice currency. Rent agreed in EUR and invoiced in RON is converted at
 * the BNR rate of the invoice date, rounded per line; the note states the rate, as Romanian
 * practice and art. 290 of the Fiscal Code expect.
 */
export function chargesToLines(charges: ChargeIn[], invoiceCurrency: string, rate: { value: number; date: string } | null): LinesResult {
  const convert = (c: ChargeIn) => (c.currency === invoiceCurrency ? 1 : c.currency === "EUR" && invoiceCurrency === "RON" && rate ? rate.value : Number.NaN);
  const lines: Line[] = charges.map((c) => {
    const f = convert(c);
    const pct = vatRateOf(c.net, c.vat);
    const cat: VatCategory = pct > 0 ? "S" : "E";
    const where = [c.unitCode ? `spațiul ${c.unitCode}` : null, c.propertyName].filter(Boolean).join(", ");
    return {
      description: `${LABEL[c.type]}${where ? ` ${where}` : ""}`.slice(0, 100),
      detail: `Perioada ${ro(c.periodFrom)} - ${ro(c.periodTo)}${f !== 1 ? `; ${c.net.toFixed(2)} ${c.currency}` : ""}`,
      quantity: 1,
      unitCode: "C62",
      net: round2(c.net * f),
      vatCategory: cat,
      vatPct: pct,
      period: { from: c.periodFrom, to: c.periodTo },
    };
  });
  const converted = charges.some((c) => c.currency !== invoiceCurrency);
  const hasPenalty = charges.some((c) => c.type === "penalty" && vatRateOf(c.net, c.vat) === 0);
  const hasExemptRent = charges.some((c) => c.type !== "penalty" && vatRateOf(c.net, c.vat) === 0);
  return {
    lines,
    rateNote: converted && rate ? `Curs BNR ${rate.value.toFixed(4).replace(".", ",")} RON/EUR din ${ro(rate.date)}` : null,
    exemptionReason: hasExemptRent && hasPenalty ? `${RENT_EXEMPTION_RO}; penalitățile nu intră în sfera TVA` : hasPenalty ? "Penalitățile nu intră în sfera TVA" : hasExemptRent ? RENT_EXEMPTION_RO : null,
  };
}

/** Charges that belong on the invoice for a month: their period starts in the month. */
export const inMonth = (c: { periodFrom: string }, month: string) => c.periodFrom.slice(0, 7) === month;

/** "CRP" and 41 -> "CRP0041"; the number must contain a digit (BR-RO-010) and never repeat. */
export const invoiceNumber = (series: string, n: number) => `${series.trim().toUpperCase()}${String(n).padStart(4, "0")}`;

export type CostLine = "utilities" | "maintenance" | "cleaning_security" | "property_management" | "insurance" | "property_tax" | "marketing_leasing" | "other_opex";

/** Words on supplier invoices and the cost line they usually mean. */
const KEYWORDS: [RegExp, CostLine][] = [
  [/energie|electric|gaz|gas|apa |apa$|canal|termoficare|utilit|heating|water/, "utilities"],
  [/curatenie|cleaning|paza|securitate|security|deratizare/, "cleaning_security"],
  [/mentenanta|maintenance|reparat|service lift|lift|hvac|revizie|intretinere/, "maintenance"],
  [/asigur|insurance|polita/, "insurance"],
  [/administrare|property management|facility/, "property_management"],
  [/impozit|taxa pe cladiri|property tax/, "property_tax"],
  [/agentie|comision|marketing|publicitate|imobiliar/, "marketing_leasing"],
];

export interface PropertyRef { id: string; name: string; address: string | null; city: string | null }
export interface SupplierRule { supplierCui: string; propertyId: string | null; costLine: CostLine; recoverable: boolean; autoBook: boolean }
export interface Suggestion {
  propertyId: string | null;
  costLine: CostLine;
  recoverable: boolean;
  autoBook: boolean;
  basis: "rule" | "address" | "words" | "none";
  why: { en: string; ro: string };
}

/** Street words worth matching: "Strada Aviatorilor nr. 8" -> ["aviatorilor"]. */
function streetWords(a: string | null): string[] {
  return fold(a ?? "")
    .replace(/\b(str|strada|bd|bulevardul|calea|sos|soseaua|aleea|piata|nr|bl|sc|et|ap|sector|sectorul|jud|judetul|mun|municipiul)\b\.?/g, " ")
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length >= 5 && !/^\d+$/.test(w));
}

/**
 * Which property and cost line a received invoice belongs to. A saved rule for the supplier wins;
 * then a property whose street or name appears on the invoice (delivery address, notes, lines);
 * the cost line from the words on the invoice. Always explained, never silent.
 */
export function suggestBooking(
  inv: { supplierCui: string | null; text: string; delivery: string | null },
  rules: SupplierRule[],
  properties: PropertyRef[],
): Suggestion {
  const rule = inv.supplierCui ? rules.find((r) => r.supplierCui === inv.supplierCui) : undefined;
  const hay = fold(`${inv.delivery ?? ""} ${inv.text}`);
  const words = KEYWORDS.find(([re]) => re.test(hay))?.[1] ?? "other_opex";
  if (rule)
    return {
      propertyId: rule.propertyId, costLine: rule.costLine, recoverable: rule.recoverable, autoBook: rule.autoBook, basis: "rule",
      why: { en: "Booked like this supplier's earlier invoices", ro: "Înregistrată ca facturile anterioare ale acestui furnizor" },
    };
  const byAddress = properties
    .map((p) => ({ p, hits: [...streetWords(p.address), ...streetWords(p.name)].filter((w) => hay.includes(w)).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  const top = byAddress[0];
  const unique = top && (byAddress.length === 1 || byAddress[1]!.hits < top.hits);
  if (top && unique)
    return {
      propertyId: top.p.id, costLine: words, recoverable: words !== "property_management" && words !== "insurance" && words !== "property_tax", autoBook: false, basis: "address",
      why: { en: `The invoice names ${top.p.name}'s address`, ro: `Factura menționează adresa ${top.p.name}` },
    };
  return {
    propertyId: properties.length === 1 ? properties[0]!.id : null, costLine: words, recoverable: false, autoBook: false, basis: words === "other_opex" ? "none" : "words",
    why: words === "other_opex"
      ? { en: "No earlier invoice or address to go by: choose the property", ro: "Nicio factură anterioară sau adresă după care să ne ghidăm: alegeți proprietatea" }
      : { en: "Cost type read from the words on the invoice: choose the property", ro: "Tipul costului dedus din textul facturii: alegeți proprietatea" },
  };
}

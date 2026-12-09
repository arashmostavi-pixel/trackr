/**
 * Matches money received on a bank account to unpaid rent.
 *
 * For each incoming transaction it first works out who paid (by IBAN seen before, by the
 * tenant's tax ID in the payment details, or by the tenant's name), then which of that
 * tenant's unpaid charges the amount covers. Every proposal says why it was made and how
 * sure it is; a person confirms it. Nothing here touches the database.
 */

export interface BankTx {
  id: string;
  bookedOn: string;
  /** Positive = money in. In the account's currency. */
  amount: number;
  currency: string;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  reference: string | null;
}

export interface UnpaidCharge {
  chargeId: string;
  tenantId: string;
  tenantName: string;
  tenantTaxId: string | null;
  periodFrom: string;
  dueDate: string;
  /** Unpaid amount, VAT included, in the charge's own currency. */
  open: number;
  currency: string;
}

export interface Allocation {
  chargeId: string;
  /** In the charge's currency. */
  amount: number;
}

export type MatchHow = "iban" | "tax_id" | "name";
export type MatchFit = "exact" | "month" | "oldest_first" | "partial" | "overpaid";

export interface Proposal {
  txId: string;
  tenantId: string;
  tenantName: string;
  allocations: Allocation[];
  how: MatchHow;
  fit: MatchFit;
  /** 0..1. At or above 0.85 is shown as a safe match. */
  confidence: number;
}

/** Converts an amount between currencies at the official rate of a date. */
export type Convert = (amount: number, from: string, to: string, date: string) => number;

const LEGAL_WORDS = new Set(["srl", "sa", "s", "r", "l", "pfa", "ii", "if", "srl-d", "srld", "snc", "scs", "ltd", "gmbh", "sas", "sc", "si", "the", "and", "de"]);

export const foldText = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The words of a company or person's name that identify it: no legal forms, no short words. */
export function nameTokens(name: string): string[] {
  return foldText(name)
    .split(" ")
    .filter((w) => w.length >= 3 && !LEGAL_WORDS.has(w) && !/^\d+$/.test(w));
}

export const normaliseIban = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "").toUpperCase();

export interface MatchInput {
  transactions: BankTx[];
  openCharges: UnpaidCharge[];
  /** IBANs each tenant has paid from before. */
  knownIbans: Map<string, Set<string>>;
  convert: Convert;
  /** `${txId}|${chargeId}` pairs a person said do not belong together. */
  rejected?: Set<string>;
  /** Only consider this tenant (a person picked who paid). */
  onlyTenantId?: string;
}

function identify(tx: BankTx, tenants: Map<string, { name: string; taxId: string | null }>, knownIbans: Map<string, Set<string>>) {
  const iban = normaliseIban(tx.counterpartyIban);
  const text = foldText(`${tx.counterpartyName ?? ""} ${tx.reference ?? ""}`);
  const digits = ` ${(tx.reference ?? "").replace(/\D+/g, " ")} ${(tx.counterpartyName ?? "").replace(/\D+/g, " ")} `;
  const out: { tenantId: string; how: MatchHow }[] = [];
  for (const [tenantId, t] of tenants) {
    if (iban && knownIbans.get(tenantId)?.has(iban)) out.push({ tenantId, how: "iban" });
    else if (t.taxId && t.taxId.length >= 6 && digits.includes(` ${t.taxId} `)) out.push({ tenantId, how: "tax_id" });
    else {
      const tokens = nameTokens(t.name);
      if (tokens.length && tokens.every((w) => ` ${text} `.includes(` ${w} `))) out.push({ tenantId, how: "name" });
    }
  }
  const rank: Record<MatchHow, number> = { iban: 0, tax_id: 1, name: 2 };
  return out.sort((a, b) => rank[a.how] - rank[b.how]);
}

const BASE: Record<MatchHow, number> = { iban: 0.6, tax_id: 0.55, name: 0.45 };
const BONUS: Record<MatchFit, number> = { exact: 0.38, month: 0.33, oldest_first: 0.28, partial: 0.1, overpaid: 0.05 };

/** Works out which charges an amount covers, oldest first, and how well it fits. */
function fitAmount(tx: BankTx, charges: UnpaidCharge[], convert: Convert): { allocations: Allocation[]; fit: MatchFit } | null {
  if (!charges.length) return null;
  const tol = Math.max(1, Math.abs(tx.amount) * 0.005);
  const inTx = (c: UnpaidCharge) => convert(c.open, c.currency, tx.currency, c.periodFrom);
  const full = (cs: UnpaidCharge[]) => cs.map((c) => ({ chargeId: c.chargeId, amount: c.open }));
  const exact = charges.find((c) => Math.abs(inTx(c) - tx.amount) <= tol);
  if (exact) return { allocations: full([exact]), fit: "exact" };
  const byMonth = new Map<string, UnpaidCharge[]>();
  for (const c of charges) byMonth.set(c.periodFrom, [...(byMonth.get(c.periodFrom) ?? []), c]);
  for (const cs of byMonth.values()) {
    if (cs.length > 1 && Math.abs(cs.reduce((a, c) => a + inTx(c), 0) - tx.amount) <= tol) return { allocations: full(cs), fit: "month" };
  }
  let run = 0;
  for (let i = 0; i < charges.length; i++) {
    run += inTx(charges[i]!);
    if (Math.abs(run - tx.amount) <= tol) return { allocations: full(charges.slice(0, i + 1)), fit: "oldest_first" };
    if (run > tx.amount + tol) break;
  }
  // Not a clean fit: pay the oldest charges in full, the next one in part.
  const allocations: Allocation[] = [];
  let left = tx.amount;
  for (const c of charges) {
    if (left <= 0.005) break;
    const due = inTx(c);
    if (due <= left + 0.005) {
      allocations.push({ chargeId: c.chargeId, amount: c.open });
      left -= due;
    } else {
      allocations.push({ chargeId: c.chargeId, amount: Math.round(c.open * (left / due) * 100) / 100 });
      left = 0;
    }
  }
  return { allocations, fit: left > tol ? "overpaid" : "partial" };
}

export function proposeMatches(input: MatchInput): Proposal[] {
  const tenants = new Map<string, { name: string; taxId: string | null }>();
  for (const c of input.openCharges) tenants.set(c.tenantId, { name: c.tenantName, taxId: c.tenantTaxId });
  const remaining = new Map(input.openCharges.map((c) => [c.chargeId, { ...c }]));
  const proposals: Proposal[] = [];

  for (const tx of [...input.transactions].filter((t) => t.amount > 0).sort((a, b) => a.bookedOn.localeCompare(b.bookedOn))) {
    const candidates = input.onlyTenantId
      ? tenants.has(input.onlyTenantId) ? [{ tenantId: input.onlyTenantId, how: "iban" as MatchHow }] : []
      : identify(tx, tenants, input.knownIbans);
    let best: Proposal | null = null;
    for (const cand of candidates) {
      const charges = [...remaining.values()].filter((c) => c.tenantId === cand.tenantId && c.open > 0.005 && !input.rejected?.has(`${tx.id}|${c.chargeId}`)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.periodFrom.localeCompare(b.periodFrom));
      const fit = fitAmount(tx, charges, input.convert);
      if (!fit) continue;
      const p: Proposal = {
        txId: tx.id, tenantId: cand.tenantId, tenantName: tenants.get(cand.tenantId)!.name, allocations: fit.allocations, how: cand.how, fit: fit.fit,
        confidence: Math.min(0.99, BASE[cand.how] + BONUS[fit.fit]),
      };
      if (!best || p.confidence > best.confidence) best = p;
    }
    // Two tenants matching by name equally well is a guess, not a match.
    if (best && best.how === "name") {
      const rivals = candidates.filter((c) => c.how === "name" && c.tenantId !== best!.tenantId).length;
      if (rivals > 0) best.confidence = Math.min(best.confidence, 0.5);
    }
    if (!best) continue;
    for (const a of best.allocations) {
      const c = remaining.get(a.chargeId)!;
      c.open = Math.max(0, Math.round((c.open - a.amount) * 100) / 100);
    }
    proposals.push(best);
  }
  return proposals;
}

/** Romanian IBAN: country RO, 24 characters, valid ISO 7064 mod-97 check digits. */
export function isValidIban(raw: string): boolean {
  const iban = normaliseIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith("RO") && iban.length !== 24) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

const RO_BANKS: Record<string, string> = {
  BTRL: "Banca Transilvania", RNCB: "BCR", BRDE: "BRD", INGB: "ING Bank", RZBR: "Raiffeisen Bank", BACX: "UniCredit Bank",
  CECE: "CEC Bank", OTPV: "OTP Bank", PIRB: "First Bank", FNNB: "First Bank", BUCU: "Alpha Bank", WBAN: "Intesa Sanpaolo",
  EGNA: "Banca Românească", LIBR: "Libra Internet Bank", CARP: "Patria Bank", BREL: "Libra Internet Bank", TREZ: "Trezorerie",
  UGBI: "Garanti BBVA", PORL: "Porsche Bank", DAFB: "Bank Leumi", BPOS: "Banca Românească", MIRO: "ProCredit Bank", NBOR: "BNR",
  REVO: "Revolut",
};

/** The bank's name from a Romanian IBAN (characters 5 to 8 are the bank code). */
export const bankFromIban = (raw: string): string | null => {
  const iban = normaliseIban(raw);
  return iban.startsWith("RO") ? (RO_BANKS[iban.slice(4, 8)] ?? null) : null;
};

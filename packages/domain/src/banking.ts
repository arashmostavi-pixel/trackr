/**
 * Matches bank transactions: money received to unpaid rent, money paid to supplier invoices.
 *
 * For each incoming transaction it works out who paid (by the number of an invoice named in the
 * payment details, by an IBAN seen before, by the tenant's tax ID, by the tenant's name, or as a
 * last resort because only one tenant owes exactly that amount), then which unpaid charges the
 * amount covers. Outgoing transactions are matched to unpaid supplier invoices the same way.
 * Every proposal says why it was made and how sure it is. Nothing here touches the database.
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
  /** The issued invoice the charge is on. `rate` turns the charge's currency into the invoice's: the
   *  BNR rate printed on the invoice, which is what the tenant actually pays. */
  invoice?: { id: string; number: string; currency: string; rate: number | null } | null;
}

export interface Allocation {
  chargeId: string;
  /** In the charge's currency. */
  amount: number;
}

export type MatchHow = "invoice" | "iban" | "tax_id" | "name" | "amount";
export type MatchFit = "exact" | "invoice" | "month" | "oldest_first" | "partial" | "overpaid";

export interface Proposal {
  txId: string;
  tenantId: string;
  tenantName: string;
  allocations: Allocation[];
  how: MatchHow;
  fit: MatchFit;
  /** 0..1. At or above 0.85 is shown as a safe match. */
  confidence: number;
  /** Numbers of the invoices the payment covers. */
  invoices: string[];
}

/** An unpaid supplier invoice: received through SPV, or a cost entered by hand or imported. */
export interface Bill {
  /** "received" is an einvoice_received row, "expense" an expense row. */
  kind: "received" | "expense";
  id: string;
  supplierName: string;
  supplierTaxId: string | null;
  number: string | null;
  issueDate: string;
  open: number;
  currency: string;
  /** The account printed on the invoice. */
  iban: string | null;
}

export type BillFit = "exact" | "several" | "partial";
export interface BillProposal {
  txId: string;
  supplierName: string;
  bills: { kind: Bill["kind"]; id: string; number: string | null; amount: number; currency: string }[];
  how: MatchHow;
  fit: BillFit;
  confidence: number;
}

/** At or above this, a match can be confirmed in bulk. */
export const SURE = 0.85;
/** Sure, and resting on more than a name: may be booked without asking when the owner allows it. */
export const isAutomatic = (p: { confidence: number; how: MatchHow; fit: MatchFit | BillFit }) =>
  p.confidence >= SURE && ["invoice", "iban", "tax_id"].includes(p.how) && ["exact", "invoice", "month", "several"].includes(p.fit);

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

/**
 * Finds an invoice number in payment details however it was typed: "CO0042", "CO 42", "co-0042",
 * "seria CO nr. 42". A number without letters counts only when it is long or follows a word such
 * as "factura" or "nr", so a year or a flat number is not taken for an invoice.
 */
export function invoicePattern(number: string): RegExp | null {
  const parts = foldText(number).match(/[a-z]+|\d+/g);
  if (!parts?.some((p) => /\d/.test(p))) return null;
  const body = parts.map((p) => (/^\d+$/.test(p) ? `0*${p.replace(/^0+(?=\d)/, "")}` : p)).join("\\s*(?:nr|numar|no)?\\s*");
  const digits = parts.join("").length;
  const lettered = parts.some((p) => /[a-z]/.test(p));
  const lead = lettered || digits >= 6 ? "(?:^|[^a-z0-9]|\\bfact|\\bfactura|\\bfct|\\bff)" : "\\b(?:facturi|factura|fact|fct|ff|fc|inv|invoice|nr)\\s*(?:nr|no)?\\s*";
  return new RegExp(`${lead}${body}(?![a-z0-9])`);
}

const txText = (tx: BankTx) => foldText(`${tx.reference ?? ""} ${tx.counterpartyName ?? ""}`);
const txDigits = (tx: BankTx) => ` ${(tx.reference ?? "").replace(/\D+/g, " ")} ${(tx.counterpartyName ?? "").replace(/\D+/g, " ")} `;

interface Party { name: string; taxId: string | null; tokens: string[] }
interface Candidate { partyId: string; how: MatchHow }

function identify(tx: BankTx, parties: Map<string, Party>, knownIbans: Map<string, Set<string>>): Candidate[] {
  const iban = normaliseIban(tx.counterpartyIban);
  const text = ` ${txText(tx)} `;
  const digits = txDigits(tx);
  const out: Candidate[] = [];
  for (const [partyId, t] of parties) {
    if (iban && knownIbans.get(partyId)?.has(iban)) out.push({ partyId, how: "iban" });
    else if (t.taxId && t.taxId.length >= 6 && digits.includes(` ${t.taxId} `)) out.push({ partyId, how: "tax_id" });
    else if (t.tokens.length && t.tokens.every((w) => text.includes(` ${w} `))) out.push({ partyId, how: "name" });
  }
  const rank: Record<MatchHow, number> = { invoice: 0, iban: 1, tax_id: 2, name: 3, amount: 4 };
  return out.sort((a, b) => rank[a.how] - rank[b.how]);
}

const BASE: Record<MatchHow, number> = { invoice: 0.61, iban: 0.6, tax_id: 0.55, name: 0.48, amount: 0.2 };
const BONUS: Record<MatchFit, number> = { exact: 0.38, invoice: 0.38, month: 0.33, oldest_first: 0.28, partial: 0.1, overpaid: 0.05 };

const round2 = (v: number) => Math.round(v * 100) / 100;
const tolerance = (tx: BankTx) => Math.max(1, Math.abs(tx.amount) * 0.005);

/** What a charge comes to in the transaction's currency: at the invoice's own rate when it is invoiced. */
function chargeIn(c: UnpaidCharge, currency: string, convert: Convert): number {
  if (c.currency === currency) return c.open;
  if (c.invoice?.rate && c.invoice.currency === currency) return c.open * c.invoice.rate;
  return convert(c.open, c.currency, currency, c.periodFrom);
}

/** Works out which charges an amount covers and how well it fits. `named`: invoices the payer quoted. */
function fitAmount(tx: BankTx, all: UnpaidCharge[], convert: Convert, named: Set<string>, tol = tolerance(tx)): { allocations: Allocation[]; fit: MatchFit } | null {
  const value = new Map(all.map((c) => [c.chargeId, chargeIn(c, tx.currency, convert)]));
  const usable = all.filter((c) => Number.isFinite(value.get(c.chargeId)));
  const charges = named.size ? [...usable.filter((c) => c.invoice && named.has(c.invoice.id)), ...usable.filter((c) => !c.invoice || !named.has(c.invoice.id))] : usable;
  if (!charges.length) return null;
  const inTx = (c: UnpaidCharge) => value.get(c.chargeId)!;
  const sum = (cs: UnpaidCharge[]) => cs.reduce((a, c) => a + inTx(c), 0);
  const hits = (cs: UnpaidCharge[]) => Math.abs(sum(cs) - tx.amount) <= tol;
  const full = (cs: UnpaidCharge[]) => cs.map((c) => ({ chargeId: c.chargeId, amount: c.open }));
  const groups = (key: (c: UnpaidCharge) => string | null) => {
    const m = new Map<string, UnpaidCharge[]>();
    for (const c of charges) { const k = key(c); if (k) m.set(k, [...(m.get(k) ?? []), c]); }
    return [...m.values()];
  };
  if (named.size) {
    const quoted = charges.filter((c) => c.invoice && named.has(c.invoice.id));
    if (hits(quoted)) return { allocations: full(quoted), fit: "invoice" };
  }
  const byInvoice = groups((c) => c.invoice?.id ?? null).find((cs) => hits(cs));
  if (byInvoice) return { allocations: full(byInvoice), fit: "invoice" };
  const exact = charges.find((c) => hits([c]));
  if (exact) return { allocations: full([exact]), fit: "exact" };
  const month = groups((c) => c.periodFrom).find((cs) => cs.length > 1 && hits(cs));
  if (month) return { allocations: full(month), fit: "month" };
  for (let i = 0, run = 0; i < charges.length; i++) {
    run += inTx(charges[i]!);
    if (Math.abs(run - tx.amount) <= tol) return { allocations: full(charges.slice(0, i + 1)), fit: "oldest_first" };
    if (run > tx.amount + tol) break;
  }
  // Not a clean fit: pay the first charges in full, the next one in part.
  const allocations: Allocation[] = [];
  let left = tx.amount;
  for (const c of charges) {
    if (left <= 0.005) break;
    const due = inTx(c);
    if (due <= left + 0.005) {
      allocations.push({ chargeId: c.chargeId, amount: c.open });
      left -= due;
    } else {
      allocations.push({ chargeId: c.chargeId, amount: round2(c.open * (left / due)) });
      left = 0;
    }
  }
  return { allocations, fit: left > tol ? "overpaid" : "partial" };
}

export function proposeMatches(input: MatchInput): Proposal[] {
  const tenants = new Map<string, Party>();
  const invoices = new Map<string, { id: string; tenantId: string; pattern: RegExp | null }>();
  for (const c of input.openCharges) {
    if (!tenants.has(c.tenantId)) tenants.set(c.tenantId, { name: c.tenantName, taxId: c.tenantTaxId, tokens: nameTokens(c.tenantName) });
    if (c.invoice && !invoices.has(c.invoice.id)) invoices.set(c.invoice.id, { id: c.invoice.id, tenantId: c.tenantId, pattern: invoicePattern(c.invoice.number) });
  }
  const remaining = new Map(input.openCharges.map((c) => [c.chargeId, { ...c }]));
  const openOf = (tx: BankTx, tenantId: string) =>
    [...remaining.values()]
      .filter((c) => c.tenantId === tenantId && c.open > 0.005 && !input.rejected?.has(`${tx.id}|${c.chargeId}`))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.periodFrom.localeCompare(b.periodFrom));
  const proposals: Proposal[] = [];

  // Payments that quote an invoice go first, so a vaguer payment cannot take the charge they name.
  const incoming = input.transactions.filter((t) => t.amount > 0).map((tx) => {
    const text = txText(tx);
    return { tx, quoted: [...invoices.values()].filter((i) => i.pattern?.test(text)) };
  });
  incoming.sort((a, b) => Number(b.quoted.length > 0) - Number(a.quoted.length > 0) || a.tx.bookedOn.localeCompare(b.tx.bookedOn));

  for (const { tx, quoted } of incoming) {
    const byDetails = identify(tx, tenants, input.knownIbans);
    let candidates: Candidate[];
    if (input.onlyTenantId) candidates = tenants.has(input.onlyTenantId) ? [{ partyId: input.onlyTenantId, how: "iban" }] : [];
    else {
      const quotedTenants = [...new Set(quoted.map((q) => q.tenantId))];
      candidates = [...quotedTenants.map((partyId) => ({ partyId, how: "invoice" as const })), ...byDetails.filter((c) => !quotedTenants.includes(c.partyId))];
    }
    let best: Proposal | null = null;
    const consider = (cand: Candidate, tol?: number) => {
      const named = new Set(quoted.filter((q) => q.tenantId === cand.partyId).map((q) => q.id));
      const fit = fitAmount(tx, openOf(tx, cand.partyId), input.convert, named, tol);
      if (!fit) return null;
      const numbers = [...new Set(fit.allocations.map((a) => remaining.get(a.chargeId)?.invoice?.number).filter((x): x is string => !!x))];
      return {
        txId: tx.id, tenantId: cand.partyId, tenantName: tenants.get(cand.partyId)!.name, allocations: fit.allocations, how: cand.how, fit: fit.fit, invoices: numbers,
        confidence: Math.min(0.99, BASE[cand.how] + BONUS[fit.fit]),
      } satisfies Proposal;
    };
    for (const cand of candidates) {
      const p = consider(cand);
      if (p && (!best || p.confidence > best.confidence)) best = p;
    }
    if (best) {
      const chosen: Proposal = best;
      // Two tenants matching by name equally well is a guess, not a match.
      if (chosen.how === "name" && candidates.some((c) => c.how === "name" && c.partyId !== chosen.tenantId)) chosen.confidence = Math.min(chosen.confidence, 0.5);
      // The details name one tenant and the account belongs to another: a person should look.
      if (chosen.how === "invoice" && (quoted.some((q) => q.tenantId !== chosen.tenantId) || byDetails.some((c) => c.how === "iban" && c.partyId !== chosen.tenantId))) chosen.confidence = Math.min(chosen.confidence, 0.7);
    } else if (!candidates.length && !input.onlyTenantId) {
      // Nothing says who paid. If exactly one tenant owes this very amount, suggest it, never as sure.
      const hits = [...tenants.keys()].map((partyId) => consider({ partyId, how: "amount" }, 0.5)).filter((p) => p && ["exact", "invoice", "month"].includes(p.fit));
      if (hits.length === 1) best = hits[0]!;
    }
    if (!best) continue;
    for (const a of best.allocations) {
      const c = remaining.get(a.chargeId)!;
      c.open = Math.max(0, round2(c.open - a.amount));
    }
    proposals.push(best);
  }
  return proposals;
}

// ---------------------------------------------------------------- money out

/** Suppliers are recognised by tax ID, or by name when there is none. */
export const supplierKey = (b: Pick<Bill, "supplierName" | "supplierTaxId">) => b.supplierTaxId || `name:${foldText(b.supplierName)}`;

export interface BillInput {
  transactions: BankTx[];
  bills: Bill[];
  /** IBANs each supplier (by `supplierKey`) was paid at before. */
  knownIbans: Map<string, Set<string>>;
  convert: Convert;
  /** `${txId}|${billId}` pairs a person said do not belong together. */
  rejected?: Set<string>;
}

export function proposeBills(input: BillInput): BillProposal[] {
  const parties = new Map<string, Party>();
  const ibans = new Map([...input.knownIbans].map(([k, v]) => [k, new Set(v)]));
  const patterns = new Map<string, RegExp | null>();
  for (const b of input.bills) {
    const k = supplierKey(b);
    if (!parties.has(k)) parties.set(k, { name: b.supplierName, taxId: b.supplierTaxId, tokens: nameTokens(b.supplierName) });
    if (b.iban) ibans.set(k, (ibans.get(k) ?? new Set()).add(normaliseIban(b.iban)));
    patterns.set(b.id, b.number ? invoicePattern(b.number) : null);
  }
  const left = new Map(input.bills.map((b) => [b.id, { ...b }]));
  const out: BillProposal[] = [];
  for (const tx of input.transactions.filter((t) => t.amount < 0).sort((a, b) => a.bookedOn.localeCompare(b.bookedOn))) {
    const paid = -tx.amount;
    const tol = tolerance(tx);
    const text = txText(tx);
    // Paid a week early at most: an invoice issued well after the payment is not what it paid.
    const latest = new Date(Date.parse(tx.bookedOn) + 7 * 86_400_000).toISOString().slice(0, 10);
    const open = [...left.values()].filter((b) => b.open > 0.005 && b.issueDate <= latest && !input.rejected?.has(`${tx.id}|${b.id}`)).sort((a, b) => a.issueDate.localeCompare(b.issueDate));
    const inTx = (b: Bill) => (b.currency === tx.currency ? b.open : input.convert(b.open, b.currency, tx.currency, b.issueDate));
    const sum = (bs: Bill[]) => bs.reduce((a, b) => a + inTx(b), 0);
    const propose = (k: string, how: MatchHow, bs: Bill[], fit: BillFit, share = 1): BillProposal => ({
      txId: tx.id, supplierName: parties.get(k)!.name, how, fit, bills: bs.map((b) => ({ kind: b.kind, id: b.id, number: b.number, amount: round2(b.open * share), currency: b.currency })),
      confidence: Math.min(0.99, BASE[how] + { exact: 0.38, several: 0.34, partial: 0.1 }[fit]),
    });
    const candidates = identify(tx, parties, ibans);
    let best: BillProposal | null = null;
    for (const c of candidates) {
      const mine = open.filter((b) => supplierKey(b) === c.partyId);
      if (!mine.length) continue;
      const quoted = mine.filter((b) => patterns.get(b.id)?.test(text));
      let p: BillProposal | null = null;
      if (quoted.length && Math.abs(sum(quoted) - paid) <= tol) p = propose(c.partyId, "invoice", quoted, quoted.length > 1 ? "several" : "exact");
      else {
        const one = mine.find((b) => Math.abs(inTx(b) - paid) <= tol);
        if (one) p = propose(c.partyId, c.how, [one], "exact");
        else {
          for (let i = 1; i < mine.length && !p; i++) if (Math.abs(sum(mine.slice(0, i + 1)) - paid) <= tol) p = propose(c.partyId, c.how, mine.slice(0, i + 1), "several");
          if (!p && quoted.length === 1 && inTx(quoted[0]!) > paid) p = propose(c.partyId, "invoice", quoted, "partial", paid / inTx(quoted[0]!));
        }
      }
      if (p && (!best || p.confidence > best.confidence)) best = p;
    }
    if (!candidates.length) {
      const hits = open.filter((b) => Math.abs(inTx(b) - paid) <= 0.05);
      if (hits.length === 1) best = propose(supplierKey(hits[0]!), "amount", hits, "exact");
    }
    if (!best) continue;
    for (const b of best.bills) { const x = left.get(b.id)!; x.open = Math.max(0, round2(x.open - b.amount)); }
    out.push(best);
  }
  return out;
}

/** Lines nobody needs to look at: a transfer between the organization's own accounts, or the bank's own fee. */
export function autoKind(tx: BankTx, ownIbans: Set<string>): "own_transfer" | "bank_fee" | null {
  const iban = normaliseIban(tx.counterpartyIban);
  if (iban && ownIbans.has(iban)) return "own_transfer";
  if (!iban && tx.amount < 0 && tx.amount > -500 && /\b(comision|comisioane|speze bancare|taxa administrare|bank fee|bank charge)\b/.test(txText(tx))) return "bank_fee";
  return null;
}

/** What "always set this one aside" is remembered by: the account, or the name when there is none. */
export const payerKey = (tx: Pick<BankTx, "counterpartyIban" | "counterpartyName">): string | null =>
  normaliseIban(tx.counterpartyIban) || (tx.counterpartyName && foldText(tx.counterpartyName) ? `name:${foldText(tx.counterpartyName)}` : null);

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

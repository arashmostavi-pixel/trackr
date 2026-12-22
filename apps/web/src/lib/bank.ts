import { SURE, today } from "@trackr/domain";
import { type AsideReason, loadInbox, type InboxTx } from "@trackr/domain/bank";
import type { Tx } from "@trackr/db";
import { sql } from "drizzle-orm";
import { date, money, monthLabel } from "./format";
import { type Locale, sayer } from "./i18n";

export const formatIban = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();

/** One bank line as the inbox shows it: plain values and finished sentences, ready for the browser. */
export interface InboxItem {
  id: string;
  dir: "in" | "out";
  /** ready: sure match. look: a suggestion to check. ask: money in nobody could place. other: money out with no invoice. aside: set aside by itself. */
  group: "ready" | "look" | "ask" | "other" | "aside";
  accountId: string;
  account: string;
  date: string;
  who: string;
  details: string;
  amount: number;
  currency: string;
  amountText: string;
  match: { title: string; href: string | null; covers: string; why: string } | null;
  aside: AsideReason | null;
}
export interface InboxData {
  items: InboxItem[];
  tenants: { id: string; name: string }[];
  bills: { id: string; label: string }[];
  properties: { id: string; name: string }[];
}

/** The reconciliation inbox for every account, or one. */
export async function readInbox(tx: Tx, orgId: string, L: Locale, accountId?: string): Promise<InboxData> {
  const say = sayer(L);
  const box = await loadInbox(tx, orgId);
  const m2 = (v: number, cur: string) => money(v, cur, L, { compact: false, digits: 2 });
  const who = {
    invoice: say("Invoice number in the details", "Numărul facturii apare în detalii"), iban: say("Same account as before", "Același cont ca înainte"), tax_id: say("Tax ID in the details", "CUI-ul apare în detalii"),
    name: say("Name matches", "Numele se potrivește"), amount: say("Only one owes this exact amount", "Doar o sumă datorată e identică"),
  };
  const fits = {
    exact: say("exact amount", "suma exactă"), invoice: say("exact invoice total", "totalul exact al facturii"), month: say("exact total of a month", "totalul exact al unei luni"), several: say("exact total of several invoices", "totalul exact al mai multor facturi"),
    oldest_first: say("covers the oldest rent exactly", "acoperă exact cele mai vechi chirii"), partial: say("pays part of it", "plătește o parte"), overpaid: say("more than is owed", "mai mult decât datorează"),
  };
  const receipts = new Map(box.proposals.map((p) => [p.txId, p]));
  const payments = new Map(box.billProposals.map((p) => [p.txId, p]));
  const base = (t: InboxTx): Omit<InboxItem, "group" | "match" | "aside"> => ({
    id: t.id, dir: t.amount > 0 ? "in" : "out", accountId: t.accountId, account: t.accountName, date: date(t.bookedOn, L), who: t.counterpartyName ?? (t.counterpartyIban ? formatIban(t.counterpartyIban) : say("Unnamed", "Fără nume")),
    details: t.reference ?? "", amount: t.amount, currency: t.currency, amountText: `${t.amount > 0 ? "+" : ""}${m2(t.amount, t.currency)}`,
  });
  const items: InboxItem[] = box.waiting.filter((t) => !accountId || t.accountId === accountId).map((t) => {
    const r = receipts.get(t.id);
    if (r) {
      const months = [...new Set(r.allocations.map((a) => box.chargeInfo.get(a.chargeId)!.periodFrom.slice(0, 7)))].map((x) => monthLabel(x, L));
      const cur = box.chargeInfo.get(r.allocations[0]!.chargeId)!.currency;
      const covers = [r.invoices.length ? `${r.invoices.length > 1 ? say("Invoices", "Facturile") : say("Invoice", "Factura")} ${r.invoices.join(", ")}` : say("Rent", "Chirie"), months.length > 3 ? say(`${months.length} months`, `${months.length} luni`) : months.join(", "), m2(r.allocations.reduce((a, x) => a + x.amount, 0), cur)];
      return { ...base(t), group: r.confidence >= SURE ? "ready" as const : "look" as const, aside: null, match: { title: r.tenantName, href: `/tenants/${r.tenantId}`, covers: covers.join(" · "), why: `${who[r.how]}, ${fits[r.fit]}` } };
    }
    const b = payments.get(t.id);
    if (b) {
      const nums = b.bills.map((x) => x.number).filter(Boolean).join(", ");
      const covers = [nums ? `${b.bills.length > 1 ? say("Invoices", "Facturile") : say("Invoice", "Factura")} ${nums}` : say("Recorded cost", "Cost înregistrat"), m2(b.bills.reduce((a, x) => a + x.amount, 0), b.bills[0]!.currency)];
      return { ...base(t), group: b.confidence >= SURE ? "ready" as const : "look" as const, aside: null, match: { title: b.supplierName, href: b.bills.some((x) => x.kind === "received") ? "/efactura/received" : null, covers: covers.join(" · "), why: `${who[b.how]}, ${fits[b.fit]}` } };
    }
    return { ...base(t), group: t.amount > 0 ? "ask" as const : "other" as const, match: null, aside: null };
  });
  for (const a of box.aside) if (!accountId || a.tx.accountId === accountId) items.push({ ...base(a.tx), group: "aside", match: null, aside: a.reason });
  const properties = (await tx.execute<{ id: string; name: string }>(sql`select id, name from property where deleted_at is null order by name`)).rows;
  const bills = items.some((i) => i.dir === "out")
    ? box.bills.sort((a, b) => a.supplierName.localeCompare(b.supplierName) || b.issueDate.localeCompare(a.issueDate)).slice(0, 400).map((b) => ({ id: b.id, label: `${b.supplierName} · ${b.number ?? date(b.issueDate, L)} · ${m2(b.open, b.currency)}` }))
    : [];
  return { items, tenants: box.tenants, bills, properties };
}

export interface AccountCard extends Record<string, unknown> {
  id: string; name: string | null; iban: string; bank: string | null; currency: string; balance: number | null; balance_at: string | null; live: boolean; last: string | null; inflow: number; outflow: number;
}
export async function listAccounts(tx: Tx, id?: string): Promise<AccountCard[]> {
  return (await tx.execute<AccountCard>(sql`
    select a.id, a.name, a.iban, a.bank, a.currency, a.balance::float8, a.balance_at::text, a.connection_id is not null as live, max(b.booked_on)::text as last,
           coalesce(sum(b.amount) filter (where b.amount > 0 and b.booked_on >= date_trunc('month', ${today()}::date)), 0)::float8 as inflow,
           coalesce(-sum(b.amount) filter (where b.amount < 0 and b.booked_on >= date_trunc('month', ${today()}::date)), 0)::float8 as outflow
    from bank_account a left join bank_transaction b on b.bank_account_id = a.id and b.deleted_at is null
    where a.deleted_at is null ${id ? sql`and a.id = ${id}::uuid` : sql``} group by a.id order by a.name nulls last, a.iban`)).rows;
}

/** Every line of an account with what became of it. */
export async function listLines(tx: Tx, accountId: string, search: string) {
  const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return (await tx.execute<{ id: string; booked_on: string; amount: number; currency: string; who: string | null; details: string | null; ignored: boolean; tenant_id: string | null; tenant: string | null; bill: string | null; automatic: boolean | null }>(sql`
    select b.id, b.booked_on::text, b.amount::float8, b.currency, coalesce(b.counterparty_name, b.counterparty_iban) as who, b.reference as details, b.ignored, t.id as tenant_id, t.name as tenant, m.bill, coalesce(m.automatic, false) as automatic
    from bank_transaction b
    left join payment p on p.bank_transaction_id = b.id and p.deleted_at is null
    left join tenant t on t.id = p.tenant_id
    left join lateral (
      select string_agg(distinct coalesce(r.supplier_name, s.name, ec.name_en), ', ') filter (where x.expected_type <> 'charge') as bill, bool_or(x.automatic and x.decided_by is null) as automatic
      from reconciliation_match x
      left join einvoice_received r on x.expected_type = 'einvoice_received' and r.id = x.expected_id
      left join expense e on x.expected_type = 'expense' and e.id = x.expected_id left join supplier s on s.id = e.supplier_id left join expense_category ec on ec.id = e.category_id
      where x.actual_type = 'bank_transaction' and x.actual_id = b.id and x.status = 'confirmed' and x.deleted_at is null
    ) m on true
    where b.bank_account_id = ${accountId}::uuid and b.deleted_at is null ${search ? sql`and (b.counterparty_name ilike ${like} or b.reference ilike ${like} or b.counterparty_iban ilike ${like} or b.amount::text ilike ${like})` : sql``}
    order by b.booked_on desc, abs(b.amount) desc limit 500`)).rows;
}

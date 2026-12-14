import { type BankTx, type Convert, type Proposal, proposeMatches, today, type UnpaidCharge } from "@trackr/domain";
import { type Tx } from "@trackr/db";
import { sql } from "drizzle-orm";

export interface AccountRow extends Record<string, unknown> {
  id: string;
  name: string | null;
  iban: string;
  bank: string | null;
  currency: string;
}

export interface TxRow extends BankTx {
  ignored: boolean;
  paymentId: string | null;
  tenantName: string | null;
  tenantId: string | null;
}

/** Everything needed to suggest matches on one account. Runs inside the organization's transaction. */
export async function loadMatching(tx: Tx, accountId: string, opts: { onlyTxId?: string; onlyTenantId?: string } = {}) {
  const [account] = (await tx.execute<AccountRow>(sql`select id, name, iban, bank, currency from bank_account where id = ${accountId}::uuid and deleted_at is null`)).rows;
  if (!account) return null;
  const txs = (await tx.execute<{ id: string; booked_on: string; amount: number; currency: string; counterparty_name: string | null; counterparty_iban: string | null; reference: string | null; ignored: boolean; payment_id: string | null; tenant_name: string | null; tenant_id: string | null }>(sql`
    select b.id, b.booked_on::text, b.amount::float8, b.currency, b.counterparty_name, b.counterparty_iban, b.reference, b.ignored,
           p.id as payment_id, t.name as tenant_name, t.id as tenant_id
    from bank_transaction b
    left join payment p on p.bank_transaction_id = b.id and p.deleted_at is null
    left join tenant t on t.id = p.tenant_id
    where b.bank_account_id = ${accountId}::uuid and b.deleted_at is null
    order by b.booked_on desc, b.amount desc
    limit 2000`)).rows;
  const transactions: TxRow[] = txs.map((r) => ({
    id: r.id, bookedOn: r.booked_on, amount: r.amount, currency: r.currency, counterpartyName: r.counterparty_name, counterpartyIban: r.counterparty_iban,
    reference: r.reference, ignored: r.ignored, paymentId: r.payment_id, tenantName: r.tenant_name, tenantId: r.tenant_id,
  }));
  const charges = (await tx.execute<{ id: string; tenant_id: string; tenant: string; tax_id: string | null; period: string; due: string; open: number; currency: string; rate: number | null }>(sql`
    select c.id, l.tenant_id, t.name as tenant, t.tax_id, c.period_from::text as period, c.due_date::text as due, c.currency,
           (c.net_amount + c.vat_amount - coalesce(pa.paid, 0))::float8 as open,
           app.convert(1, c.currency, ${account.currency}, c.period_from)::float8 as rate
    from charge c
    join lease l on l.id = c.lease_id
    join tenant t on t.id = l.tenant_id
    left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
    where c.deleted_at is null and c.status = 'open' and c.period_from <= ${today()}::date
      and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005`)).rows;
  const openCharges: UnpaidCharge[] = charges.map((c) => ({
    chargeId: c.id, tenantId: c.tenant_id, tenantName: c.tenant, tenantTaxId: c.tax_id?.replace(/\D/g, "") || null, periodFrom: c.period, dueDate: c.due, open: c.open, currency: c.currency,
  }));
  const rates = new Map(charges.map((c) => [`${c.currency}|${c.period}`, c.rate]));
  const convert: Convert = (amount, from, to, date) => {
    if (from === to) return amount;
    const r = to === account.currency ? rates.get(`${from}|${date}`) : null;
    return r ? amount * r : Number.NaN;
  };
  const known = (await tx.execute<{ tenant_id: string; iban: string }>(sql`
    select distinct tenant_id, upper(replace(payer_iban, ' ', '')) as iban from payment where payer_iban is not null and deleted_at is null`)).rows;
  const knownIbans = new Map<string, Set<string>>();
  for (const k of known) knownIbans.set(k.tenant_id, new Set([...(knownIbans.get(k.tenant_id) ?? []), k.iban]));
  const rejected = new Set((await tx.execute<{ k: string }>(sql`
    select actual_id::text || '|' || expected_id::text as k from reconciliation_match
    where actual_type = 'bank_transaction' and status = 'rejected' and deleted_at is null`)).rows.map((r) => r.k));

  const waiting = transactions.filter((t) => t.amount > 0 && !t.ignored && !t.paymentId && (!opts.onlyTxId || t.id === opts.onlyTxId));
  const proposals: Proposal[] = proposeMatches({ transactions: waiting, openCharges, knownIbans, convert, rejected, onlyTenantId: opts.onlyTenantId });
  const tenants = [...new Map(openCharges.map((c) => [c.tenantId, c.tenantName])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  const chargeInfo = new Map(openCharges.map((c) => [c.chargeId, c]));
  return { account, transactions, waiting, proposals, tenants, chargeInfo };
}

/** "Sure" matches can be confirmed in bulk; the rest are shown one by one. */
export const SURE = 0.85;
export const formatIban = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();

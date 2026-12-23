import type { CompanyFacts } from "@trackr/domain/efactura";
import { today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { type Ctx, inOrg } from "@/lib/context";

export interface TenantListRow {
  id: string;
  name: string;
  kind: string;
  sector: string | null;
  credit_grade: number | null;
  leases: number;
  properties: string | null;
  rent_month: number;
  currency: string | null;
  balance: number;
  overdue: number;
  email: string | null;
  next_end: string | null;
  [key: string]: unknown;
}

/** Every tenant with its active leases, monthly rent, open balance and main email. */
export async function listTenants(ctx: Pick<Ctx, "orgId" | "userId">, q?: string) {
  const now = today();
  const like = q ? `%${q.replace(/[%_]/g, "")}%` : null;
  return inOrg(ctx, async (tx) => {
    const r = await tx.execute<TenantListRow>(sql`
      with lv as (
        select distinct on (v.lease_id) v.lease_id, v.id, v.end_date from lease_version v
        where v.deleted_at is null order by v.lease_id, v.version_no desc
      ),
      act as (
        select l.tenant_id, l.id as lease_id, lv.id as version_id, lv.end_date
        from lease l join lv on lv.lease_id = l.id
        where l.deleted_at is null and l.status = 'active'
      ),
      rent as (
        select a.tenant_id, sum(rs.amount_per_month)::float8 as rent, max(rs.currency) as currency
        from act a
        join lateral (select amount_per_month, currency from rent_step s where s.lease_version_id = a.version_id and s.deleted_at is null
                      and s.from_date <= ${now}::date order by s.from_date desc limit 1) rs on true
        group by a.tenant_id
      ),
      props as (
        select a.tenant_id, string_agg(distinct p.name, ', ' order by p.name) as names
        from act a join lease_unit lu on lu.lease_version_id = a.version_id and lu.deleted_at is null
        join unit u on u.id = lu.unit_id join property p on p.id = u.property_id
        group by a.tenant_id
      ),
      bal as (
        select l.tenant_id,
               sum(c.net_amount + c.vat_amount - coalesce(pa.paid, 0))::float8 as balance,
               sum(case when c.due_date < ${now}::date then c.net_amount + c.vat_amount - coalesce(pa.paid, 0) else 0 end)::float8 as overdue
        from charge c join lease l on l.id = c.lease_id
        left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
        where c.deleted_at is null and c.status = 'open' and c.period_from <= ${now}::date
          and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005
        group by l.tenant_id
      )
      select t.id, t.name, t.kind::text as kind, t.sector_code as sector, t.credit_grade,
             (select count(*)::int from act a where a.tenant_id = t.id) as leases,
             props.names as properties, coalesce(rent.rent, 0) as rent_month, rent.currency,
             coalesce(bal.balance, 0) as balance, coalesce(bal.overdue, 0) as overdue,
             (select c.email from contact c where c.tenant_id = t.id and c.deleted_at is null and c.email is not null
              order by c.is_primary desc, c.created_at limit 1) as email,
             (select min(a.end_date)::text from act a where a.tenant_id = t.id) as next_end
      from tenant t
      left join rent on rent.tenant_id = t.id
      left join props on props.tenant_id = t.id
      left join bal on bal.tenant_id = t.id
      where t.deleted_at is null and (${like}::text is null or t.name ilike ${like} or t.tax_id ilike ${like})
      order by coalesce(rent.rent, 0) desc, t.name
      limit 2000`);
    return r.rows;
  });
}

export interface TenantProfile {
  tenant: {
    id: string; name: string; kind: string; tax_id: string | null; sector: string | null; credit_grade: number | null; credit_grade_on: string | null;
    credit_source: string | null; address: string | null; language: "ro" | "en"; reminders: boolean; notes: string | null;
    parent_id: string | null; parent_name: string | null; created_at: string;
    anaf_profile: CompanyFacts | null; anaf_checked_on: string | null;
  };
  group: { id: string; name: string }[];
  contacts: { id: string; name: string; email: string | null; phone: string | null; role: string | null; is_primary: boolean; receives_reminders: boolean }[];
  leases: {
    id: string; reference: string | null; type: string; status: string; start_date: string | null; end_date: string; versions: number; changes: { at: string; reason: string; end: string }[];
    rent: number | null; currency: string; units: { id: string; code: string; property_id: string; property: string; area: number }[];
    stage: string | null; security: number; security_currency: string | null; payment_terms_days: number;
  }[];
  charges: { id: string; type: string; period: string; due: string; gross: number; paid: number; currency: string; status: string }[];
  payments: { id: string; received_on: string; amount: number; currency: string; reference: string | null; by_hand: boolean }[];
  messages: { id: string; kind: string; to_email: string; subject: string; status: string; error: string | null; sent_at: string; sent_via: string; amount: number | null; currency: string | null }[];
  notes: { id: string; noted_on: string; body: string; created_by: string | null }[];
  events: { at: string; kind: string; text: string; ref: string | null; amount?: number; currency?: string }[];
}

type Row<T> = T & Record<string, unknown>;

/** Everything recorded about one tenant, for its page. Null when the tenant is not in this organization. */
export async function tenantProfile(ctx: Pick<Ctx, "orgId" | "userId">, id: string): Promise<TenantProfile | null> {
  const now = today();
  return inOrg(ctx, async (tx) => {
    const t = await tx.execute<Row<TenantProfile["tenant"]>>(sql`
      select t.id, t.name, t.kind::text as kind, t.tax_id, t.sector_code as sector, t.credit_grade, t.credit_grade_on::text, t.credit_source,
             t.address, t.language, t.reminders, t.notes, t.parent_tenant_id as parent_id, p.name as parent_name, t.created_at::text,
             t.anaf_profile, t.anaf_checked_on::text
      from tenant t left join tenant p on p.id = t.parent_tenant_id and p.deleted_at is null
      where t.id = ${id}::uuid and t.deleted_at is null`);
    const tenant = t.rows[0];
    if (!tenant) return null;
    const rootId = tenant.parent_id ?? tenant.id;
    // One after another: a transaction runs one query at a time.
    const run = async <T extends unknown[]>(...qs: (() => Promise<unknown>)[]) => { const out: unknown[] = []; for (const q of qs) out.push(await q()); return out as T; };
    const [group, contacts, leases, charges, payments, messages, notes, audit] = await run<[
      { rows: Row<{ id: string; name: string }>[] },
      { rows: Row<TenantProfile["contacts"][number]>[] },
      { rows: Row<Omit<TenantProfile["leases"][number], "units"> & { units: TenantProfile["leases"][number]["units"] | null }>[] },
      { rows: Row<TenantProfile["charges"][number]>[] },
      { rows: Row<TenantProfile["payments"][number]>[] },
      { rows: Row<TenantProfile["messages"][number]>[] },
      { rows: Row<TenantProfile["notes"][number]>[] },
      { rows: Row<{ at: string; action: string; entity_type: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>[] },
    ]>(
      () => tx.execute<Row<{ id: string; name: string }>>(sql`
        select id, name from tenant where deleted_at is null and id <> ${id}::uuid
          and (parent_tenant_id = ${rootId}::uuid or id = ${rootId}::uuid) order by name`),
      () => tx.execute<Row<TenantProfile["contacts"][number]>>(sql`
        select id, name, email, phone, role, is_primary, receives_reminders from contact
        where tenant_id = ${id}::uuid and deleted_at is null order by is_primary desc, created_at`),
      () => tx.execute<Row<Omit<TenantProfile["leases"][number], "units"> & { units: TenantProfile["leases"][number]["units"] | null }>>(sql`
        with lv as (
          select distinct on (v.lease_id) v.lease_id, v.id from lease_version v
          where v.deleted_at is null order by v.lease_id, v.version_no desc
        )
        select l.id, l.reference, l.type::text as type, l.status::text as status, l.start_date::text, l.end_date::text, l.payment_terms_days,
               (select count(*)::int from lease_version v where v.lease_id = l.id and v.deleted_at is null) as versions,
               (select coalesce(json_agg(json_build_object('at', v.effective_from::text, 'reason', v.reason::text, 'end', v.end_date::text) order by v.version_no), '[]'::json) from lease_version v where v.lease_id = l.id and v.deleted_at is null and v.version_no > 1) as changes,
               rs.amount_per_month::float8 as rent, coalesce(rs.currency, l.contract_currency) as currency,
               (select json_agg(json_build_object('id', u.id, 'code', u.code, 'property_id', p.id, 'property', p.name, 'area', lu.area_sqm::float8) order by u.code)
                from lease_unit lu join unit u on u.id = lu.unit_id join property p on p.id = u.property_id
                where lu.lease_version_id = lv.id and lu.deleted_at is null) as units,
               (select a.stage from leasing_activity a where a.lease_id = l.id and a.kind = 'renewal' and a.deleted_at is null order by a.updated_on desc limit 1) as stage,
               coalesce((select sum(s.amount) from lease_security s where s.lease_id = l.id and s.deleted_at is null), 0)::float8 as security,
               (select max(s.currency) from lease_security s where s.lease_id = l.id and s.deleted_at is null) as security_currency
        from lease l join lv on lv.lease_id = l.id
        left join lateral (select amount_per_month, currency from rent_step s where s.lease_version_id = lv.id and s.deleted_at is null
                           order by (s.from_date <= ${now}::date) desc, s.from_date desc limit 1) rs on true
        where l.tenant_id = ${id}::uuid and l.deleted_at is null
        order by (l.status = 'active') desc, l.end_date desc`),
      () => tx.execute<Row<TenantProfile["charges"][number]>>(sql`
        select c.id, c.type::text as type, to_char(c.period_from, 'YYYY-MM') as period, c.due_date::text as due, c.currency, c.status,
               (c.net_amount + c.vat_amount)::float8 as gross, coalesce(pa.paid, 0)::float8 as paid
        from charge c join lease l on l.id = c.lease_id
        left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by charge_id) pa on pa.charge_id = c.id
        where l.tenant_id = ${id}::uuid and c.deleted_at is null and c.period_from <= ${now}::date
          and c.period_from >= (${now}::date - interval '24 months')
        order by c.due_date desc, c.type limit 400`),
      () => tx.execute<Row<TenantProfile["payments"][number]>>(sql`
        select id, received_on::text, amount::float8, currency, reference, (source = 'manual' and bank_transaction_id is null) as by_hand from payment
        where tenant_id = ${id}::uuid and deleted_at is null order by received_on desc limit 200`),
      () => tx.execute<Row<TenantProfile["messages"][number]>>(sql`
        select id, kind, to_email, subject, status, error, sent_at::text, sent_via, amount::float8, currency from tenant_message
        where tenant_id = ${id}::uuid and deleted_at is null order by sent_at desc limit 200`),
      () => tx.execute<Row<TenantProfile["notes"][number]>>(sql`
        select n.id, n.noted_on::text, n.body, u.name as created_by from tenant_note n left join app_user u on u.id = n.created_by
        where n.tenant_id = ${id}::uuid and n.deleted_at is null order by n.noted_on desc, n.created_at desc limit 200`),
      () => tx.execute<Row<{ at: string; action: string; entity_type: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>>(sql`
        select at::text, action, entity_type, before, after from audit_log
        where (entity_type = 'tenant' and entity_id = ${id}::uuid)
           or (entity_type = 'contact' and entity_id in (select id from contact where tenant_id = ${id}::uuid))
        order by at desc limit 100`),
    );
    const L = leases.rows.map((l) => ({ ...l, units: l.units ?? [] }));
    const events: TenantProfile["events"] = [];
    for (const l of L) {
      const where = l.units.map((u) => `${u.property} ${u.code}`).join(", ");
      if (l.start_date) events.push({ at: l.start_date, kind: "lease_start", text: where, ref: l.id });
      for (const v of l.changes) events.push({ at: v.at, kind: v.reason === "extension" ? "lease_extended" : "lease_changed", text: `${where}${v.reason === "extension" ? `|${v.end}` : ""}`, ref: l.id });
      if (l.status !== "active" || l.end_date <= now) events.push({ at: l.end_date, kind: "lease_end", text: where, ref: l.id });
    }
    for (const p of payments.rows) events.push({ at: p.received_on, kind: "payment", text: p.reference ?? "", ref: p.id, amount: p.amount, currency: p.currency });
    for (const m of messages.rows) events.push({ at: m.sent_at.slice(0, 10), kind: m.status === "sent" ? "message" : "message_failed", text: `${m.subject} (${m.to_email})`, ref: m.id });
    for (const n of notes.rows) events.push({ at: n.noted_on, kind: "note", text: n.body, ref: n.id });
    for (const a of audit.rows) {
      if (a.action === "insert" && a.entity_type === "tenant") { events.push({ at: a.at.slice(0, 10), kind: "created", text: "", ref: null }); continue; }
      if (a.action === "anonymise") continue;
      const before = a.before ?? {};
      const after = a.after ?? {};
      if (a.entity_type === "tenant" && before.credit_grade !== after.credit_grade && after.credit_grade != null) {
        events.push({ at: a.at.slice(0, 10), kind: "grade", text: String(after.credit_grade), ref: null });
      } else if (a.entity_type === "contact" && a.action === "insert") {
        events.push({ at: a.at.slice(0, 10), kind: "contact_added", text: String(after.name ?? ""), ref: null });
      }
    }
    events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return { tenant, group: group.rows, contacts: contacts.rows, leases: L, charges: charges.rows, payments: payments.rows, messages: messages.rows, notes: notes.rows, events: events.slice(0, 300) };
  });
}

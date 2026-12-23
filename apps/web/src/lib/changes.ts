import { today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { type Ctx, inOrg } from "./context";
import { date, money } from "./format";
import { sayer } from "./i18n";

export interface Change { key: string; text: string; href: string; tone?: "good" | "warn" }

/** "at.previous", written by the browser (components/visit-mark.tsx): when this person last looked, and the time before that. */
export const VISIT_COOKIE = "trackr_visit";

/**
 * What happened since the person last opened the overview: money in, new late rent, leases signed
 * or ended, new decisions, loan payments. Facts from the records only; nothing happened, nothing shown.
 */
export async function changesSince(ctx: Ctx): Promise<{ since: string; first: boolean; list: Change[] }> {
  const raw = (await cookies()).get(VISIT_COOKIE)?.value ?? "";
  const [last, before] = raw.split(".").map(Number);
  // The browser moves the mark after this page is sent, so a visit that starts now is worked out the same way here.
  const prev = last && Date.now() - last > 6 * 3_600_000 ? last : (before ?? 0);
  const oldest = Date.now() - 60 * 86_400_000;
  const first = !Number.isFinite(prev) || prev <= 0;
  const at = new Date(first ? Date.now() - 7 * 86_400_000 : Math.max(prev, oldest));
  const iso = at.toISOString();
  const day = iso.slice(0, 10);
  const now = today();
  const L = ctx.locale;
  const say = sayer(L);
  const cur = ctx.currency;
  const r = await inOrg(ctx, async (tx) => (await tx.execute<{
    pay_n: number; pay_sum: number; late_n: number; late_sum: number; new_leases: number; ended: number; findings: number; loan_sum: number; [k: string]: unknown;
  }>(sql`
    select
      (select count(*)::int from payment where deleted_at is null and created_at > ${iso}::timestamptz and received_on >= ${day}::date - 35) as pay_n,
      (select coalesce(sum(app.convert(amount, currency, ${cur}, received_on)), 0)::float8 from payment where deleted_at is null and created_at > ${iso}::timestamptz and received_on >= ${day}::date - 35) as pay_sum,
      late.n as late_n, late.total as late_sum,
      (select count(*)::int from lease where deleted_at is null and status = 'active' and created_at > ${iso}::timestamptz and start_date >= ${day}::date - 60) as new_leases,
      (select count(*)::int from lease where deleted_at is null and end_date >= ${day}::date and end_date < ${now}::date) as ended,
      (select count(*)::int from insight_finding where status = 'open' and first_seen > ${day}::date) as findings,
      (select coalesce(sum(app.convert(s.principal + s.interest, l.currency, ${cur}, s.date)), 0)::float8 from loan_schedule_line s join loan l on l.id = s.loan_id
        where s.deleted_at is null and l.deleted_at is null and s.kind = 'scheduled' and s.date > ${day}::date and s.date <= ${now}::date) as loan_sum
    from (select count(distinct l.tenant_id)::int as n, coalesce(sum(app.convert(c.net_amount + c.vat_amount - coalesce(pa.paid, 0), c.currency, ${cur}, ${now}::date)), 0)::float8 as total
      from charge c join lease l on l.id = c.lease_id
      left join (select charge_id, sum(amount) as paid from payment_allocation where deleted_at is null group by 1) pa on pa.charge_id = c.id
      where c.deleted_at is null and c.status = 'open' and c.due_date >= ${day}::date and c.due_date < ${now}::date and c.net_amount + c.vat_amount - coalesce(pa.paid, 0) > 0.005) late`)).rows[0]!);
  const M = (v: number) => money(v, cur, L);
  const list: Change[] = [];
  if (r.pay_n) list.push({ key: "pay", tone: "good", href: "/bank", text: say(`${r.pay_n} ${r.pay_n === 1 ? "payment" : "payments"} received, ${M(r.pay_sum)}`, `${r.pay_n} ${r.pay_n === 1 ? "plată primită" : "plăți primite"}, ${M(r.pay_sum)}`) });
  if (r.late_n) list.push({ key: "late", tone: "warn", href: "/collections", text: say(`${r.late_n} ${r.late_n === 1 ? "tenant" : "tenants"} newly late, ${M(r.late_sum)}`, `${r.late_n} ${r.late_n === 1 ? "chiriaș cu restanță nouă" : "chiriași cu restanțe noi"}, ${M(r.late_sum)}`) });
  if (r.new_leases) list.push({ key: "new", tone: "good", href: "/tenants", text: say(`${r.new_leases} ${r.new_leases === 1 ? "lease" : "leases"} added`, `${r.new_leases} ${r.new_leases === 1 ? "contract adăugat" : "contracte adăugate"}`) });
  if (r.ended) list.push({ key: "ended", href: "/properties", text: say(`${r.ended} ${r.ended === 1 ? "lease" : "leases"} ended`, `${r.ended} ${r.ended === 1 ? "contract încheiat" : "contracte încheiate"}`) });
  if (r.loan_sum > 0) list.push({ key: "loan", href: "/debt", text: say(`${M(r.loan_sum)} due to banks`, `${M(r.loan_sum)} scadente la bănci`) });
  if (r.findings && !first) list.push({ key: "find", href: "/insights", text: say(`${r.findings} new ${r.findings === 1 ? "item" : "items"} to decide`, `${r.findings} ${r.findings === 1 ? "subiect nou" : "subiecte noi"} de decis`) });
  return { since: date(day, L), first, list };
}

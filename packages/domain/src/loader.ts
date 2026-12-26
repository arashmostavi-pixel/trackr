/**
 * Loads one organization's data for one as-of date into a Dataset.
 * A fixed number of aggregate queries, whatever the portfolio size; everything
 * after this point is pure computation. Must be called inside `withOrg`.
 */
import { sql } from "drizzle-orm";
import { mergeRiskSettings } from "./risk-settings";
import type { Tx } from "@trackr/db";
import { addDays, addMonths, daysBetween, monthEnd, monthKey, monthStart } from "./dates";
import { allInRate } from "./loan-schedule";
import type {
  BudgetRow,
  CapexRow,
  Dataset,
  LeaseRow,
  LoanRow,
  MonthlyBilling,
  MonthlyExpense,
  MonthlyIncome,
  OpenCharge,
  PnlLine,
  PropertyRow,
  PropertyRisk,
  TenantPayStat,
  UnitRow,
} from "./types";

const HISTORY_MONTHS = 36;

async function rows<T>(tx: Tx, q: ReturnType<typeof sql>): Promise<T[]> {
  const r = await tx.execute(q);
  return r.rows as T[];
}

const CHARGE_LINE: Record<string, PnlLine> = {
  rent: "rental_income",
  service_charge: "service_charge_income",
  utilities: "service_charge_income",
  parking: "rental_income",
  penalty: "other_income",
  other: "other_income",
};

export async function loadDataset(tx: Tx, asOf: string): Promise<Dataset> {
  const org = await rows<{ cur: string; rs: unknown }>(tx, sql`select reporting_currency cur, risk_settings rs from organization limit 1`);
  const cur = org[0]?.cur ?? "EUR";
  const pay = await rows<{ has: boolean }>(tx, sql`select exists(select 1 from payment where deleted_at is null) as has`);
  const tracksPayments = pay[0]?.has ?? false;
  const from = addMonths(monthStart(asOf), -HISTORY_MONTHS);
  const to = monthEnd(addMonths(asOf, 12));

  const properties = (
    await rows<{
      id: string; name: string; type: string; status: string; city: string | null;
      cost: number | null; value: number | null; vdate: string | null; capex: number; cap_rate: number | null; year_built: number | null;
      epc: string | null; energy: number | null; seismic: string | null; flood: boolean | null; insured: number | null; ins_end: string | null; fire: boolean | null;
    }>(tx, sql`
      select p.id, p.name, p.type::text, p.status, p.city, v.cap_rate::float8 as cap_rate, p.year_built,
             p.epc_class as epc, p.energy_kwh_sqm_year::float8 as energy, p.seismic_class as seismic, p.flood_zone as flood,
             app.convert(p.sum_insured, coalesce(p.sum_insured_currency, ${cur}), ${cur}, ${asOf}::date)::float8 as insured,
             p.insurance_ends_on::text as ins_end, p.fire_safety_permit as fire,
             app.convert(p.acquisition_cost, coalesce(p.acquisition_currency, ${cur}), ${cur}, ${asOf}::date)::float8 as cost,
             app.convert(v.value, v.currency, ${cur}, ${asOf}::date)::float8 as value,
             v.valuation_date::text as vdate,
             coalesce((select sum(app.convert(e.net_amount, e.currency, ${cur}, e.invoice_date))
                       from expense e
                       where e.property_id = p.id and e.nature = 'capex'
                         and e.invoice_date <= ${asOf}::date and e.deleted_at is null), 0)::float8 as capex
      from property p
      left join lateral (
        select value, currency, valuation_date, cap_rate from valuation v
        where v.property_id = p.id and v.valuation_date <= ${asOf}::date and v.deleted_at is null
        order by v.valuation_date desc limit 1) v on true
      where p.deleted_at is null
      order by p.name`)
  ).map<PropertyRow>((p) => {
    const totalCost = p.cost == null ? null : p.cost + p.capex;
    return {
      id: p.id, name: p.name, type: p.type, status: p.status, city: p.city,
      value: p.value ?? totalCost, valueDate: p.vdate, valueIsFallback: p.value == null && totalCost != null, totalCost,
      capRate: p.cap_rate, yearBuilt: p.year_built,
      risk: {
        epc: (p.epc as PropertyRisk["epc"]) ?? null, energyKwhSqmYear: p.energy, seismic: (p.seismic as PropertyRisk["seismic"]) ?? null,
        floodZone: p.flood, sumInsured: p.insured, insuranceEndsOn: p.ins_end, fireSafetyPermit: p.fire,
      },
    };
  });

  const units = (
    await rows<{
      id: string; property_id: string; floor_id: string; level: number; label: string; code: string;
      use_type: string; lettable: boolean; position_index: number; gla: number; erv: number | null; last_let: string | null;
    }>(tx, sql`
      select u.id, u.property_id, u.floor_id, f.level, f.label, u.code, u.use_type::text, u.lettable, u.position_index,
             coalesce(ua.gla_sqm, 0)::float8 as gla,
             (select app.convert(mr.erv_per_sqm_month, mr.currency, ${cur}, ${asOf}::date)::float8 from market_rent mr
               where mr.property_id = u.property_id and mr.valid_from <= ${asOf}::date and mr.deleted_at is null
                 and (mr.unit_id = u.id or (mr.unit_id is null and (mr.use_type is null or mr.use_type = u.use_type::text)))
               order by (mr.unit_id is not null) desc, (mr.use_type is not null) desc, mr.valid_from desc limit 1) as erv,
             (select max(lu.to_date)::text from lease_unit lu
               where lu.unit_id = u.id and lu.to_date < ${asOf}::date and lu.deleted_at is null) as last_let
      from unit u
      join floor f on f.id = u.floor_id
      left join lateral (
        select gla_sqm from unit_area a
        where a.unit_id = u.id and a.valid_from <= ${asOf}::date
          and (a.valid_to is null or a.valid_to >= ${asOf}::date) and a.deleted_at is null
        order by a.valid_from desc limit 1) ua on true
      where u.deleted_at is null
      order by f.level, u.position_index, u.code`)
  ).map<UnitRow>((u) => ({
    id: u.id, propertyId: u.property_id, floorId: u.floor_id, floorLevel: u.level, floorLabel: u.label, code: u.code,
    useType: u.use_type, lettable: u.lettable, positionIndex: u.position_index, gla: u.gla, ervPerSqm: u.erv,
    vacantSince: u.last_let ? addDays(u.last_let, 1) : null,
  }));

  const leases = (
    await rows<{
      lease_id: string; reference: string | null; unit_id: string; property_id: string; tenant_id: string; tenant_name: string;
      grp: string; kind: string; sector_code: string | null; type: string; start_date: string | null; end_date: string;
      area: number; share: number; passing: number | null; contracted: number | null; sc: number | null;
      break_date: string | null; stage: string | null; ccy: string; grade: number | null; security: number | null;
    }>(tx, sql`
      select l.id as lease_id, l.reference, lu.unit_id, u.property_id, l.tenant_id, t.name as tenant_name,
             coalesce(t.parent_tenant_id, t.id) as grp, t.kind::text, t.sector_code, l.type::text, coalesce(t.credit_grade, (select pt.credit_grade from tenant pt where pt.id = t.parent_tenant_id and pt.deleted_at is null)) as grade,
             (select sum(app.convert(ls.amount, ls.currency, ${cur}, ${asOf}::date)) from lease_security ls
               where ls.lease_id = l.id and ls.deleted_at is null
                 and (ls.expires_on is null or ls.expires_on >= ${asOf}::date))::float8 as security,
             l.start_date::text, l.end_date::text, lu.area_sqm::float8 as area, l.contract_currency as ccy,
             (lu.area_sqm / nullif(sum(lu.area_sqm) over (partition by lu.lease_version_id), 0))::float8 as share,
             (select rs.amount_per_month from rent_step rs
               where rs.lease_version_id = lu.lease_version_id and rs.from_date <= ${asOf}::date
                 and (rs.to_date is null or rs.to_date >= ${asOf}::date) and rs.deleted_at is null
               order by rs.from_date desc limit 1)::float8 as passing,
             (select rs.amount_per_month from rent_step rs
               where rs.lease_version_id = lu.lease_version_id and rs.kind <> 'rent_free'
                 and (rs.to_date is null or rs.to_date >= ${asOf}::date) and rs.deleted_at is null
               order by rs.from_date asc limit 1)::float8 as contracted,
             (select sct.amount_per_month from service_charge_term sct
               where sct.lease_version_id = lu.lease_version_id and sct.deleted_at is null limit 1)::float8 as sc,
             (select min(o.exercise_date)::text from lease_option o
               join lease_version lv on lv.id = o.lease_version_id
               where lv.lease_id = l.id and o.kind = 'break' and o.party in ('tenant', 'mutual')
                 and o.status = 'open' and o.exercise_date > ${asOf}::date and o.deleted_at is null) as break_date,
             (select a.stage from leasing_activity a
               where a.lease_id = l.id and a.deleted_at is null order by a.updated_on desc limit 1) as stage
      from lease_unit lu
      join lease_version v on v.id = lu.lease_version_id
      join lease l on l.id = v.lease_id
      join unit u on u.id = lu.unit_id
      join tenant t on t.id = l.tenant_id
      where lu.from_date <= ${asOf}::date and lu.to_date >= ${asOf}::date
        and lu.deleted_at is null and l.deleted_at is null and l.status <> 'draft'`)
  );
  const fx = new Map<string, number>();
  for (const c of new Set(leases.map((l) => l.ccy))) {
    if (c === cur) fx.set(c, 1);
    else {
      const r = await rows<{ f: number }>(tx, sql`select app.convert(1, ${c}, ${cur}, ${asOf}::date)::float8 as f`);
      fx.set(c, r[0]?.f ?? 1);
    }
  }
  const leaseRows = leases.map<LeaseRow>((l) => {
    const k = (fx.get(l.ccy) ?? 1) * (l.share ?? 1);
    return {
      leaseId: l.lease_id, reference: l.reference, unitId: l.unit_id, propertyId: l.property_id, tenantId: l.tenant_id,
      tenantName: l.tenant_name, tenantGroupId: l.grp, sector: l.kind === "natural_person" ? "RES" : l.sector_code,
      leaseType: l.type, start: l.start_date, end: l.end_date, breakDate: l.break_date, area: l.area,
      passingRent: (l.passing ?? 0) * k, contractedRent: (l.contracted ?? l.passing ?? 0) * k,
      serviceCharge: (l.sc ?? 0) * k, renewalStage: l.stage,
      contractCurrency: l.ccy, tenantKind: l.kind, creditGrade: l.grade, security: (l.security ?? 0) * (l.share ?? 1),
    };
  });

  // Charges with their property and the cash allocated to them by the as-of date.
  // A charge is due when its invoice says, but only from the day that invoice was really issued: a report
  // for a past day must not change because an invoice was issued, or reversed, after it.
  const ch = sql`
    with inv as (
      select distinct on (x.charge_id) x.charge_id, i.due_date
      from einvoice i cross join lateral unnest(i.charge_ids) x(charge_id)
      where i.deleted_at is null and i.kind = 'invoice' and i.number is not null and i.status <> 'cancelled'
        and i.due_date is not null and greatest(i.issue_date, i.issued_on) <= ${asOf}::date
        and not exists (select 1 from einvoice st where st.corrects_id = i.id and st.number is not null and st.status <> 'cancelled'
          and st.deleted_at is null and greatest(st.issue_date, st.issued_on) <= ${asOf}::date)
      order by x.charge_id, i.issue_date desc
    ), home as (
      -- the building of a lease, for charges that name no unit
      select distinct on (lv.lease_id) lv.lease_id, u2.property_id
      from lease_version lv join lease_unit lu on lu.lease_version_id = lv.id join unit u2 on u2.id = lu.unit_id
      order by lv.lease_id, lv.version_no, lu.id
    ), ch as materialized (
      select c.id, c.lease_id, c.type::text as type, c.period_from, coalesce(inv.due_date, c.lease_due_date, c.due_date) as due_date, l.tenant_id,
             app.convert(c.net_amount, c.currency, ${cur}, c.period_from)::float8 as net,
             app.convert(c.net_amount + c.vat_amount, c.currency, ${cur}, c.period_from)::float8 as gross,
             coalesce(u.property_id, home.property_id) as property_id,
             coalesce(app.convert(pa.paid, c.currency, ${cur}, c.period_from), 0)::float8 as paid,
             pa.last_paid
      from charge c
      join lease l on l.id = c.lease_id
      left join inv on inv.charge_id = c.id
      left join unit u on u.id = c.unit_id
      left join home on home.lease_id = c.lease_id
      left join (
        select a.charge_id, sum(a.amount) as paid, max(p.received_on) as last_paid
        from payment_allocation a join payment p on p.id = a.payment_id
        where p.received_on <= ${asOf}::date and a.deleted_at is null and p.deleted_at is null
        group by a.charge_id) pa on pa.charge_id = c.id
      where c.deleted_at is null and c.status = 'open'
        and c.period_from >= ${from}::date and c.period_from <= ${asOf}::date
    )`;

  // The charge list is built once and summed four ways in the same query. It reads whole tables, and
  // right after an import, before Postgres has statistics, it would join them row by row for seconds:
  // hash joins are asked for instead. That makes the plan look costly, so compiling it is off too.
  await tx.execute(sql`select set_config('enable_nestloop', 'off', true), set_config('jit', 'off', true)`);
  const [charges] = await rows<{
    income: { property_id: string; m: string; type: string; amount: number }[];
    billing: { property_id: string; m: string; billed: number; collected: number }[];
    open: { id: string; lease_id: string; property_id: string; tenant_id: string; due: string; gross: number; paid: number }[];
    stats: { tenant_id: string; property_id: string; m: string; avg_days: number | null; paid_n: number; unpaid_n: number }[];
  }>(tx, sql`${ch}
    select
      (select coalesce(json_agg(q), '[]'::json) from (
        select property_id, to_char(period_from, 'YYYY-MM') as m, type, sum(net)::float8 as amount
      from ch where property_id is not null group by 1, 2, 3) q) as income,
      (select coalesce(json_agg(q), '[]'::json) from (
        select property_id, to_char(due_date, 'YYYY-MM') as m, sum(gross)::float8 as billed, sum(least(paid, gross))::float8 as collected
      from ch where property_id is not null and due_date <= ${asOf}::date group by 1, 2) q) as billing,
      (select coalesce(json_agg(q), '[]'::json) from (
        select id, lease_id, property_id, tenant_id, due_date::text as due, gross, paid
      from ch where property_id is not null and due_date < ${asOf}::date and paid < gross - 0.005) q) as open,
      (select coalesce(json_agg(q), '[]'::json) from (
        select tenant_id, min(property_id::text) as property_id, to_char(due_date, 'YYYY-MM') as m,
             avg(case when paid >= gross - 0.005 then (last_paid - due_date) end)::float8 as avg_days,
             count(*) filter (where paid >= gross - 0.005)::int as paid_n,
             count(*) filter (where paid < gross - 0.005)::int as unpaid_n
      from ch where property_id is not null and due_date < ${asOf}::date and due_date >= ${addMonths(asOf, -13)}::date
      group by tenant_id, 3) q) as stats`);
  await tx.execute(sql`select set_config('enable_nestloop', 'on', true), set_config('jit', 'on', true)`);

  const income = charges!.income.map<MonthlyIncome>((r) => ({ propertyId: r.property_id, month: r.m, line: CHARGE_LINE[r.type] ?? "other_income", amount: r.amount }));

  const billing = charges!.billing.map<MonthlyBilling>((r) => ({ propertyId: r.property_id, month: r.m, billed: r.billed, collected: r.collected }));

  const openCharges = charges!.open.map<OpenCharge>((r) => ({ chargeId: r.id, leaseId: r.lease_id, propertyId: r.property_id, tenantId: r.tenant_id, dueDate: r.due, gross: r.gross, paid: r.paid }));

  const payStats = charges!.stats.map<TenantPayStat>((r) => ({ tenantId: r.tenant_id, propertyId: r.property_id, month: r.m, avgDaysToPay: r.avg_days, paidCount: r.paid_n, unpaidCount: r.unpaid_n }));

  // Expenses are accrued over their service period: an annual invoice is spread across 12 months.
  const expenseRows = await rows<{ property_id: string; line: PnlLine; recoverable: boolean; sf: string; st: string; net: number }>(tx, sql`
    select e.property_id, ec.pnl_line as line, e.recoverable, e.service_from::text as sf, e.service_to::text as st,
           app.convert(e.net_amount, e.currency, ${cur}, e.invoice_date)::float8 as net
    from expense e join expense_category ec on ec.id = e.category_id
    where e.deleted_at is null and e.nature = 'opex'
      and e.service_to >= ${from}::date and e.service_from <= ${to}::date`);
  const expMap = new Map<string, MonthlyExpense>();
  for (const e of expenseRows) {
    const totalDays = daysBetween(e.sf, e.st) + 1;
    for (let m = monthStart(e.sf); m <= e.st; m = addMonths(m, 1)) {
      const a = m > e.sf ? m : e.sf;
      const b = monthEnd(m) < e.st ? monthEnd(m) : e.st;
      const days = daysBetween(a, b) + 1;
      if (days <= 0) continue;
      const key = `${e.property_id}|${monthKey(m)}|${e.line}|${e.recoverable}`;
      const cur2 = expMap.get(key) ?? { propertyId: e.property_id, month: monthKey(m), line: e.line, amount: 0, recoverable: e.recoverable };
      cur2.amount += (e.net * days) / totalDays;
      expMap.set(key, cur2);
    }
  }

  const budgets = (
    await rows<{ property_id: string; year: number; month: number; line: PnlLine; amount: number }>(tx, sql`
      select b.property_id, b.year, bl.month, bl.pnl_line as line,
             app.convert(bl.amount, bl.currency, ${cur}, make_date(b.year, bl.month, 1))::float8 as amount
      from budget b join budget_line bl on bl.budget_id = b.id
      where b.status = 'approved' and b.deleted_at is null and bl.deleted_at is null
        and b.version = (select max(b2.version) from budget b2
                         where b2.property_id = b.property_id and b2.year = b.year
                           and b2.status = 'approved' and b2.deleted_at is null)`)
  ).map<BudgetRow>((r) => ({ propertyId: r.property_id, month: `${r.year}-${String(r.month).padStart(2, "0")}`, line: r.line, amount: r.amount }));

  const loanRows = await rows<{
    id: string; name: string; lender: string; maturity: string; facility: number; ccy: string; rate_type: "fixed" | "floating";
    fixed: number | null; margin: number | null; base: number | null; hedged: number | null; hedge_kind: "swap" | "cap" | "none" | null; hedge_end: string | null; amort: string;
  }>(tx, sql`
    select id, name, lender, maturity_date::text as maturity, currency as ccy, rate_type, fixed_rate_pct::float8 as fixed,
           margin_pct::float8 as margin, base_rate_pct::float8 as base, hedged_pct::float8 as hedged, hedge_kind,
           hedge_ends_on::text as hedge_end, amortisation_type as amort,
           app.convert(facility_amount, currency, ${cur}, ${asOf}::date)::float8 as facility
    from loan where deleted_at is null order by name`);
  const loanProps = await rows<{ loan_id: string; property_id: string }>(tx, sql`select loan_id, property_id from loan_property where deleted_at is null`);
  const schedule = await rows<{ loan_id: string; date: string; principal: number; interest: number; balance: number }>(tx, sql`
    select s.loan_id, s.date::text as date,
           app.convert(s.principal, l.currency, ${cur}, ${asOf}::date)::float8 as principal,
           app.convert(s.interest, l.currency, ${cur}, ${asOf}::date)::float8 as interest,
           app.convert(s.closing_balance, l.currency, ${cur}, ${asOf}::date)::float8 as balance
    from loan_schedule_line s join loan l on l.id = s.loan_id
    where s.kind = 'scheduled' and s.deleted_at is null order by s.date`);
  const covenants = await rows<{ id: string; loan_id: string; kind: string; operator: "max" | "min"; threshold: number }>(tx, sql`
    select id, loan_id, kind, operator, threshold::float8 as threshold from loan_covenant where deleted_at is null`);
  const loans = loanRows.map<LoanRow>((l) => ({
    id: l.id, name: l.name, lender: l.lender, maturity: l.maturity, facility: l.facility,
    propertyIds: loanProps.filter((p) => p.loan_id === l.id).map((p) => p.property_id),
    schedule: schedule.filter((s) => s.loan_id === l.id).map(({ date, principal, interest, balance }) => ({ date, principal, interest, balance })),
    covenants: covenants.filter((c) => c.loan_id === l.id).map(({ id, kind, operator, threshold }) => ({ id, kind, operator, threshold })),
    currency: l.ccy, rateType: l.rate_type, amortisation: l.amort,
    rate: (() => { const r = allInRate({ rateType: l.rate_type, fixedRatePct: l.fixed, marginPct: l.margin, baseRatePct: l.base }); return r == null ? null : r / 100; })(),
    hedgedShare: l.rate_type === "fixed" ? 1 : l.hedged == null ? null : l.hedged / 100,
    hedgeKind: l.hedge_kind, hedgeEndsOn: l.hedge_end,
  }));

  const capex = (
    await rows<{ property_id: string; m: string; amount: number }>(tx, sql`
      select property_id, to_char(planned_month, 'YYYY-MM') as m,
             sum(app.convert(amount, currency, ${cur}, ${asOf}::date))::float8 as amount
      from capex_plan
      where deleted_at is null and status in ('planned', 'committed')
        and planned_month > ${asOf}::date and planned_month <= ${to}::date
      group by 1, 2`)
  ).map<CapexRow>((r) => ({ propertyId: r.property_id, month: r.m, amount: r.amount }));

  return {
    asOf, currency: cur, riskSettings: mergeRiskSettings(org[0]?.rs ?? null), tracksPayments, properties, units, leases: leaseRows,
    openCharges: tracksPayments ? openCharges : [], income, expenses: [...expMap.values()],
    billing, payStats: tracksPayments ? payStats : [], budgets, loans, capex,
  };
}

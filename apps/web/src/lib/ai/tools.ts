/**
 * What Ask Trackr can read. Every tool runs Trackr's own functions for the asking user's
 * organization (row-level security applies) and returns figures with their units spelled out:
 * money as whole numbers in `currency`, shares as "12.3%", cover ratios as "1.85x". Each entity
 * carries a `link` to its page in the app, which answers may use.
 */
import { SURE } from "@trackr/domain";
import { schema } from "@trackr/db";
import {
  actionPlan,
  addMonths,
  computeDashboard,
  dataChecks,
  dataCompleteness,
  groupFindings,
  type Dataset,
  debtAnalysis,
  DEFAULT_LIQUIDITY,
  liquidityForecast,
  mergeShock,
  NO_SHOCK,
  performanceAttribution,
  pnlSeries,
  portfolioOptimization,
  RISK_TAB_INDICATORS,
  riskFactors,
  riskProfile,
  RULES,
  runInsights,
  runScenario,
  SCENARIO_PRESETS,
  thresholdOf,
  today,
  unitViews,
} from "@trackr/domain";
import { checkText } from "@/lib/data-checks";
import { isNull } from "drizzle-orm";
import { liquiditySettings } from "@/lib/analysis";
import { type Ctx, inOrg } from "@/lib/context";
import { getDataset, getRuleConfigs } from "@/lib/data";
import { loadLoans } from "@/lib/debt";
import { describeFinding } from "@/lib/findings";
import { getRiskSettings } from "@/lib/risk-store";
import { listTenants, tenantProfile } from "@/lib/tenants";
import { int, pctS, TenantMask, xS, yrs } from "./mask";

type Json = Record<string, unknown>;

export interface ToolEnv { ctx: Ctx; ds: Dataset; mask: TenantMask; asOf: string }

export async function toolEnv(ctx: Ctx, maskOn: boolean): Promise<ToolEnv> {
  const asOf = today();
  const ds = await getDataset(ctx.orgId, ctx.userId, asOf);
  const tenants = await inOrg(ctx, (tx) => tx.select({ id: schema.tenant.id, name: schema.tenant.name }).from(schema.tenant).where(isNull(schema.tenant.deletedAt)));
  return { ctx, ds, mask: new TenantMask(maskOn, tenants), asOf };
}

const scopeInput = { property: { type: "string", description: "Property name, or part of it. Leave out for the whole portfolio." } };

export const TOOLS = [
  { name: "portfolio_summary", description: "Headline figures for the portfolio or one property: value, NOI, rent, occupancy, lease length, collection, arrears, debt, LTV, ICR, DSCR, yields.", input_schema: { type: "object", properties: scopeInput } },
  { name: "property_detail", description: "One property in depth: figures against the portfolio, units (let, empty, expiring), largest tenants, leases ending in 24 months, loans, risks flagged and the last 12 months of income and costs.", input_schema: { type: "object", properties: { property: { type: "string" } }, required: ["property"] } },
  { name: "monthly_pnl", description: "Income, costs and NOI month by month, with budget NOI where there is a budget. Up to 36 months back.", input_schema: { type: "object", properties: { months: { type: "number", description: "1 to 36, default 12." }, ...scopeInput } } },
  { name: "find", description: "Finds properties, units, tenants and loans by name or code and returns their links.", input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "tenants", description: "Tenants by rent: rent a month, balance, overdue, next lease end, credit grade, whether they have an email for reminders.", input_schema: { type: "object", properties: { search: { type: "string" }, limit: { type: "number", description: "At most 60." }, sort: { type: "string", enum: ["rent", "overdue", "lease_end"] } } } },
  { name: "tenant_detail", description: "One tenant: leases, unpaid charges, last payments, emails sent and recent notes.", input_schema: { type: "object", properties: { tenant: { type: "string", description: "Name or label." } }, required: ["tenant"] } },
  { name: "arrears", description: "Unpaid rent by tenant with ageing (0-30, 31-60, 61-90, over 90 days late) and the collection rate.", input_schema: { type: "object", properties: scopeInput } },
  { name: "lease_events", description: "Leases ending or breakable within a number of months, with rent, renewal stage and chance of staying.", input_schema: { type: "object", properties: { months: { type: "number", description: "1 to 60, default 12." }, ...scopeInput } } },
  { name: "vacant_units", description: "Empty units with area, market rent and how long they have been empty.", input_schema: { type: "object", properties: scopeInput } },
  { name: "insights", description: "Trackr's recommendations as the to-do list shows them: findings bundled by rule and property, each group with a deadline band (this month, this quarter, no deadline) and the reason, ranked by deadline then money a year.", input_schema: { type: "object", properties: scopeInput } },
  { name: "efactura", description: "RO e-Factura status: invoices to tenants by status (draft, issued but not at ANAF, at ANAF, accepted, rejected), deadlines at ANAF (5 working days from the invoice date) and ANAF's reasons for rejections, plus supplier invoices received through SPV and not yet booked.", input_schema: { type: "object", properties: {} } },
  { name: "bank", description: "Bank reconciliation: how many receipts and payments wait for a decision, how many of them have a sure match, balances from the live bank feed, and issued invoices tenants have not paid, with due dates.", input_schema: { type: "object", properties: {} } },
  { name: "data_checks", description: "Gaps and stale inputs behind the figures: old or missing valuations, months without recorded costs, missing budgets, units without market rent. Use before trusting value, yield, LTV or NOI for a property.", input_schema: { type: "object", properties: scopeInput } },
  { name: "risk_overview", description: "The Risks tab: each signal with value, target or limit and state; expected rent loss over 12 months; action plan items due now.", input_schema: { type: "object", properties: scopeInput } },
  { name: "loans", description: "Every loan: balance, rate, next payment, the next 12 months due, maturity, hedging and covenant tests with headroom and distance to breach.", input_schema: { type: "object", properties: scopeInput } },
  { name: "scenario", description: "Applies a stress scenario. Use a preset (moderate, severe, deep, rates, fx, tenant) or set changes as fractions: rent -0.1 = rents 10% lower; vacancy 0.05 = 5 points more empty space; yieldShift 0.005 = yields up 0.5 points; rate 0.01 = floating rates up 1 point; costs 0.1; fx -0.1; topTenants 1.", input_schema: { type: "object", properties: { preset: { type: "string" }, rent: { type: "number" }, vacancy: { type: "number" }, yieldShift: { type: "number" }, value: { type: "number" }, rate: { type: "number" }, costs: { type: "number" }, fx: { type: "number" }, topTenants: { type: "number" }, ...scopeInput } } },
  { name: "risk_factors", description: "How much each factor alone moves NOI, value and equity, and where rent, value and debt are concentrated.", input_schema: { type: "object", properties: scopeInput } },
  { name: "liquidity", description: "Cash month by month from the cash entered for today: lowest point, first month under the minimum, loans ending, refinancing.", input_schema: { type: "object", properties: { months: { type: "number", description: "12, 24 or 36" }, ...scopeInput } } },
  { name: "performance", description: "Returns over the last 12 months: total, income and capital return, return on equity after interest, by property and type, and what changed rent and NOI.", input_schema: { type: "object", properties: scopeInput } },
  { name: "optimisation", description: "Properties after their risks (keep, improve, review, with reasons), what selling each would do, best use of spare cash for debt, improvements ranked by value added.", input_schema: { type: "object", properties: { repayCash: { type: "number" }, ...scopeInput } } },
] as const;

const KPI_NAMES: Record<string, string> = {
  ltv: "loan to value", icr: "interest cover", dscr: "debt service cover", debtYield: "debt yield", breakEven: "break-even occupancy", covenantHeadroom: "tightest covenant headroom",
  due24: "debt due within 24 months", exitLtv: "LTV at maturity", refiGap: "refinancing gap", unhedged: "floating debt not hedged", icrPlus200: "ICR if rates rise 2 points", fxMismatch: "currency mismatch",
  expectedLoss: "expected rent loss, 12 months", waultBreak: "lease length to first break", topTenant: "largest tenant's share of rent", weakTenants: "rent from weak tenants", securityMonths: "deposits held, months of rent",
  overRented: "rent above market", arrears90: "rent over 90 days late", vacancy: "empty space", longVacancy: "empty over 12 months", valuationAge: "age of valuation", largestAsset: "largest asset's share of value",
  seismic: "value in seismic risk class", epc: "value in energy class E to G", insurance: "value not insured", flood: "value in flood zones",
};

function scopeOf(env: ToolEnv, input: Json): { scope?: Set<string>; label: string; error?: string } {
  const q = typeof input.property === "string" ? input.property.trim().toLowerCase() : "";
  if (!q) return { label: "portfolio" };
  const ps = env.ds.properties;
  const p = ps.find((x) => x.name.toLowerCase() === q) ?? ps.find((x) => x.name.toLowerCase().includes(q)) ?? ps.find((x) => q.includes(x.name.toLowerCase()));
  if (!p) return { label: "", error: `No property matches "${input.property}". The properties are: ${ps.map((x) => x.name).join("; ")}.` };
  return { scope: new Set([p.id]), label: p.name };
}

const kpiBlock = (k: ReturnType<typeof computeDashboard>["portfolio"]) => ({
  value: int(k.gav), valuePartlyAtCost: k.gavHasFallback, noiLast12Months: int(k.noiTtm), noiYearBefore: int(k.noiPriorTtm), noiBudget12Months: int(k.noiBudgetTtm),
  rentPerYear: int(k.passingRent), contractedRentPerYear: int(k.contractedRent), marketRentPerYearForAllSpace: int(k.erv),
  occupancyByArea: pctS(k.occPhysical), occupancyByRent: pctS(k.occEconomic), emptyUnits: k.vacantUnits, units: k.units, vacancyCostPerMonth: int(k.vacancyCostMonth),
  leaseLengthToExpiry: yrs(k.waultExpiry), leaseLengthToBreak: yrs(k.waultBreak),
  collectionRate: pctS(k.collectionRate), daysSalesOutstanding: int(k.dso), arrears: { days0to30: int(k.arrears.d0_30), days31to60: int(k.arrears.d31_60), days61to90: int(k.arrears.d61_90), over90: int(k.arrears.d90plus), total: int(k.arrears.total) },
  debt: int(k.debt), loanToValue: pctS(k.ltv), interestCover: xS(k.icr), debtServiceCover: xS(k.dscr),
  grossYield: pctS(k.grossYield), netYield: pctS(k.netYield), yieldOnCost: pctS(k.yieldOnCost), top10TenantsShareOfRent: pctS(k.top10Concentration), costsShareOfRent: pctS(k.opexRatio),
});

/** A short picture of the organization for the system prompt, so names and headline figures are always right. */
export function snapshot(env: ToolEnv) {
  const dash = computeDashboard(env.ds);
  const k = dash.portfolio;
  return {
    asOf: env.asOf, currency: env.ds.currency,
    portfolio: { properties: k.propertyCount, value: int(k.gav), noiLast12Months: int(k.noiTtm), occupancyByArea: pctS(k.occPhysical), debt: int(k.debt), loanToValue: pctS(k.ltv), interestCover: xS(k.icr), leaseLengthToExpiry: yrs(k.waultExpiry), collectionRate: pctS(k.collectionRate) },
    properties: dash.properties.map((p) => ({ name: p.name, type: p.type, city: env.ds.properties.find((x) => x.id === p.id)?.city ?? null, value: int(p.kpis.gav), noiLast12Months: int(p.kpis.noiTtm), occupancyByArea: pctS(p.kpis.occPhysical), loanToValue: pctS(p.kpis.ltv), link: `/properties/${p.id}` })),
    loans: env.ds.loans.map((l) => ({ name: l.name, lender: l.lender, maturity: l.maturity, link: `/debt/${l.id}` })),
    largestTenants: dash.topTenants.slice(0, 5).map((t) => ({ tenant: env.mask.name(t.key, t.label), shareOfRent: pctS(t.pct), link: `/tenants/${t.key}` })),
  };
}

const PATHS: [RegExp, (m: RegExpMatchArray, env: ToolEnv) => string | null][] = [
  [/^\/properties\/([0-9a-f-]{36})/, (m, e) => { const p = e.ds.properties.find((x) => x.id === m[1]); return p ? `the property page of ${p.name}` : null; }],
  [/^\/risk\/([0-9a-f-]{36})/, (m, e) => { const p = e.ds.properties.find((x) => x.id === m[1]); return p ? `the Risks tab of ${p.name}` : null; }],
  [/^\/tenants\/([0-9a-f-]{36})/, (m, e) => { const l = e.ds.leases.find((x) => x.tenantId === m[1]); return `the page of tenant ${l ? e.mask.name(l.tenantId, l.tenantName) : TenantMask.labelOf(m[1]!)}`; }],
  [/^\/debt\/([0-9a-f-]{36})/, (m, e) => { const l = e.ds.loans.find((x) => x.id === m[1]); return l ? `the page of the loan ${l.name}` : null; }],
  [/^\/analysis\/([a-z]+)/, (m) => `Analysis, ${m[1]}`],
  [/^\/(properties|tenants|risk|analysis|insights|collections|debt|bank|development|import|data|settings)\b/, (m) => `the ${m[1]} page`],
  [/^\/$/, () => "the portfolio overview"],
];

/** Where the user is in the app, in words, for the system prompt. */
export function pageContext(env: ToolEnv, path: string | null): string | null {
  if (!path) return null;
  const clean = path.split("?")[0]!;
  for (const [re, f] of PATHS) {
    const m = clean.match(re);
    if (m) return f(m, env);
  }
  return null;
}

export async function runTool(env: ToolEnv, name: string, input: Json): Promise<Json> {
  const { ctx, ds, mask, asOf } = env;
  const tn = (id: string, label: string) => mask.name(id, label);
  const settings = await getRiskSettings(ctx);
  const sc = scopeOf(env, input);
  if (sc.error) return { error: sc.error };
  const scope = sc.scope;
  const meta = { asOf, currency: ds.currency, scope: sc.label };
  const pname = new Map(ds.properties.map((p) => [p.id, p.name]));
  switch (name) {
    case "portfolio_summary":
      return { ...meta, ...kpiBlock(computeDashboard(ds, scope).portfolio) };
    case "property_detail": {
      if (!scope) return { error: "Say which property." };
      const id = [...scope][0]!;
      const p = ds.properties.find((x) => x.id === id)!;
      const dash = computeDashboard(ds);
      const mine = dash.properties.find((x) => x.id === id)!;
      const units = unitViews(ds, scope);
      const leases = ds.leases.filter((l) => l.propertyId === id);
      const rent = leases.reduce((a, l) => a + l.contractedRent, 0);
      const byTenant = new Map<string, { name: string; rent: number }>();
      for (const l of leases) { const c = byTenant.get(l.tenantId) ?? { name: tn(l.tenantId, l.tenantName), rent: 0 }; c.rent += l.contractedRent; byTenant.set(l.tenantId, c); }
      const series = pnlSeries(ds, scope, 12);
      return {
        ...meta, name: p.name, type: p.type, city: p.city, link: `/properties/${id}`, valueDate: p.valueDate, valueIsCost: p.valueIsFallback, valuationYield: pctS(p.capRate),
        figures: kpiBlock(mine.kpis), portfolioForComparison: { occupancyByArea: pctS(dash.portfolio.occPhysical), netYield: pctS(dash.portfolio.netYield), loanToValue: pctS(dash.portfolio.ltv) },
        units: { total: units.filter((u) => u.lettable).length, let: units.filter((u) => u.lease).length, empty: units.filter((u) => u.status === "vacant").length, expiringWithin12Months: units.filter((u) => u.status === "expiring").length, underRented: units.filter((u) => u.status === "under_rented").length, withArrears: units.filter((u) => u.status === "arrears").length },
        largestTenants: [...byTenant.entries()].sort((a, b) => b[1].rent - a[1].rent).slice(0, 8).map(([tid, t]) => ({ tenant: t.name, rentPerMonth: int(t.rent), shareOfRent: pctS(rent ? t.rent / rent : null), link: `/tenants/${tid}` })),
        leasesEndingIn24Months: leases.filter((l) => l.end >= asOf && l.end <= addMonths(asOf, 24)).sort((a, b) => a.end.localeCompare(b.end)).slice(0, 25).map((l) => ({ tenant: tn(l.tenantId, l.tenantName), unit: ds.units.find((u) => u.id === l.unitId)?.code, end: l.end, rentPerMonth: int(l.contractedRent), renewalStage: l.renewalStage ?? "not started" })),
        loans: ds.loans.filter((l) => l.propertyIds.includes(id)).map((l) => ({ name: l.name, lender: l.lender, maturity: l.maturity, link: `/debt/${l.id}` })),
        last12Months: series.map((m) => ({ month: m.month, rent: int(m.rent), serviceCharge: int(m.serviceCharge), costs: int(m.opex), noi: int(m.noi), budgetNoi: int(m.budgetNoi) })),
      };
    }
    case "monthly_pnl": {
      const months = Math.min(36, Math.max(1, Number(input.months) || 12));
      const s = pnlSeries(ds, scope ?? new Set(ds.properties.map((p) => p.id)), months);
      const sum = (f: (x: (typeof s)[number]) => number | null) => int(s.reduce((a, x) => a + (f(x) ?? 0), 0));
      return { ...meta, months: s.map((m) => ({ month: m.month, rent: int(m.rent), serviceCharge: int(m.serviceCharge), otherIncome: int(m.otherIncome), costs: int(m.opex), noi: int(m.noi), budgetNoi: int(m.budgetNoi) })), totals: { rent: sum((x) => x.rent), costs: sum((x) => x.opex), noi: sum((x) => x.noi), budgetNoi: s.some((x) => x.budgetNoi != null) ? sum((x) => x.budgetNoi) : null } };
    }
    case "find": {
      const t = String(input.text ?? "").trim().toLowerCase();
      if (t.length < 2) return { error: "Give at least two letters." };
      const hit = (s: string | null | undefined) => !!s && s.toLowerCase().includes(t);
      const tenants = new Map<string, string>();
      for (const l of ds.leases) if (hit(l.tenantName) || hit(TenantMask.labelOf(l.tenantId))) tenants.set(l.tenantId, tn(l.tenantId, l.tenantName));
      return {
        properties: ds.properties.filter((p) => hit(p.name) || hit(p.city)).map((p) => ({ name: p.name, link: `/properties/${p.id}` })),
        units: ds.units.filter((u) => hit(u.code)).slice(0, 20).map((u) => ({ code: u.code, property: pname.get(u.propertyId), link: `/properties/${u.propertyId}?unit=${u.id}#plan` })),
        tenants: [...tenants.entries()].slice(0, 20).map(([id, n]) => ({ tenant: n, link: `/tenants/${id}` })),
        loans: ds.loans.filter((l) => hit(l.name) || hit(l.lender)).map((l) => ({ name: l.name, link: `/debt/${l.id}` })),
      };
    }
    case "tenants": {
      const lim = Math.min(60, Math.max(1, Number(input.limit) || 25));
      const search = typeof input.search === "string" ? input.search.trim() : "";
      let rows = await listTenants(ctx);
      if (search) {
        const s = search.toLowerCase();
        rows = rows.filter((r) => r.name.toLowerCase().includes(s) || TenantMask.labelOf(r.id).toLowerCase().includes(s));
      }
      if (input.sort === "overdue") rows = [...rows].sort((a, b) => b.overdue - a.overdue);
      if (input.sort === "lease_end") rows = [...rows].filter((r) => r.next_end).sort((a, b) => (a.next_end ?? "").localeCompare(b.next_end ?? ""));
      return { ...meta, count: rows.length, tenants: rows.slice(0, lim).map((r) => ({ tenant: tn(r.id, r.name), kind: r.kind === "natural_person" ? "person" : "company", rentPerMonth: int(r.rent_month), balance: int(r.balance), overdue: int(r.overdue), nextLeaseEnd: r.next_end, creditGrade: r.credit_grade, hasEmailForReminders: Boolean(r.email), activeLeases: r.leases, link: `/tenants/${r.id}` })) };
    }
    case "tenant_detail": {
      const q = String(input.tenant ?? "").trim().toLowerCase();
      const rows = await listTenants(ctx);
      const hit = rows.find((r) => TenantMask.labelOf(r.id).toLowerCase() === q) ?? rows.find((r) => r.name.toLowerCase() === q) ?? rows.find((r) => r.name.toLowerCase().includes(q) || TenantMask.labelOf(r.id).toLowerCase().includes(q));
      if (!hit) return { error: `No tenant matches "${input.tenant}". Use the find or tenants tool.` };
      const p = await tenantProfile(ctx, hit.id);
      if (!p) return { error: "Not found." };
      return {
        ...meta, tenant: tn(p.tenant.id, p.tenant.name), link: `/tenants/${p.tenant.id}`, kind: p.tenant.kind === "natural_person" ? "person" : "company", creditGrade: p.tenant.credit_grade, remindersOn: p.tenant.reminders,
        contacts: p.contacts.length, contactsWithEmail: p.contacts.filter((c) => c.email).length,
        leases: p.leases.map((l) => ({ status: l.status, start: l.start_date, end: l.end_date, rentPerMonth: int(l.rent), rentCurrency: l.currency, spaces: l.units.map((u) => `${u.property} ${u.code}`), renewalStage: l.stage ?? "not started", depositsAndGuarantees: int(l.security) })),
        unpaidCharges: p.charges.filter((c) => c.status === "open" && c.gross - c.paid > 0.005).slice(0, 24).map((c) => ({ period: c.period, type: c.type, due: c.due, unpaid: int(c.gross - c.paid), currency: c.currency, late: c.due < asOf })),
        lastPayments: p.payments.slice(0, 8).map((x) => ({ on: x.received_on, amount: int(x.amount), currency: x.currency })),
        emailsSent: p.messages.slice(0, 8).map((m) => ({ on: m.sent_at.slice(0, 10), kind: m.kind, status: m.status })),
        notes: mask.on ? undefined : p.notes.slice(0, 5).map((n) => ({ on: n.noted_on, note: n.body.slice(0, 300) })),
      };
    }
    case "arrears": {
      const ids = scope ?? new Set(ds.properties.map((p) => p.id));
      const by = new Map<string, { b: [number, number, number, number]; prop: Set<string> }>();
      for (const c of ds.openCharges) {
        if (!ids.has(c.propertyId) || c.dueDate >= asOf) continue;
        const open = c.gross - c.paid;
        if (open <= 0.005) continue;
        const d = Math.round((Date.parse(asOf) - Date.parse(c.dueDate)) / 86_400_000);
        const x = by.get(c.tenantId) ?? { b: [0, 0, 0, 0], prop: new Set<string>() };
        x.b[d <= 30 ? 0 : d <= 60 ? 1 : d <= 90 ? 2 : 3] += open;
        x.prop.add(pname.get(c.propertyId) ?? "");
        by.set(c.tenantId, x);
      }
      const names = new Map(ds.leases.map((l) => [l.tenantId, l.tenantName]));
      const k = computeDashboard(ds, scope).portfolio;
      const rows = [...by.entries()].map(([id, x]) => ({ id, total: x.b.reduce((a, v) => a + v, 0), ...x })).sort((a, b) => b.total - a.total);
      return { ...meta, collectionRate: pctS(k.collectionRate), totalOverdue: int(rows.reduce((a, r) => a + r.total, 0)), tenants: rows.slice(0, 40).map((r) => ({ tenant: tn(r.id, names.get(r.id) ?? "?"), overdue: int(r.total), days0to30: int(r.b[0]), days31to60: int(r.b[1]), days61to90: int(r.b[2]), over90: int(r.b[3]), properties: [...r.prop].join(", "), link: `/tenants/${r.id}` })), note: ds.tracksPayments ? undefined : "No payments are recorded yet, so arrears cannot be measured." };
    }
    case "lease_events": {
      const months = Math.min(60, Math.max(1, Number(input.months) || 12));
      const until = addMonths(asOf, months);
      const outlook = new Map(riskProfile(ds, scope, { settings }).income.outlooks.map((o) => [o.leaseId, o]));
      const ls = ds.leases.filter((l) => (!scope || scope.has(l.propertyId)) && ((l.end >= asOf && l.end <= until) || (l.breakDate && l.breakDate >= asOf && l.breakDate <= until)));
      const seen = new Set<string>();
      const rows = ls.filter((l) => (seen.has(l.leaseId) ? false : (seen.add(l.leaseId), true))).sort((a, b) => (a.breakDate && a.breakDate < a.end ? a.breakDate : a.end).localeCompare(b.breakDate && b.breakDate < b.end ? b.breakDate : b.end));
      const total = ls.reduce((a, l) => a + l.contractedRent, 0);
      return { ...meta, months, count: rows.length, rentPerMonthAffected: int(total), leases: rows.slice(0, 80).map((l) => ({ tenant: tn(l.tenantId, l.tenantName), property: pname.get(l.propertyId), type: l.leaseType, end: l.end, tenantBreak: l.breakDate, rentPerMonth: int(ds.leases.filter((x) => x.leaseId === l.leaseId).reduce((a, x) => a + x.contractedRent, 0)), renewalStage: l.renewalStage ?? "not started", chanceOfStaying: pctS(outlook.get(l.leaseId)?.chance, 0), link: `/tenants/${l.tenantId}` })) };
    }
    case "vacant_units": {
      const v = unitViews(ds, scope).filter((u) => u.status === "vacant");
      return { ...meta, count: v.length, totalArea: int(v.reduce((a, u) => a + u.gla, 0)), marketRentPerMonth: int(v.reduce((a, u) => a + (u.ervPerSqm ?? 0) * u.gla, 0)), units: v.sort((a, b) => (b.vacantDays ?? 0) - (a.vacantDays ?? 0)).slice(0, 50).map((u) => ({ unit: u.code, property: pname.get(u.propertyId), use: u.useType, areaSqm: int(u.gla), marketRentPerSqmMonth: u.ervPerSqm, emptyForDays: u.vacantDays, link: `/properties/${u.propertyId}?unit=${u.id}#plan` })) };
    }
    case "insights": {
      const configs = await getRuleConfigs(ctx.orgId, ctx.userId);
      const all = runInsights(ds, configs, computeDashboard(ds)).filter((f) => !scope || (f.propertyId && scope.has(f.propertyId)));
      const title = new Map(RULES.map((r) => [r.key, r.title.en]));
      const groups = groupFindings(all, ds.asOf);
      const band = { now: "this month", soon: "this quarter", later: "no deadline" } as const;
      return {
        ...meta, findings: all.length, decisions: groups.length,
        groups: groups.slice(0, 20).map((g) => ({
          deadline: band[g.urgency], why: g.reason.en, kind: g.impactClass, rule: title.get(g.ruleKey) ?? g.ruleKey,
          property: g.propertyId ? pname.get(g.propertyId) : "portfolio", count: g.findings.length, impactPerYear: int(g.impactPerYear),
          items: g.findings.slice(0, 4).map((f) => ({ about: f.entityType === "tenant" ? tn(f.entityId, f.subject) : mask.hide(f.subject), impactPerYear: int(f.impactPerYear), detail: mask.hide(describeFinding(f, "en", ds.currency)) })),
        })),
        link: "/insights",
      };
    }
    case "efactura": {
      const { efacturaState } = await import("@/lib/efactura");
      const { inOrg } = await import("@/lib/context");
      const { deadlines } = await import("@trackr/domain/efactura-jobs");
      const st = await efacturaState(ctx);
      const due = await inOrg(ctx, (tx) => deadlines(tx, asOf));
      const tenantName = new Map(ds.leases.map((l) => [l.tenantId, l.tenantName]));
      return {
        asOf, connectedToSpv: !!st.connection?.hasTokens, environment: st.settings.environment,
        invoices: st.issued, supplierInvoicesToBook: st.received.new,
        deadlines: due.slice(0, 10).map((d) => ({ number: d.number, status: d.status, deadline: d.deadline, tenant: tn(d.tenantId, tenantName.get(d.tenantId) ?? ""), total: int(Number(d.total)), currency: d.currency, link: `/efactura/invoices/${d.id}` })),
        companiesMissingDetails: st.entities.filter((e) => e.gaps.length).map((e) => ({ company: e.name, missing: e.gaps.map((g) => g.en) })),
        link: "/efactura",
      };
    }
    case "bank": {
      const { inOrg } = await import("@/lib/context");
      const { loadInbox } = await import("@trackr/domain/bank");
      const { listInvoices } = await import("@/lib/efactura");
      const { sql } = await import("drizzle-orm");
      const [box, accounts] = await inOrg(ctx, async (tx) => [await loadInbox(tx, ctx.orgId), (await tx.execute<{ name: string; currency: string; balance: number | null; balance_at: string | null }>(sql`select coalesce(name, bank, 'account') as name, currency, balance::float8, balance_at::text from bank_account where deleted_at is null`)).rows] as const);
      const unpaid = await listInvoices(ctx, { unpaid: true });
      return {
        asOf, receiptsWaiting: box.waiting.filter((t) => t.amount > 0).length, receiptsWithSureMatch: box.proposals.filter((p) => p.confidence >= SURE).length,
        supplierPaymentsWithMatch: box.billProposals.length, paymentsOutWithoutMatch: box.waiting.filter((t) => t.amount < 0).length - box.billProposals.length, accounts,
        unpaidInvoices: unpaid.slice(0, 15).map((i) => ({ number: i.number, tenant: tn(i.tenant_id, i.tenant), total: int(Number(i.total)), currency: i.currency, due: i.due_date, state: i.pay, link: `/efactura/invoices/${i.id}` })), unpaidCount: unpaid.length, link: "/bank",
      };
    }
    case "data_checks": {
      const list = dataChecks(ds).filter((c) => !scope || (c.propertyId && scope.has(c.propertyId)));
      return { ...meta, ...dataCompleteness(ds, list), gaps: list.map((c) => ({ property: c.propertyId ? pname.get(c.propertyId) : "portfolio", check: c.key, level: c.level, affects: c.affects, detail: checkText(c, "en") })) };
    }
    case "risk_overview": {
      const profile = riskProfile(ds, scope, { settings });
      const plan = actionPlan(ds, profile, scope);
      const fmt = (i: (typeof RISK_TAB_INDICATORS)[number], v: number | null) => (v == null ? null : i.format === "pct" ? pctS(v) : i.format === "ratio" ? xS(v) : i.format === "years" ? yrs(v) : i.format === "months" ? `${v.toFixed(1)} months` : v);
      return {
        ...meta,
        signals: RISK_TAB_INDICATORS.map((i) => {
          const t = thresholdOf(i, profile.settings);
          const state = profile.levels[i.key];
          return { signal: KPI_NAMES[i.key] ?? i.name.en, kind: i.kind === "limit" ? "lender limit" : "owner's target", value: fmt(i, profile.values[i.key] ?? null), target: fmt(i, t.warn), overLimitAt: i.kind === "limit" ? fmt(i, t.bad) : undefined, state: state === "good" ? "fine" : state === "warn" ? (i.kind === "limit" ? "close to limit" : "past target, review") : state === "bad" ? "breach" : "no data" };
        }),
        expectedRentLossNext12Months: { total: int(profile.income.expected.total), emptyMonthsAfterTenantsLeave: int(profile.income.expected.void), lettingFeesAndRentFree: int(profile.income.expected.letting), tenantDefaults: int(profile.income.expected.credit) },
        actionPlan: { dueNow: plan.filter((p) => ["decision", "late", "now"].includes(p.status)).length, planned: plan.filter((p) => p.status === "planned").length, onTrack: plan.filter((p) => p.status === "on_track").length },
        actionsDueNow: plan.filter((p) => ["decision", "late", "now"].includes(p.status)).slice(0, 20).map((p) => ({ status: p.status, area: p.kind, item: p.tenantId ? tn(p.tenantId, p.title) : p.title, property: p.propertyName, actBy: p.actBy, eventDate: p.eventDate, money: int(p.impact), situation: mask.hide(p.situation.en), nextStep: mask.hide(p.next.en), link: p.tenantId ? `/tenants/${p.tenantId}` : p.loanId ? `/debt/${p.loanId}` : p.propertyId ? `/risk/${p.propertyId}` : "/risk" })),
      };
    }
    case "loans": {
      const all = await loadLoans(ctx);
      const d = debtAnalysis(ds, scope, settings);
      const dist = new Map(d.loans.map((l) => [l.id, l]));
      const list = all.filter((l) => !scope || l.properties.some((p) => scope.has(p.id)));
      return {
        ...meta, totalBalance: int(list.reduce((a, l) => a + l.balance, 0)), averageRate: pctS(d.averageRate, 2), averageYearsToMaturity: yrs(d.averageYears), fixedRateShare: pctS(d.fixedShare), floatingNotHedged: int(d.floatingOpen),
        interestPerYear: int(d.interest), interestIfRatesRise: { by1Point: int(d.interestUp.up1), by2Points: int(d.interestUp.up2), by3Points: int(d.interestUp.up3) },
        maturitiesByYear: d.ladder.map((x) => ({ year: x.year, scheduledRepayments: int(x.scheduled), dueAtLoanEnd: int(x.final) })),
        loans: list.map((l) => {
          const a = dist.get(l.id);
          return {
            name: l.name, lender: l.lender, link: `/debt/${l.id}`, currency: l.currency, balance: int(l.balance), facility: int(l.facility), rate: l.ratePct != null ? `${l.ratePct.toFixed(2)}%` : null, rateType: l.rateType,
            hedge: l.hedgeKind && l.hedgeKind !== "none" ? `${l.hedgeKind} on ${l.hedgedPct ?? 0}% until ${l.hedgeEndsOn ?? "the end"}` : "none", maturity: l.maturity, nextPayment: l.next ? { on: l.next.date, amount: int(l.next.amount) } : null, dueNext12Months: int(l.next12),
            properties: l.properties.map((p) => p.name),
            tests: (a?.tests ?? []).map((t) => ({ test: t.kind.toUpperCase(), from: t.source === "covenant" ? "loan covenant" : "owner's limit", line: t.kind === "ltv" ? pctS(t.threshold) : xS(t.threshold), now: t.kind === "ltv" ? pctS(t.actual) : xS(t.actual), headroom: pctS(t.headroom), valueCanFallBeforeBreach: pctS(t.valueFall), noiCanFallBeforeBreach: pctS(t.noiFall), ratesCanRiseBeforeBreach: t.rateRise != null ? `${(t.rateRise * 100).toFixed(1)} points` : null })),
          };
        }),
      };
    }
    case "scenario": {
      const preset = SCENARIO_PRESETS.find((p) => p.key === input.preset);
      const shock = preset ? preset.shock : mergeShock({ ...NO_SHOCK, ...input });
      const r = runScenario(ds, scope, shock);
      const f = (x: typeof r.base) => ({ noi12Months: int(x.noi), value: int(x.value), debt: int(x.debt), equity: int(x.equity), loanToValue: pctS(x.ltv), interestCover: xS(x.icr), debtServiceCover: xS(x.dscr), debtYield: pctS(x.debtYield), covenantsBroken: x.breaches, equityToCureLtv: int(x.equityToCure) });
      return { ...meta, scenario: preset ? `${preset.name.en}: ${preset.note.en}` : "custom", today: f(r.base), inScenario: f(r.stressed), equityChange: pctS(r.base.equity > 0 ? (r.stressed.equity - r.base.equity) / r.base.equity : null),
        loans: r.loans.map((l) => ({ name: l.name, loanToValue: `${pctS(l.base.ltv)} to ${pctS(l.stressed.ltv)}`, interestCover: `${xS(l.base.icr)} to ${xS(l.stressed.icr)}`, covenantsBroken: l.stressed.breaches })),
        properties: r.properties.slice(0, 20).map((p) => ({ name: p.name, valueChange: pctS(p.base.value ? (p.stressed.value - p.base.value) / p.base.value : null), loanToValueInScenario: pctS(p.stressed.ltv) })),
        tenantsLost: r.lostTenants.map((t) => tn(t.key, t.label)), link: "/analysis/stress", method: "Values follow NOI at each property's yield, then the yield shift. Extra interest only on floating debt not hedged." };
    }
    case "risk_factors": {
      const x = riskFactors(ds, scope, settings);
      return { ...meta, today: { noi12Months: int(x.base.noi), value: int(x.base.value), equity: int(x.base.equity) }, valueToEquity: xS(x.leverageMultiple),
        factors: x.rows.map((r) => ({ factor: r.name.en, badMove: r.downLabel, equityChange: int(r.down.equity), equityChangeShare: pctS(r.equityPct), noiChange: int(r.down.noi), loanToValueAfter: pctS(r.down.ltv), interestCoverAfter: xS(r.down.icr) })),
        concentration: Object.fromEntries(Object.entries(x.exposures).map(([k, v]) => [k, v.slice(0, 6).map((e) => ({ key: e.key, share: pctS(e.pct) }))])), link: "/analysis/factors" };
    }
    case "liquidity": {
      const ls = await liquiditySettings(ctx);
      const months = [12, 24, 36].includes(Number(input.months)) ? Number(input.months) : 24;
      const r = liquidityForecast(ds, scope, { ...DEFAULT_LIQUIDITY, openingCash: ls.openingCash, minimumCash: ls.minimumCash, months }, settings);
      return { ...meta, openingCash: int(ls.openingCash), openingCashEnteredOn: ls.openingOn, minimumCash: int(ls.minimumCash), lowest: { month: r.lowest.month, cash: int(r.lowest.cash) }, firstMonthBelowMinimum: r.firstBelowMinimum,
        netNext12Months: int(r.netYear), loansEnding: int(r.balloons), refinanced: int(r.refinanced), collectionRateUsed: pctS(r.collectionRate),
        months: r.months.map((m) => ({ month: m.month, collected: int(m.collected), costsAndWorks: int(m.opex + m.capex), debtPaid: int(m.interest + m.principal + m.balloon - m.refinanced), cashAtMonthEnd: int(m.cash) })),
        link: "/analysis/liquidity", note: ls.openingCash ? undefined : "No cash has been entered for today, so the balance starts at 0. It is entered under Analysis, Liquidity." };
    }
    case "performance": {
      const prev = await getDataset(ctx.orgId, ctx.userId, addMonths(asOf, -12));
      const a = performanceAttribution(ds, prev, scope);
      return { ...meta, from: a.from, to: a.to, totalReturn: pctS(a.total.totalReturn), incomeReturn: pctS(a.total.incomeReturn), capitalReturn: pctS(a.total.capitalReturn), returnOnEquityAfterInterest: pctS(a.levered.returnOnEquity),
        properties: a.rows.map((r) => ({ name: r.name, totalReturn: pctS(r.totalReturn), incomeReturn: pctS(r.incomeReturn), capitalReturn: pctS(r.capitalReturn), weight: pctS(r.weight, 0), contributionPoints: r.contribution == null ? null : `${(r.contribution * 100).toFixed(2)} points` })),
        byType: a.byType.map((s) => ({ type: s.key, totalReturn: pctS(s.totalReturn), weight: pctS(s.weight, 0) })),
        contractedRentPerYear: { aYearAgo: int(a.rentBridge.start), leasesEnded: int(a.rentBridge.ended), newLettings: int(a.rentBridge.added), rentChanges: int(a.rentBridge.changed), today: int(a.rentBridge.end) },
        noi: { yearBefore: int(a.noiBridge.start), rentChange: int(a.noiBridge.rent), serviceChargeChange: int(a.noiBridge.serviceCharge), otherIncomeChange: int(a.noiBridge.otherIncome), costChange: int(a.noiBridge.opex), last12Months: int(a.noiBridge.end) }, leftOut: a.missing, link: "/analysis/attribution" };
    }
    case "optimisation": {
      const o = portfolioOptimization(ds, scope, settings, { repayCash: Number(input.repayCash) || 0 });
      return { ...meta, averageCostOfDebt: pctS(o.costOfDebt, 2),
        properties: o.reviews.map((r) => ({ name: r.name, verdict: r.verdict, yield: pctS(r.yield, 2), yieldAfterExpectedLosses: pctS(r.riskAdjustedYield, 2), cashOnEquity: pctS(r.cashOnEquity), empty: pctS(r.vacancyShare, 0), reasons: r.reasons.map((x) => x.en) })),
        ifSold: o.sales.map((s) => ({ name: s.name, cashFreed: int(s.cashFree), loanToValueAfter: pctS(s.after.ltv), interestCoverAfter: xS(s.after.icr) })),
        repayment: o.repayment.cash ? { steps: o.repayment.steps.map((s) => ({ loan: s.name, amount: int(s.amount), why: s.why === "cure" ? "brings LTV back within the covenant" : "dearest debt first", interestSavedPerYear: int(s.interestSaved) })), loanToValueAfter: pctS(o.repayment.after.ltv) } : null,
        improvements: o.opportunities.slice(0, 12).map((x) => ({ action: x.kind === "let_vacant" ? "let empty space" : x.kind === "reversion" ? "rent to market at renewal" : "costs to portfolio median", property: x.propertyName, where: mask.hide(x.label) || null, perYear: int(x.yearly), valueAdded: int(x.valueUplift) })), link: "/analysis/optimize" };
    }
  }
  return { error: `Unknown tool ${name}` };
}

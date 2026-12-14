/**
 * "Ask Trackr": questions in plain words, answered by Claude from figures Trackr has calculated.
 *
 * The model never sees the database. It can only call the tools below; each runs Trackr's own
 * deterministic functions inside the asking user's organization (row-level security applies) and
 * returns rounded figures. The model writes the words; every number comes from a tool result.
 * Off until an owner or asset manager switches it on, and only with ANTHROPIC_API_KEY set.
 */
import {
  actionPlan,
  addMonths,
  computeDashboard,
  debtAnalysis,
  DEFAULT_LIQUIDITY,
  liquidityForecast,
  mergeShock,
  NO_SHOCK,
  performanceAttribution,
  portfolioOptimization,
  riskFactors,
  riskProfile,
  runScenario,
  SCENARIO_PRESETS,
  today,
} from "@trackr/domain";
import { liquiditySettings, writeSetting } from "@/lib/analysis";
import { type Ctx, inOrg } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { getRiskSettings } from "@/lib/risk-store";
import { listTenants, tenantProfile } from "@/lib/tenants";
import { schema } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";

export const AI_SETTING_KEY = "ai";

export interface AiSettings { enabled: boolean; maskTenants: boolean; enabledBy: string | null; enabledOn: string | null }

export async function aiSettings(ctx: Pick<Ctx, "orgId" | "userId">): Promise<AiSettings> {
  const [row] = await inOrg(ctx, (tx) => tx.select({ v: schema.orgSetting.value }).from(schema.orgSetting).where(and(eq(schema.orgSetting.key, AI_SETTING_KEY), isNull(schema.orgSetting.deletedAt))));
  const r = (row?.v ?? {}) as Record<string, unknown>;
  return { enabled: r.enabled === true, maskTenants: r.maskTenants !== false, enabledBy: typeof r.enabledBy === "string" ? r.enabledBy : null, enabledOn: typeof r.enabledOn === "string" ? r.enabledOn : null };
}
export const saveAiSettings = (ctx: Pick<Ctx, "orgId" | "userId">, s: AiSettings) => writeSetting(ctx, AI_SETTING_KEY, s);

export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY?.trim());
export const aiModel = () => process.env.AI_MODEL?.trim() || "claude-sonnet-5-5";

type Json = Record<string, unknown>;
const r0 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v));
const r4 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10_000) / 10_000);

const scopeInput = { property: { type: "string", description: "Optional property name (or part of it). Leave out for the whole portfolio." } };

export const TOOLS = [
  { name: "portfolio_summary", description: "Headline figures today for the portfolio or one property: value, NOI over 12 months, rent, occupancy, WAULT, collection, arrears, debt, LTV, ICR, DSCR, yields.", input_schema: { type: "object", properties: scopeInput } },
  { name: "list_properties", description: "Every property with type, city, value, NOI over 12 months, occupancy, LTV and lease length.", input_schema: { type: "object", properties: {} } },
  { name: "tenants", description: "Tenants with rent a month, balance, overdue amount, next lease end and credit grade. Optional search text.", input_schema: { type: "object", properties: { search: { type: "string" }, limit: { type: "number", description: "At most 50." } } } },
  { name: "tenant_detail", description: "One tenant's leases, open charges, last payments and emails sent.", input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  { name: "lease_events", description: "Leases ending or breakable within a number of months, with rent and renewal stage.", input_schema: { type: "object", properties: { months: { type: "number", description: "1 to 60, default 12." }, ...scopeInput } } },
  { name: "risk_overview", description: "The Risks tab: each signal with value, target or limit and state, expected rent loss over 12 months, and the action plan items that need doing now.", input_schema: { type: "object", properties: scopeInput } },
  { name: "scenario", description: "Applies a scenario. Use a preset key (moderate, severe, deep, rates, fx, tenant) or set the changes yourself as fractions: rent -0.1 is rents 10% lower; vacancy 0.05 is 5 points more empty space; yieldShift 0.005 is yields up 0.5 points; rate 0.01 is floating rates up 1 point; costs 0.1; fx -0.1; topTenants 1.", input_schema: { type: "object", properties: { preset: { type: "string" }, rent: { type: "number" }, vacancy: { type: "number" }, yieldShift: { type: "number" }, value: { type: "number" }, rate: { type: "number" }, costs: { type: "number" }, fx: { type: "number" }, topTenants: { type: "number" }, ...scopeInput } } },
  { name: "risk_factors", description: "Sensitivity of NOI, value and equity to each factor on its own, and where rent, value and debt are concentrated.", input_schema: { type: "object", properties: scopeInput } },
  { name: "liquidity", description: "Monthly cash forecast from the cash entered for today: lowest point, first month under the minimum, loans ending, refinancing.", input_schema: { type: "object", properties: { months: { type: "number", description: "12, 24 or 36" }, ...scopeInput } } },
  { name: "performance", description: "Returns over the last 12 months: total, income and capital return, return on equity after interest, by property and by type and city, and what changed contracted rent and NOI.", input_schema: { type: "object", properties: scopeInput } },
  { name: "debt", description: "Loans with balance, rate, maturity, hedging, tests and the distance to each breach; maturities by year; interest if rates rise.", input_schema: { type: "object", properties: scopeInput } },
  { name: "optimisation", description: "Properties after their risks with keep, improve or review; what selling each would do; best use of spare cash for debt; improvements ranked by value added.", input_schema: { type: "object", properties: { repayCash: { type: "number" }, ...scopeInput } } },
] as const;

/** Runs one tool for the asking user. Tenant names are replaced when the organization asked for that. */
export async function runTool(ctx: Ctx, name: string, input: Json, mask: boolean): Promise<Json> {
  const asOf = today();
  const ds = await getDataset(ctx.orgId, ctx.userId, asOf);
  const settings = await getRiskSettings(ctx);
  const names = new Map<string, string>();
  const tn = (id: string, label: string) => {
    if (!mask) return label;
    if (!names.has(id)) names.set(id, `Tenant ${names.size + 1}`);
    return names.get(id)!;
  };
  const q = typeof input.property === "string" ? input.property.trim().toLowerCase() : "";
  const property = q ? ds.properties.find((p) => p.name.toLowerCase() === q) ?? ds.properties.find((p) => p.name.toLowerCase().includes(q)) : null;
  if (q && !property) return { error: `No property matches "${input.property}". Properties: ${ds.properties.map((p) => p.name).join(", ")}` };
  const scope = property ? new Set([property.id]) : undefined;
  const meta = { asOf, currency: ds.currency, scope: property ? property.name : "portfolio" };
  switch (name) {
    case "portfolio_summary": {
      const dash = computeDashboard(ds, scope);
      const k = dash.portfolio;
      return { ...meta, value: r0(k.gav), valueIncludesCostFallback: k.gavHasFallback, noi12m: r0(k.noiTtm), noiPrior12m: r0(k.noiPriorTtm), noiBudget12m: r0(k.noiBudgetTtm), rentMonth: r0(k.passingRent), contractedRentMonth: r0(k.contractedRent), marketRentMonth: r0(k.erv),
        occupancyByArea: r4(k.occPhysical), occupancyByRent: r4(k.occEconomic), waultYears: r4(k.waultExpiry), waultToBreakYears: r4(k.waultBreak), collectionRate: r4(k.collectionRate), dsoDays: r0(k.dso), arrears: k.arrears,
        debt: r0(k.debt), ltv: r4(k.ltv), icr: r4(k.icr), dscr: r4(k.dscr), grossYield: r4(k.grossYield), netYield: r4(k.netYield), top10TenantShare: r4(k.top10Concentration), properties: k.propertyCount, units: k.units, emptyUnits: k.vacantUnits };
    }
    case "list_properties": {
      const dash = computeDashboard(ds);
      return { ...meta, properties: dash.properties.map((p) => ({ name: p.name, type: p.type, status: p.status, city: ds.properties.find((x) => x.id === p.id)?.city ?? null, value: r0(p.kpis.gav), noi12m: r0(p.kpis.noiTtm), occupancy: r4(p.kpis.occPhysical), ltv: r4(p.kpis.ltv), waultYears: r4(p.kpis.waultExpiry) })) };
    }
    case "tenants": {
      const lim = Math.min(50, Math.max(1, Number(input.limit) || 20));
      const rows = await listTenants(ctx, typeof input.search === "string" && input.search && !mask ? input.search : undefined);
      return { ...meta, count: rows.length, tenants: rows.slice(0, lim).map((r) => ({ name: tn(r.id, r.name), kind: r.kind, rentMonth: r0(r.rent_month), balance: r0(r.balance), overdue: r0(r.overdue), nextLeaseEnd: r.next_end, creditGrade: r.credit_grade, hasEmail: Boolean(r.email), activeLeases: r.leases })) };
    }
    case "tenant_detail": {
      if (mask) return { error: "Tenant details are hidden from the assistant in this organization. Ask about figures instead." };
      const nm = String(input.name ?? "").trim().toLowerCase();
      const all = await listTenants(ctx, nm);
      const hit = all.find((r) => r.name.toLowerCase() === nm) ?? all[0];
      if (!hit) return { error: `No tenant matches "${input.name}".` };
      const p = await tenantProfile(ctx, hit.id);
      if (!p) return { error: "Not found." };
      return { ...meta, name: p.tenant.name, kind: p.tenant.kind, creditGrade: p.tenant.credit_grade, remindersOn: p.tenant.reminders,
        leases: p.leases.map((l) => ({ status: l.status, start: l.start_date, end: l.end_date, rentMonth: r0(l.rent), currency: l.currency, spaces: l.units.map((u) => `${u.property} ${u.code}`), renewalStage: l.stage, security: r0(l.security) })),
        openCharges: p.charges.filter((c) => c.status === "open" && c.gross - c.paid > 0.005).slice(0, 24).map((c) => ({ period: c.period, type: c.type, due: c.due, unpaid: r0(c.gross - c.paid), currency: c.currency })),
        lastPayments: p.payments.slice(0, 6).map((x) => ({ on: x.received_on, amount: r0(x.amount), currency: x.currency })),
        emailsSent: p.messages.slice(0, 6).map((m) => ({ on: m.sent_at.slice(0, 10), subject: m.subject, status: m.status })) };
    }
    case "lease_events": {
      const months = Math.min(60, Math.max(1, Number(input.months) || 12));
      const until = addMonths(asOf, months);
      const pname = new Map(ds.properties.map((p) => [p.id, p.name]));
      const ls = ds.leases.filter((l) => (!scope || scope.has(l.propertyId)) && ((l.end >= asOf && l.end <= until) || (l.breakDate && l.breakDate >= asOf && l.breakDate <= until)));
      return { ...meta, months, leases: ls.sort((a, b) => a.end.localeCompare(b.end)).slice(0, 80).map((l) => ({ tenant: tn(l.tenantId, l.tenantName), property: pname.get(l.propertyId), type: l.leaseType, end: l.end, breakDate: l.breakDate, rentMonth: r0(l.contractedRent), renewalStage: l.renewalStage ?? "none" })), totalRentMonth: r0(ls.reduce((a, l) => a + l.contractedRent, 0)) };
    }
    case "risk_overview": {
      const profile = riskProfile(ds, scope, { settings });
      const plan = actionPlan(ds, profile, scope).filter((p) => p.status !== "on_track" && p.status !== "planned").slice(0, 25);
      return { ...meta, signals: Object.entries(profile.values).map(([k, v]) => ({ key: k, value: r4(v as number | null), state: profile.levels[k as keyof typeof profile.levels] })),
        expectedRentLoss12m: { total: r0(profile.income.expected.total), emptyMonths: r0(profile.income.expected.void), letting: r0(profile.income.expected.letting), tenantDefaults: r0(profile.income.expected.credit) },
        actionsNow: plan.map((p) => ({ status: p.status, severity: p.severity, kind: p.kind, item: p.kind === "lease" || p.kind === "tenant" || p.kind === "arrears" ? tn(p.tenantId ?? p.key, p.title) : p.title, property: p.propertyName, actBy: p.actBy, event: p.eventDate, money: r0(p.impact), situation: p.situation[ctx.locale], next: p.next[ctx.locale] })),
        note: "States: good = on target or within limit; warn = past the owner's target or close to a lender limit; bad = over a lender limit or a legal or safety matter." };
    }
    case "scenario": {
      const preset = SCENARIO_PRESETS.find((p) => p.key === input.preset);
      const shock = preset ? preset.shock : mergeShock({ ...NO_SHOCK, ...input });
      const r = runScenario(ds, scope, shock);
      const f = (x: typeof r.base) => ({ noi12m: r0(x.noi), value: r0(x.value), debt: r0(x.debt), equity: r0(x.equity), ltv: r4(x.ltv), icr: r4(x.icr), dscr: r4(x.dscr), debtYield: r4(x.debtYield), covenantsBroken: x.breaches, equityToCureLtv: r0(x.equityToCure) });
      return { ...meta, scenario: preset ? preset.name.en : "custom", shock, today: f(r.base), inScenario: f(r.stressed),
        loans: r.loans.map((l) => ({ name: l.name, ltv: [r4(l.base.ltv), r4(l.stressed.ltv)], icr: [r4(l.base.icr), r4(l.stressed.icr)], covenantsBroken: l.stressed.breaches })),
        tenantsLost: r.lostTenants.map((t) => tn(t.key, t.label)), method: "Values follow NOI at each property's yield, then the yield shift. Extra interest only on floating debt not hedged." };
    }
    case "risk_factors": {
      const x = riskFactors(ds, scope, settings);
      return { ...meta, today: { noi12m: r0(x.base.noi), value: r0(x.base.value), equity: r0(x.base.equity) }, leverageMultiple: r4(x.leverageMultiple),
        factors: x.rows.map((r) => ({ factor: r.name.en, badMove: r.downLabel, equityChange: r0(r.down.equity), equityChangePct: r4(r.equityPct), noiChange: r0(r.down.noi), ltvAfter: r4(r.down.ltv), icrAfter: r4(r.down.icr), goodMove: r.upLabel || null, goodEquityChange: r.up ? r0(r.up.equity) : null })),
        concentration: Object.fromEntries(Object.entries(x.exposures).map(([k, v]) => [k, v.slice(0, 6).map((e) => ({ key: e.key, share: r4(e.pct) }))])) };
    }
    case "liquidity": {
      const ls = await liquiditySettings(ctx);
      const months = [12, 24, 36].includes(Number(input.months)) ? Number(input.months) : 24;
      const r = liquidityForecast(ds, scope, { ...DEFAULT_LIQUIDITY, openingCash: ls.openingCash, minimumCash: ls.minimumCash, months }, settings);
      return { ...meta, openingCash: ls.openingCash, openingCashEnteredOn: ls.openingOn, minimumCash: ls.minimumCash, lowest: { month: r.lowest.month, cash: r0(r.lowest.cash) }, firstMonthBelowMinimum: r.firstBelowMinimum,
        netNext12m: r0(r.netYear), loansEnding: r0(r.balloons), refinanced: r0(r.refinanced), collectionRateUsed: r4(r.collectionRate),
        months: r.months.map((m) => ({ month: m.month, collected: r0(m.collected), costs: r0(m.opex + m.capex), debtService: r0(m.interest + m.principal + m.balloon - m.refinanced), cash: r0(m.cash) })),
        note: ls.openingCash ? undefined : "No cash has been entered for today, so the balance starts at 0." };
    }
    case "performance": {
      const prev = await getDataset(ctx.orgId, ctx.userId, addMonths(asOf, -12));
      const a = performanceAttribution(ds, prev, scope);
      return { ...meta, from: a.from, to: a.to, totalReturn: r4(a.total.totalReturn), incomeReturn: r4(a.total.incomeReturn), capitalReturn: r4(a.total.capitalReturn), returnOnEquityAfterInterest: r4(a.levered.returnOnEquity),
        properties: a.rows.map((r) => ({ name: r.name, total: r4(r.totalReturn), income: r4(r.incomeReturn), capital: r4(r.capitalReturn), weight: r4(r.weight), contribution: r4(r.contribution) })),
        byType: a.byType.map((s) => ({ type: s.key, total: r4(s.totalReturn), weight: r4(s.weight), vsAverage: r4(s.relative) })),
        contractedRentYear: { start: r0(a.rentBridge.start), leasesEnded: r0(a.rentBridge.ended), newLettings: r0(a.rentBridge.added), rentChanges: r0(a.rentBridge.changed), end: r0(a.rentBridge.end) },
        noiBridge: Object.fromEntries(Object.entries(a.noiBridge).map(([k, v]) => [k, r0(v)])), leftOut: a.missing };
    }
    case "debt": {
      const d = debtAnalysis(ds, scope, settings);
      return { ...meta, total: r0(d.total), averageRate: r4(d.averageRate), averageYearsLeft: r4(d.averageYears), fixedShare: r4(d.fixedShare), hedgedShare: r4(d.hedgedShare), floatingNotHedged: r0(d.floatingOpen), interestYear: r0(d.interest), interestIfRatesUp: { "1pt": r0(d.interestUp.up1), "2pt": r0(d.interestUp.up2), "3pt": r0(d.interestUp.up3) },
        loans: d.loans.map((l) => ({ name: l.name, lender: l.lender, balance: r0(l.balance), rate: r4(l.rate), rateType: l.rateType, maturity: l.maturity, hedgedShare: r4(l.balance ? l.hedged / l.balance : null),
          tests: l.tests.map((t) => ({ test: t.kind, from: t.source, line: t.threshold, now: r4(t.actual), headroom: r4(t.headroom), valueCanFall: r4(t.valueFall), noiCanFall: r4(t.noiFall), ratesCanRise: r4(t.rateRise) })) })),
        maturitiesByYear: d.ladder.map((x) => ({ year: x.year, scheduled: r0(x.scheduled), atLoanEnd: r0(x.final) })) };
    }
    case "optimisation": {
      const o = portfolioOptimization(ds, scope, settings, { repayCash: Number(input.repayCash) || 0 });
      return { ...meta, costOfDebt: r4(o.costOfDebt),
        properties: o.reviews.map((r) => ({ name: r.name, verdict: r.verdict, yield: r4(r.yield), yieldAfterExpectedLoss: r4(r.riskAdjustedYield), cashOnEquity: r4(r.cashOnEquity), emptyShare: r4(r.vacancyShare), reasons: r.reasons.map((x) => x.en) })),
        ifSold: o.sales.map((s) => ({ name: s.name, cashFreed: r0(s.cashFree), ltvAfter: r4(s.after.ltv), icrAfter: r4(s.after.icr) })),
        repayment: o.repayment.cash ? { steps: o.repayment.steps.map((s) => ({ loan: s.name, amount: r0(s.amount), why: s.why, interestSavedYear: r0(s.interestSaved) })), ltvAfter: r4(o.repayment.after.ltv) } : null,
        improvements: o.opportunities.slice(0, 12).map((x) => ({ kind: x.kind, property: x.propertyName, unit: x.label || null, yearly: r0(x.yearly), valueAdded: r0(x.valueUplift) })) };
    }
  }
  return { error: `Unknown tool ${name}` };
}

export interface ChatTurn { role: "user" | "assistant"; content: string }

const system = (ctx: Ctx, mask: boolean) => `You are Ask Trackr, the assistant inside Trackr, a property portfolio platform used by owners, asset managers and lenders.
Organization: ${ctx.orgName}. Reporting currency: ${ctx.currency}. Today: ${today()}.
Rules:
- Every number in your answer must come from a tool result in this conversation. Never estimate, extrapolate or invent figures. If the tools do not have it, say what is missing and where in Trackr it is entered.
- Call the tools you need first; prefer one or two well-chosen calls.
- Fractions in tool results are shares: 0.065 is 6.5%. Money is in the reporting currency unless a currency is given.
- Answer in ${ctx.locale === "ro" ? "Romanian" : "English"}, unless the user writes in another language. Be brief and plain: the answer first, then two to five short bullet points with the figures behind it. No headings.
- Explain what a figure means for a decision when asked, but do not give investment, legal or tax advice; say a professional should confirm such decisions.
- You cannot change data, send messages or take actions. Say where in Trackr the user can do it (for example Tenants, Risks, Analysis, Loans).
${mask ? "- Tenant names are replaced with labels such as Tenant 1 for privacy. Use those labels." : ""}`;

/** One question: lets the model call tools until it can answer, at most six rounds. */
export async function ask(ctx: Ctx, history: ChatTurn[], mask: boolean): Promise<{ answer: string; tools: string[] }> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error("AI is not set up on this server.");
  const base = (process.env.ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com").replace(/\/$/, "");
  const messages: { role: "user" | "assistant"; content: unknown }[] = history.slice(-12).map((t) => ({ role: t.role, content: t.content.slice(0, 4000) }));
  const used: string[] = [];
  for (let round = 0; round < 6; round++) {
    const res = await fetch(`${base}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: aiModel(), max_tokens: 1500, system: system(ctx, mask), tools: TOOLS, messages }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`The AI service answered ${res.status}: ${text}`);
    }
    const body = (await res.json()) as { content: ({ type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Json })[]; stop_reason: string };
    messages.push({ role: "assistant", content: body.content });
    const calls = body.content.filter((c): c is { type: "tool_use"; id: string; name: string; input: Json } => c.type === "tool_use");
    if (body.stop_reason !== "tool_use" || calls.length === 0) {
      const answer = body.content.filter((c): c is { type: "text"; text: string } => c.type === "text").map((c) => c.text).join("\n").trim();
      return { answer: answer || "–", tools: used };
    }
    const results = [];
    for (const c of calls) {
      used.push(c.name);
      let out: Json;
      try {
        out = await runTool(ctx, c.name, c.input ?? {}, mask);
      } catch (err) {
        out = { error: err instanceof Error ? err.message : String(err) };
      }
      results.push({ type: "tool_result", tool_use_id: c.id, content: JSON.stringify(out).slice(0, 60_000) });
    }
    messages.push({ role: "user", content: results });
  }
  return { answer: ctx.locale === "ro" ? "Întrebarea a cerut prea mulți pași. Încearcă una mai precisă." : "That question needed too many steps. Try a narrower one.", tools: used };
}


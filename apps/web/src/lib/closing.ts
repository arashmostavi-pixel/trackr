import { gunzipSync, gzipSync } from "node:zlib";
import { schema, type Tx } from "@trackr/db";
import { addMonths, covenantViews, type Dashboard, dataChecks, dataCompleteness, type FindingGroup, loanBalance, monthEnd, type MonthlyReport, monthlyReport, today } from "@trackr/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";
import { getDashboard, getDataset, getRuleConfigs } from "./data";
import { loadTodo } from "./todo";

/** Everything the monthly report prints, as plain data, so a closed month can be kept exactly as it was. */
export interface ReportData {
  dash: Dashboard;
  prev: Dashboard;
  report: MonthlyReport;
  groups: FindingGroup[];
  checks: ReturnType<typeof dataChecks>;
  clean: number;
  total: number;
  propertyNames: [string, string][];
  loans: { id: string; name: string; lender: string; rate: number | null; maturity: string; balance: number }[];
  covenants: ReturnType<typeof covenantViews>;
  tracksPayments: boolean;
}

/**
 * The report from today's records. It reads them as they stood when the day after the month
 * began, so the month's last day counts in full.
 */
export async function buildReport(ctx: Ctx, month: string): Promise<ReportData> {
  const asOf = `${addMonths(`${month}-01`, 1).slice(0, 7)}-01`;
  const [ds, dash, prev, configs] = await Promise.all([
    getDataset(ctx.orgId, ctx.userId, asOf),
    getDashboard(ctx.orgId, ctx.userId, asOf),
    getDashboard(ctx.orgId, ctx.userId, addMonths(asOf, -12)),
    getRuleConfigs(ctx.orgId, ctx.userId),
  ]);
  const { groups } = await loadTodo(ctx, ds, dash, configs);
  const checks = dataChecks(ds);
  const { clean, total } = dataCompleteness(ds, checks);
  return {
    dash, prev, groups, checks, clean, total,
    report: monthlyReport(ds, dash),
    propertyNames: ds.properties.map((p) => [p.id, p.name]),
    loans: ds.loans.map((l) => ({ id: l.id, name: l.name, lender: l.lender, rate: l.rate ?? null, maturity: l.maturity, balance: loanBalance(l, ds.asOf) })).filter((l) => l.balance > 0.5),
    covenants: covenantViews(ds),
    tracksPayments: ds.tracksPayments,
  };
}

export interface ClosedMonth { id: string; month: string; closedAt: Date; closedBy: string | null; data: ReportData }

const live = (month: string) => and(eq(schema.monthClose.month, month), isNull(schema.monthClose.deletedAt));

export async function readClosed(ctx: Ctx, month: string): Promise<ClosedMonth | null> {
  return inOrg(ctx, async (tx) => {
    const [c] = await tx.select().from(schema.monthClose).where(live(month));
    if (!c) return null;
    const [b] = await tx.select({ data: schema.fileBlob.data }).from(schema.fileBlob).where(eq(schema.fileBlob.id, c.blobId));
    return b ? { id: c.id, month: c.month, closedAt: c.closedAt, closedBy: c.closedBy, data: JSON.parse(gunzipSync(b.data).toString()) as ReportData } : null;
  });
}

/** Whether each of these months is closed, and when, without reading the figures. */
export async function closedMonths(tx: Tx): Promise<Map<string, { closedAt: Date; closedBy: string | null }>> {
  const rows = await tx.select({ month: schema.monthClose.month, closedAt: schema.monthClose.closedAt, closedBy: schema.monthClose.closedBy }).from(schema.monthClose).where(isNull(schema.monthClose.deletedAt));
  return new Map(rows.map((r) => [r.month, r]));
}

/** Keeps the month's report as it stands now. False when the month has not ended or is already closed. */
export async function closeMonth(ctx: Ctx, month: string): Promise<boolean> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || monthEnd(`${month}-01`) >= today()) return false;
  const data = await buildReport(ctx, month);
  if (data.propertyNames.length === 0) return false;
  return inOrg(ctx, async (tx) => {
    const [had] = await tx.select({ id: schema.monthClose.id }).from(schema.monthClose).where(live(month));
    if (had) return false;
    const [blob] = await tx.insert(schema.fileBlob).values({ orgId: ctx.orgId, data: gzipSync(JSON.stringify(data)) }).returning({ id: schema.fileBlob.id });
    await tx.insert(schema.monthClose).values({ orgId: ctx.orgId, month, blobId: blob!.id, closedBy: ctx.userName ?? null });
    return true;
  });
}

export async function reopenMonth(ctx: Ctx, month: string) {
  await inOrg(ctx, (tx) => tx.update(schema.monthClose).set({ deletedAt: new Date() }).where(live(month)));
}

export interface Drift { key: "noi" | "collected" | "arrears" | "occupancy" | "value" | "debt"; was: number | null; now: number | null }

/** The main figures of a closed month that today's records would give differently. */
export function driftOf(was: ReportData, now: ReportData): Drift[] {
  const of = (d: ReportData): Record<Drift["key"], number | null> => ({
    noi: d.report.portfolio.month.noi, collected: d.report.collections.month.collected, arrears: d.dash.portfolio.arrears.total,
    occupancy: d.dash.portfolio.occPhysical, value: d.dash.portfolio.gav, debt: d.dash.portfolio.debt,
  });
  const a = of(was);
  const b = of(now);
  return (Object.keys(a) as Drift["key"][])
    .filter((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) >= (k === "occupancy" ? 0.0005 : 0.5) || (a[k] == null) !== (b[k] == null))
    .map((key) => ({ key, was: a[key], now: b[key] }));
}

/** What was entered or changed after the close with a date in that month or before it. */
export async function changesSince(ctx: Ctx, c: ClosedMonth): Promise<Record<string, number>> {
  const end = monthEnd(`${c.month}-01`);
  const r = await inOrg(ctx, (tx) => tx.execute<{ kind: string; n: number }>(sql`
    select entity_type as kind, count(distinct entity_id)::int as n from audit_log
    where at > ${c.closedAt.toISOString()}::timestamptz and (
      (entity_type = 'payment' and least(before->>'received_on', after->>'received_on') <= ${end})
      or (entity_type = 'expense' and least(before->>'service_from', after->>'service_from') <= ${end})
      or (entity_type = 'charge' and least(before->>'period_from', after->>'period_from') <= ${end})
      or (entity_type = 'valuation' and least(before->>'valuation_date', after->>'valuation_date') <= ${end})
      or (entity_type = 'lease_version' and least(before->>'effective_from', after->>'effective_from') <= ${end}))
    group by 1`));
  return Object.fromEntries(r.rows.map((x) => [x.kind, x.n]));
}

/**
 * GDPR erasure reaches closed months too: every mention of the person in a kept report is
 * replaced. The figures stay.
 */
export async function eraseFromClosed(tx: Tx, name: string) {
  if (!name.trim()) return;
  const word = new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu");
  const scrub = (v: unknown): unknown =>
    typeof v === "string" ? v.replace(word, "Anonymised tenant")
      : Array.isArray(v) ? v.map(scrub)
        : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)])) : v;
  // Reopened months keep their row, so they are cleaned as well.
  const rows = await tx.select({ id: schema.fileBlob.id, data: schema.fileBlob.data }).from(schema.monthClose).innerJoin(schema.fileBlob, eq(schema.fileBlob.id, schema.monthClose.blobId));
  for (const r of rows) await tx.update(schema.fileBlob).set({ data: gzipSync(JSON.stringify(scrub(JSON.parse(gunzipSync(r.data).toString())))) }).where(eq(schema.fileBlob.id, r.id));
}

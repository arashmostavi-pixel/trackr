import { schema } from "@trackr/db";
import { DEFAULT_LIQUIDITY, mergeShock, SCENARIO_PRESETS, type Scenario, type Shock } from "@trackr/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type Ctx, inOrg, readPeriod } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { getRiskSettings } from "@/lib/risk-store";

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => {
  const v = sp[k];
  return Array.isArray(v) ? v[0] : v;
};
const UUID = /^[0-9a-f-]{36}$/i;

/** The data every analysis page needs: the dataset, the scope (portfolio or one property) and the organization's settings. */
export async function loadAnalysis(ctx: Ctx, sp: SP) {
  const period = readPeriod(sp);
  const [ds, settings] = await Promise.all([getDataset(ctx.orgId, ctx.userId, period.asOf), getRiskSettings(ctx)]);
  const pid = one(sp, "property");
  const property = pid && UUID.test(pid) ? ds.properties.find((p) => p.id === pid) ?? null : null;
  const scope = property ? new Set([property.id]) : undefined;
  return { ds, settings, period, property, scope, dash: () => getDashboard(ctx.orgId, ctx.userId, period.asOf) };
}

/** A percentage typed by a person ("-10", "1,5") as a fraction; empty is 0. */
export function pctParam(sp: SP, k: string, min: number, max: number): number {
  const raw = one(sp, k);
  if (raw == null || raw.trim() === "") return 0;
  const n = Number(raw.replace(",", ".").replace("%", ""));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) / 100 : 0;
}

/** A shock from the page address: a preset key, a saved scenario id, or the custom fields. */
export function shockFromParams(sp: SP, saved: SavedScenario[]): { key: string; shock: Shock; custom: boolean } {
  const key = one(sp, "s") ?? "severe";
  const preset = SCENARIO_PRESETS.find((p) => p.key === key);
  if (preset) return { key, shock: preset.shock, custom: false };
  const mine = saved.find((x) => x.key === key);
  if (mine) return { key, shock: mine.shock, custom: false };
  return {
    key: "custom",
    custom: true,
    shock: mergeShock({
      rent: pctParam(sp, "rent", -90, 100), vacancy: pctParam(sp, "vac", 0, 90), yieldShift: pctParam(sp, "yld", -5, 10), value: pctParam(sp, "val", -90, 100),
      rate: pctParam(sp, "rate", -5, 15), costs: pctParam(sp, "cost", -50, 200), fx: pctParam(sp, "fx", -60, 60), topTenants: Number(one(sp, "top") ?? 0) || 0,
    }),
  };
}

export const shockQuery = (s: Shock) => {
  const q = new URLSearchParams({ s: "custom" });
  const put = (k: string, v: number) => v && q.set(k, String(+(v * 100).toFixed(2)));
  put("rent", s.rent); put("vac", s.vacancy); put("yld", s.yieldShift); put("val", s.value); put("rate", s.rate); put("cost", s.costs); put("fx", s.fx);
  if (s.topTenants) q.set("top", String(s.topTenants));
  return q.toString();
};

export interface SavedScenario extends Scenario { saved: true }

const SCENARIOS_KEY = "analysis.scenarios";
const LIQUIDITY_KEY = "analysis.liquidity";

async function readSetting(ctx: Pick<Ctx, "orgId" | "userId">, key: string): Promise<unknown> {
  const [row] = await inOrg(ctx, (tx) => tx.select({ v: schema.orgSetting.value }).from(schema.orgSetting).where(and(eq(schema.orgSetting.key, key), isNull(schema.orgSetting.deletedAt))));
  return row?.v ?? null;
}

export async function writeSetting(ctx: Pick<Ctx, "orgId" | "userId">, key: string, value: unknown) {
  await inOrg(ctx, (tx) =>
    tx.insert(schema.orgSetting).values({ orgId: ctx.orgId, key, value })
      .onConflictDoUpdate({ target: [schema.orgSetting.orgId, schema.orgSetting.key], set: { value, deletedAt: null } }),
  );
}

/** Scenarios the organization has saved, at most 8. */
export async function savedScenarios(ctx: Pick<Ctx, "orgId" | "userId">): Promise<SavedScenario[]> {
  const raw = await readSetting(ctx, SCENARIOS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 8).flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const r = x as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.slice(0, 80) : "";
    if (!name || typeof r.key !== "string" || !/^my-[a-z0-9]{6,12}$/.test(r.key)) return [];
    return [{ key: r.key, name: { en: name, ro: name }, note: { en: "", ro: "" }, shock: mergeShock(r.shock), saved: true as const }];
  });
}

export async function saveScenarioList(ctx: Pick<Ctx, "orgId" | "userId">, list: { key: string; name: string; shock: Shock }[]) {
  await writeSetting(ctx, SCENARIOS_KEY, list.slice(0, 8));
}

export interface LiquiditySettings { openingCash: number; minimumCash: number; openingOn: string | null }

/** What the connected and uploaded bank accounts hold together, and the date of the oldest balance counted. */
export async function bankCash(ctx: Pick<Ctx, "orgId" | "userId" | "currency">): Promise<{ cash: number; on: string | null; accounts: number }> {
  const r = await inOrg(ctx, async (tx) => (await tx.execute<{ cash: number; on: string | null; n: number; [k: string]: unknown }>(sql`
    select coalesce(sum(app.convert(balance, currency, ${ctx.currency}, current_date)), 0)::float8 as cash, min(balance_at)::date::text as on, count(*)::int as n
    from bank_account where deleted_at is null and balance is not null`)).rows[0]!);
  return { cash: Math.round(r.cash), on: r.on, accounts: r.n };
}

export async function liquiditySettings(ctx: Pick<Ctx, "orgId" | "userId">): Promise<LiquiditySettings> {
  const r = ((await readSetting(ctx, LIQUIDITY_KEY)) ?? {}) as Record<string, unknown>;
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return { openingCash: n(r.openingCash, DEFAULT_LIQUIDITY.openingCash), minimumCash: n(r.minimumCash, DEFAULT_LIQUIDITY.minimumCash), openingOn: typeof r.openingOn === "string" ? r.openingOn : null };
}

export const saveLiquiditySettings = (ctx: Pick<Ctx, "orgId" | "userId">, s: LiquiditySettings) => writeSetting(ctx, LIQUIDITY_KEY, s);

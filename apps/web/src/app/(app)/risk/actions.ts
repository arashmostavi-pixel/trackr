"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DEFAULT_RISK_SETTINGS, LEASING_GROUPS, mergeRiskSettings, RISK_TAB_INDICATORS } from "@trackr/domain";
import { and, isNull } from "drizzle-orm";
import { assertAdmin, assertWrite, inOrg, requireCtx } from "@/lib/context";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EPC = ["A+", "A", "B", "C", "D", "E", "F", "G"] as const;
const SEISMIC = ["RsI", "RsII", "RsIII", "RsIV", "not_assessed"] as const;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
/** Accepts 1,000,000.50 / 1.000.000,50 / 1.200.000 / 5,5 / 2.10 as numbers. */
function numOf(raw: string): number | null {
  let s = raw.replace(/[\s€]|RON|EUR|%/gi, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lastComma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
/** "yes", "no" or "" (not known) from a three-way select. */
const triState = (v: string) => (v === "yes" ? true : v === "no" ? false : null);
const fail = (path: string, msg: string): never => redirect(`${path}?error=${encodeURIComponent(msg)}#profile`);

/** Saves one property's risk profile: energy, seismic, flood, insurance and fire safety. Empty means not known. */
export async function saveRiskProfileAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "propertyId");
  if (!UUID.test(id)) throw new Error("Unknown property");
  const back = `/risk/${id}`;
  const epc = EPC.find((x) => x === str(formData, "epcClass")) ?? null;
  const seismic = SEISMIC.find((x) => x === str(formData, "seismicClass")) ?? null;
  const energy = numOf(str(formData, "energy"));
  const year = numOf(str(formData, "yearBuilt"));
  const sumInsured = numOf(str(formData, "sumInsured"));
  const insuranceEndsOn = str(formData, "insuranceEndsOn");
  const currency = str(formData, "currency") === "RON" ? "RON" : "EUR";
  if (energy != null && (energy < 0 || energy > 2000)) fail(back, "Energy use is in kWh per sqm a year, between 0 and 2,000.");
  if (year != null && (!Number.isInteger(year) || year < 1800 || year > 2100)) fail(back, "Enter the year built as four digits, for example 1998.");
  if (sumInsured != null && sumInsured < 0) fail(back, "The sum insured cannot be negative.");
  if (insuranceEndsOn && !DATE.test(insuranceEndsOn)) fail(back, "The insurance end date is not a date.");
  await inOrg(ctx, (tx) =>
    tx.update(schema.property).set({
      epcClass: epc, seismicClass: seismic, energyKwhSqmYear: energy == null ? null : energy.toFixed(1), yearBuilt: year,
      floodZone: triState(str(formData, "floodZone")), fireSafetyPermit: triState(str(formData, "fireSafetyPermit")),
      sumInsured: sumInsured == null ? null : sumInsured.toFixed(2), sumInsuredCurrency: sumInsured == null ? null : currency,
      insuranceEndsOn: insuranceEndsOn || null,
    }).where(eq(schema.property.id, id)),
  );
  revalidatePath("/", "layout");
  redirect(`${back}?saved=1#profile`);
}

/** Sets or clears one tenant's credit grade. */
export async function saveTenantGradeAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = str(formData, "tenantId");
  const back = str(formData, "back");
  if (!UUID.test(tenantId)) throw new Error("Unknown tenant");
  const raw = str(formData, "grade");
  const grade = raw === "" ? null : Number(raw);
  if (grade != null && (!Number.isInteger(grade) || grade < 1 || grade > 5)) throw new Error("A credit grade is a whole number from 1 to 5");
  const source = str(formData, "source").slice(0, 120) || null;
  await inOrg(ctx, (tx) =>
    tx.update(schema.tenant).set({ creditGrade: grade, creditGradeOn: grade == null ? null : today(), creditSource: grade == null ? null : source }).where(eq(schema.tenant.id, tenantId)),
  );
  revalidatePath("/", "layout");
  redirect(`${/^\/risk\/[0-9a-f-]{36}$/i.test(back) ? back : "/risk"}?graded=1#tenants`);
}

const STAGES = ["none", "contacted", "negotiating", "heads_of_terms", "signed", "lost"] as const;
const safeBack = (b: string) => (/^\/risk(\/[0-9a-f-]{36}){0,2}$/i.test(b) ? b : "/risk");

/** Records where a lease renewal stands. The Risks tab uses it for the chance the tenant stays and for the action plan. */
export async function saveRenewalStageAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const leaseId = str(formData, "leaseId");
  if (!UUID.test(leaseId)) throw new Error("Unknown lease");
  const stage = STAGES.find((x) => x === str(formData, "stage")) ?? "none";
  const back = safeBack(str(formData, "back"));
  await inOrg(ctx, async (tx) => {
    const [hit] = await tx.select().from(schema.leasingActivity).where(and(eq(schema.leasingActivity.leaseId, leaseId), eq(schema.leasingActivity.kind, "renewal"), isNull(schema.leasingActivity.deletedAt)));
    if (hit) await tx.update(schema.leasingActivity).set({ stage, updatedOn: today() }).where(eq(schema.leasingActivity.id, hit.id));
    else await tx.insert(schema.leasingActivity).values({ orgId: ctx.orgId, leaseId, kind: "renewal", stage, updatedOn: today() });
  });
  revalidatePath("/", "layout");
  redirect(`${back}?stage=1#plan`);
}

/**
 * Saves the organization's targets, lender limits, leasing assumptions, default rates and lead
 * times. Percentages are typed as percentages. A value equal to Trackr's default is not stored,
 * so later changes to the defaults still reach it.
 */
export async function saveRiskSettingsAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const d = DEFAULT_RISK_SETTINGS;
  const pctIn = (k: string) => { const n = numOf(str(formData, k)); return n == null ? null : n / 100; };
  const plain = (k: string) => numOf(str(formData, k));
  const thresholds: Record<string, { warn: number; bad?: number }> = {};
  for (const i of RISK_TAB_INDICATORS) {
    const read = (k: string) => (i.format === "pct" ? pctIn(k) : plain(k));
    const warn = read(`t_${i.key}`);
    const bad = i.kind === "limit" ? read(`b_${i.key}`) : null;
    if (warn == null) continue;
    if (warn === i.warn && (bad == null || bad === i.bad)) continue;
    thresholds[i.key] = { warn, ...(bad != null ? { bad } : {}) };
  }
  const leasing: Record<string, Record<string, number>> = {};
  for (const g of LEASING_GROUPS) {
    const x = { renewal: pctIn(`l_${g}_renewal`), downtime: plain(`l_${g}_downtime`), freeRent: plain(`l_${g}_freeRent`), lettingCost: pctIn(`l_${g}_lettingCost`) };
    const kept: Record<string, number> = {};
    for (const [k, v] of Object.entries(x)) if (v != null && v !== (d.leasing[g] as unknown as Record<string, number>)[k]) kept[k] = v;
    if (Object.keys(kept).length) leasing[g] = kept;
  }
  const pd: Record<string, number> = {};
  for (const k of ["g1", "g2", "g3", "g4", "g5", "unrated"] as const) { const v = pctIn(`pd_${k}`); if (v != null && v !== d.pd[k]) pd[k] = v; }
  const raw = {
    thresholds, leasing, pd,
    recoveryMonths: plain("recoveryMonths") ?? d.recoveryMonths,
    talkMonths: { commercial: plain("talkCommercial") ?? d.talkMonths.commercial, residential: plain("talkResidential") ?? d.talkMonths.residential },
    refiLeadMonths: plain("refiLeadMonths") ?? d.refiLeadMonths,
  };
  // mergeRiskSettings drops anything out of range; store only what it keeps.
  const clean = mergeRiskSettings(raw);
  const stored = { ...raw, recoveryMonths: clean.recoveryMonths, talkMonths: clean.talkMonths, refiLeadMonths: clean.refiLeadMonths };
  await inOrg(ctx, (tx) => tx.update(schema.organization).set({ riskSettings: stored }).where(eq(schema.organization.id, ctx.orgId)));
  revalidatePath("/", "layout");
  redirect("/risk/settings?saved=1");
}

export async function resetRiskSettingsAction() {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  await inOrg(ctx, (tx) => tx.update(schema.organization).set({ riskSettings: null }).where(eq(schema.organization.id, ctx.orgId)));
  revalidatePath("/", "layout");
  redirect("/risk/settings?reset=1");
}

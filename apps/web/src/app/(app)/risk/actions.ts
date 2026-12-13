"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";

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

"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { amendLease, ensureCharges } from "@trackr/importer";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = schema.propertyType.enumValues;
const USES = schema.unitUse.enumValues;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const dateOf = (f: FormData, k: string) => (DATE.test(str(f, k)) ? str(f, k) : null);
const go = (path: string, q: Record<string, string>, hash = ""): never => redirect(`${path}?${new URLSearchParams(q)}${hash}`);
function numOf(raw: string): number | null {
  let s = raw.replace(/[\s€]|RON|EUR|%|mp|sqm/gi, "");
  if (!s) return null;
  const c = s.lastIndexOf(","), d = s.lastIndexOf(".");
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (c >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const m2 = (n: number) => n.toFixed(2);

/** Property details, purchase price, a new current value and the market rent, from one form. */
export async function savePropertyAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/properties");
  const back = `/properties/${id}/edit`;
  const name = str(formData, "name");
  if (!name) go(back, { error: "The property needs a name." });
  const cost = numOf(str(formData, "acquisitionCost"));
  const value = numOf(str(formData, "value"));
  const erv = numOf(str(formData, "erv"));
  const land = numOf(str(formData, "landAreaSqm"));
  const valueDate = dateOf(formData, "valueDate") ?? today();
  if (value != null && value <= 0) go(back, { error: "The value must be above zero." });
  if (valueDate > today()) go(back, { error: "The value date cannot be in the future." });
  const currency = str(formData, "currency") === "RON" ? "RON" : "EUR";
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.property).set({
      name, type: TYPES.find((t) => t === str(formData, "type")) ?? undefined, address: str(formData, "address") || null, city: str(formData, "city") || null,
      acquisitionDate: dateOf(formData, "acquisitionDate"), acquisitionCost: cost == null ? null : m2(cost), acquisitionCurrency: cost == null ? null : currency,
      landAreaSqm: land == null ? null : m2(land),
    }).where(eq(schema.property.id, id));
    if (value != null) {
      const [same] = await tx.select().from(schema.valuation).where(and(eq(schema.valuation.propertyId, id), eq(schema.valuation.valuationDate, valueDate), isNull(schema.valuation.deletedAt)));
      const kind = str(formData, "valueKind") === "external" ? "external" : "internal";
      if (same) await tx.update(schema.valuation).set({ value: m2(value), currency, kind, valuer: str(formData, "valuer") || null }).where(eq(schema.valuation.id, same.id));
      else await tx.insert(schema.valuation).values({ orgId: ctx.orgId, propertyId: id, valuationDate: valueDate, value: m2(value), currency, kind, valuer: str(formData, "valuer") || null });
    }
    if (erv != null && erv > 0) {
      const from = today();
      const [same] = await tx.select().from(schema.marketRent).where(and(eq(schema.marketRent.propertyId, id), isNull(schema.marketRent.unitId), isNull(schema.marketRent.useType), eq(schema.marketRent.validFrom, from), isNull(schema.marketRent.deletedAt)));
      if (same) await tx.update(schema.marketRent).set({ ervPerSqmMonth: m2(erv), currency }).where(eq(schema.marketRent.id, same.id));
      else await tx.insert(schema.marketRent).values({ orgId: ctx.orgId, propertyId: id, ervPerSqmMonth: m2(erv), currency, validFrom: from, source: "manual" });
    }
  });
  revalidatePath("/", "layout");
  go(`/properties/${id}`, { saved: "1" });
}

export async function deleteValuationAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const vid = str(formData, "valuationId");
  if (UUID.test(vid)) await inOrg(ctx, (tx) => tx.update(schema.valuation).set({ deletedAt: new Date() }).where(eq(schema.valuation.id, vid)));
  revalidatePath("/", "layout");
  redirect(UUID.test(id) ? `/properties/${id}/edit#values` : "/properties");
}

/** Unit details: name, use, whether it can be let, its area (from today) and its own market rent. */
export async function saveUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const propertyId = str(formData, "propertyId");
  const unitId = str(formData, "unitId");
  if (!UUID.test(propertyId) || !UUID.test(unitId)) redirect("/properties");
  const back = `/properties/${propertyId}`;
  const code = str(formData, "code");
  const area = numOf(str(formData, "area"));
  const erv = numOf(str(formData, "erv"));
  if (!code) go(back, { unit: unitId, error: "The unit needs a name." }, "#unit");
  if (area != null && area <= 0) go(back, { unit: unitId, error: "The area must be above zero." }, "#unit");
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.unit).set({ code, useType: USES.find((u) => u === str(formData, "useType")) ?? undefined, lettable: formData.get("lettable") === "on" }).where(eq(schema.unit.id, unitId));
    const from = today();
    if (area != null) {
      const [curArea] = await tx.select().from(schema.unitArea).where(and(eq(schema.unitArea.unitId, unitId), isNull(schema.unitArea.validTo), isNull(schema.unitArea.deletedAt)));
      if (!curArea) await tx.insert(schema.unitArea).values({ orgId: ctx.orgId, unitId, glaSqm: m2(area), validFrom: from });
      else if (Math.abs(Number(curArea.glaSqm) - area) > 0.005) {
        if (curArea.validFrom >= from) await tx.update(schema.unitArea).set({ glaSqm: m2(area) }).where(eq(schema.unitArea.id, curArea.id));
        else {
          await tx.update(schema.unitArea).set({ validTo: new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) }).where(eq(schema.unitArea.id, curArea.id));
          await tx.insert(schema.unitArea).values({ orgId: ctx.orgId, unitId, glaSqm: m2(area), validFrom: from });
        }
      }
    }
    if (erv != null && erv > 0) {
      const [same] = await tx.select().from(schema.marketRent).where(and(eq(schema.marketRent.unitId, unitId), eq(schema.marketRent.validFrom, from), isNull(schema.marketRent.deletedAt)));
      if (same) await tx.update(schema.marketRent).set({ ervPerSqmMonth: m2(erv) }).where(eq(schema.marketRent.id, same.id));
      else await tx.insert(schema.marketRent).values({ orgId: ctx.orgId, propertyId, unitId, ervPerSqmMonth: m2(erv), currency: str(formData, "currency") === "RON" ? "RON" : "EUR", validFrom: from, source: "manual" });
    }
  }).catch((e: Error) => go(back, { unit: unitId, error: /unique/i.test(`${e.message} ${(e.cause as Error | undefined)?.message ?? ""}`) ? "Another unit in this property already has that name." : e.message }, "#unit"));
  revalidatePath("/", "layout");
  go(back, { unit: unitId, saved: "1" }, "#unit");
}

/** Extend or end a lease early, or change its rent, from a date. History is kept. */
export async function changeLeaseAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const propertyId = str(formData, "propertyId");
  const unitId = str(formData, "unitId");
  const leaseId = str(formData, "leaseId");
  if (!UUID.test(propertyId) || !UUID.test(leaseId)) redirect("/properties");
  const back = `/properties/${propertyId}`;
  const from = dateOf(formData, "from") ?? today();
  const end = dateOf(formData, "end");
  const rent = numOf(str(formData, "rent"));
  const fail = (m: string) => go(back, { unit: unitId, error: m }, "#unit");
  if (!end && rent == null) fail("Enter a new end date, a new rent, or both.");
  if (rent != null && rent < 0) fail("The rent cannot be negative.");
  await inOrg(ctx, async (tx) => {
    // Ending before the change date: the change applies from the new end date.
    await amendLease(tx, { orgId: ctx.orgId, leaseId, from: end && end < from ? end : from, end, rent, asOf: today() });
    // Rent charges for this month follow the new terms; unpaid automatic charges are refreshed.
    await ensureCharges(tx, ctx.orgId, today().slice(0, 7));
  }).catch((e: Error) => fail(e.message));
  revalidatePath("/", "layout");
  go(back, { unit: unitId, saved: "lease" }, "#unit");
}

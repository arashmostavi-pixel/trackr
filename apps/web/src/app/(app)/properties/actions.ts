"use server";

import { schema } from "@trackr/db";
import { addDays, addMonths, parseCoordinates, today } from "@trackr/domain";
import { addUnit, applyRentRoll, ensureCharges, removeUnit, splitUnit, unitCodeTaken } from "@trackr/importer";
import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { fileProblem, photoProblem, storeFile } from "@/lib/files";
import { recordLeaseTerms } from "@/lib/leasing";
import { numOf } from "@/lib/parse";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = schema.propertyType.enumValues;
const USES = schema.unitUse.enumValues;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const dateOf = (f: FormData, k: string) => (DATE.test(str(f, k)) ? str(f, k) : null);
const go = (path: string, q: Record<string, string>, hash = ""): never => redirect(`${path}?${new URLSearchParams(q)}${hash}`);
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
  const where = str(formData, "coordinates");
  const spot = where ? parseCoordinates(where) : null;
  if (where && !spot) go(back, { error: "The position was not understood. Paste two numbers like 44.4268, 26.1025, or a Google Maps link, or click the map." });
  const built = str(formData, "yearBuilt") ? Number(str(formData, "yearBuilt")) : null;
  if (built != null && (!Number.isInteger(built) || built < 1500 || built > Number(today().slice(0, 4)) + 5)) go(back, { error: "The year built does not look right." });
  await inOrg(ctx, async (tx) => {
    await tx.update(schema.property).set({
      latitude: spot ? spot.lat.toFixed(6) : null, longitude: spot ? spot.lng.toFixed(6) : null, yearBuilt: built,
      ...(formData.has("legalEntityId") ? { legalEntityId: UUID.test(str(formData, "legalEntityId")) ? str(formData, "legalEntityId") : null } : {}),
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
    if (await unitCodeTaken(tx, propertyId, code, unitId)) throw new Error("Another unit in this property already has that name.");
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
  const badRent = !!str(formData, "rent") && rent == null;
  const fail = (m: string) => go(back, { unit: unitId, error: m }, "#unit");
  if (badRent) fail(ctx.locale === "ro" ? "Chiria nu este un număr." : "The rent is not a number.");
  // The form always shows the current break: emptied, the tenant gave it up.
  const breakOn = formData.has("breakOn") ? dateOf(formData, "breakOn") : undefined;
  const breakWas = str(formData, "breakWas") || null;
  if (!end && rent == null && (breakOn === undefined || breakOn === breakWas)) fail(ctx.locale === "ro" ? "Introdu o nouă dată de sfârșit, o nouă chirie sau schimbă opțiunea de reziliere." : "Enter a new end date or a new rent, or change the break option.");
  if (rent != null && rent < 0) fail(ctx.locale === "ro" ? "Chiria nu poate fi negativă." : "The rent cannot be negative.");
  await inOrg(ctx, async (tx) => {
    await recordLeaseTerms(tx, { orgId: ctx.orgId, leaseId, from, end, rent, breakOn: breakOn === breakWas ? undefined : breakOn, ro: ctx.locale === "ro" });
  }).catch((e: Error) => fail(e.message));
  revalidatePath("/", "layout");
  go(back, { unit: unitId, saved: "lease" }, "#unit");
}

const unitBack = (propertyId: string, unitId: string | null, q: Record<string, string>) =>
  go(`/properties/${propertyId}`, unitId ? { unit: unitId, ...q } : q, unitId ? "#unit" : "#add-unit");

/** Adds a unit after import, for example space the Excel did not list. */
export async function addUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const propertyId = str(formData, "propertyId");
  if (!UUID.test(propertyId)) redirect("/properties");
  const floorId = str(formData, "floorId");
  const level = numOf(str(formData, "floorLevel"));
  const id = await inOrg(ctx, (tx) =>
    addUnit(tx, {
      orgId: ctx.orgId, propertyId, code: str(formData, "code"), area: numOf(str(formData, "area")) ?? 0,
      useType: USES.find((u) => u === str(formData, "useType")) ?? null, lettable: formData.get("lettable") === "on",
      floorId: UUID.test(floorId) ? floorId : null, floorLabel: str(formData, "floorLabel") || null, floorLevel: level == null ? null : Math.round(level),
      from: dateOf(formData, "from") ?? today(), ervPerSqm: numOf(str(formData, "erv")), currency: str(formData, "currency") === "RON" ? "RON" : "EUR",
    }),
  ).catch((e: Error) => unitBack(propertyId, null, { error: e.message }));
  revalidatePath("/", "layout");
  unitBack(propertyId, id, { saved: "added" });
}

/** Splits a unit in two from a date; the tenant (if any) keeps the first part. */
export async function splitUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const propertyId = str(formData, "propertyId");
  const unitId = str(formData, "unitId");
  if (!UUID.test(propertyId) || !UUID.test(unitId)) redirect("/properties");
  const keep = numOf(str(formData, "keepArea"));
  const res = await inOrg(ctx, async (tx) => {
    const r = await splitUnit(tx, {
      orgId: ctx.orgId, unitId, from: dateOf(formData, "from") ?? today(), keepArea: keep ?? 0, newCode: str(formData, "newCode"),
      newArea: numOf(str(formData, "newArea")), newRent: numOf(str(formData, "newRent")), asOf: today(),
    });
    if (r.leaseChanged) await ensureCharges(tx, ctx.orgId, today().slice(0, 7));
    return r;
  }).catch((e: Error) => unitBack(propertyId, unitId, { error: e.message }));
  revalidatePath("/", "layout");
  unitBack(propertyId, res.newUnitId, { saved: "split" });
}

/** Lets an empty unit to a tenant (new or existing) with a simple lease. */
export async function letUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const propertyId = str(formData, "propertyId");
  const unitId = str(formData, "unitId");
  if (!UUID.test(propertyId) || !UUID.test(unitId)) redirect("/properties");
  const fail = (m: string) => unitBack(propertyId, unitId, { error: m });
  const tenant = str(formData, "tenantName");
  const rent = numOf(str(formData, "rent"));
  const start = dateOf(formData, "start") ?? today();
  const end = dateOf(formData, "end");
  const vat = numOf(str(formData, "vatPct"));
  if (!tenant) fail(ctx.locale === "ro" ? "Introdu numele chiriașului." : "Enter the tenant's name.");
  if (rent == null || rent < 0) fail(ctx.locale === "ro" ? "Introdu chiria lunară ca număr." : "Enter the monthly rent as a number, for example 1,500.");
  if (!end || end <= start) fail(ctx.locale === "ro" ? "Introdu o dată de sfârșit după cea de început." : "Enter an end date after the start date.");
  const deposit = numOf(str(formData, "deposit"));
  if (str(formData, "deposit") && (deposit == null || deposit < 0)) fail(ctx.locale === "ro" ? "Garanția nu este un număr." : "The deposit is not a number.");
  const breakOn = dateOf(formData, "breakOn");
  if (breakOn && (breakOn <= start || breakOn >= end!)) fail(ctx.locale === "ro" ? "Data rezilierii trebuie să fie între începutul și sfârșitul contractului." : "The break date must fall between the start and the end of the lease.");
  const freeMonths = Math.round(numOf(str(formData, "freeMonths")) ?? 0);
  if (freeMonths < 0 || freeMonths > 36) fail(ctx.locale === "ro" ? "Lunile gratuite trebuie să fie între 0 și 36." : "Rent-free months must be between 0 and 36.");
  if (freeMonths > 0 && addMonths(start, freeMonths) > end!) fail(ctx.locale === "ro" ? "Lunile gratuite depășesc sfârșitul contractului." : "The rent-free months run past the end of the lease.");
  await inOrg(ctx, async (tx) => {
    const [u] = await tx.select().from(schema.unit).where(and(eq(schema.unit.id, unitId), eq(schema.unit.propertyId, propertyId), isNull(schema.unit.deletedAt)));
    if (!u) throw new Error("Unit not found");
    const [a] = await tx.select().from(schema.unitArea).where(and(eq(schema.unitArea.unitId, unitId), isNull(schema.unitArea.validTo), isNull(schema.unitArea.deletedAt)));
    if (!a) throw new Error("Enter the unit's area first (Unit details).");
    const r = await applyRentRoll(tx, {
      orgId: ctx.orgId, propertyId, asOf: today(),
      rows: [{
        rowNo: 1, tenantName: tenant, taxId: str(formData, "taxId").replace(/^RO/i, "").replace(/\D/g, "") || null, naturalPerson: formData.get("person") === "on",
        unitCode: u.code, area: Number(a.glaSqm), rent: rent!, serviceCharge: numOf(str(formData, "serviceCharge")) ?? 0,
        currency: str(formData, "currency") === "RON" ? "RON" : "EUR", start, end: end!, vatPct: vat, comment: null,
      }],
    });
    if (r.failed.length) throw new Error(r.failed[0]!.message);
    const cur = str(formData, "currency") === "RON" ? "RON" : "EUR";
    const [made] = (await tx.execute<{ lease: string; version: string; [k: string]: unknown }>(sql`
      select v.lease_id as lease, v.id as version from lease_unit lu join lease_version v on v.id = lu.lease_version_id
      where lu.unit_id = ${unitId}::uuid and lu.from_date = ${start}::date and lu.deleted_at is null order by lu.created_at desc limit 1`)).rows;
    if (made) {
      if (deposit) await tx.insert(schema.leaseSecurity).values({ orgId: ctx.orgId, leaseId: made.lease, kind: (["cash_deposit", "bank_guarantee", "parent_guarantee"] as const).find((k) => k === str(formData, "depositKind")) ?? "cash_deposit", amount: m2(deposit), currency: cur });
      if (breakOn) await tx.insert(schema.leaseOption).values({ orgId: ctx.orgId, leaseVersionId: made.version, kind: "break", party: "tenant", exerciseDate: breakOn });
      if (freeMonths > 0) {
        const payFrom = addMonths(start, freeMonths);
        await tx.update(schema.rentStep).set({ fromDate: payFrom }).where(and(eq(schema.rentStep.leaseVersionId, made.version), isNull(schema.rentStep.deletedAt)));
        await tx.insert(schema.rentStep).values({ orgId: ctx.orgId, leaseVersionId: made.version, fromDate: start, toDate: addDays(payFrom, -1), amountPerMonth: "0", currency: cur, kind: "rent_free" });
      }
    }
    await ensureCharges(tx, ctx.orgId, today().slice(0, 7));
  }).catch((e: Error) => fail(e.message));
  revalidatePath("/", "layout");
  unitBack(propertyId, unitId, { saved: "let" });
}

export async function removeUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const propertyId = str(formData, "propertyId");
  const unitId = str(formData, "unitId");
  if (!UUID.test(propertyId) || !UUID.test(unitId)) redirect("/properties");
  await inOrg(ctx, (tx) => removeUnit(tx, unitId)).catch((e: Error) => unitBack(propertyId, unitId, { error: e.message }));
  revalidatePath("/", "layout");
  go(`/properties/${propertyId}`, { saved: "removed" });
}


/** Adds a photo or a document to a property. Photos lose the camera's hidden notes on the way in. */
export async function uploadPropertyFileAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/properties");
  const photo = str(formData, "kind") === "photo";
  const file = formData.get("file");
  const f = file instanceof File ? file : null;
  const problem = photo ? photoProblem(f) : fileProblem(f);
  if (problem) go(`/properties/${id}`, { error: problem }, "#files");
  await inOrg(ctx, async (tx) => {
    const [p] = await tx.select({ id: schema.property.id, cover: schema.property.coverPhotoId }).from(schema.property).where(and(eq(schema.property.id, id), isNull(schema.property.deletedAt)));
    if (!p) throw new Error("Property not found");
    const att = await storeFile(tx, ctx.orgId, "property", id, f!, photo ? "photo" : "other", str(formData, "note") || null);
    if (photo && !p.cover) await tx.update(schema.property).set({ coverPhotoId: att.id }).where(eq(schema.property.id, id));
  });
  revalidatePath("/", "layout");
  go(`/properties/${id}`, { saved: photo ? "photo" : "file" }, "#files");
}

/** Chooses which photo stands at the top of the property page and on the map. */
export async function setCoverPhotoAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const photoId = str(formData, "photoId");
  if (!UUID.test(id) || !UUID.test(photoId)) redirect("/properties");
  await inOrg(ctx, async (tx) => {
    const [a] = await tx.select({ id: schema.attachment.id }).from(schema.attachment).where(and(eq(schema.attachment.id, photoId), eq(schema.attachment.entityType, "property"), eq(schema.attachment.entityId, id), eq(schema.attachment.kind, "photo"), isNull(schema.attachment.deletedAt)));
    if (a) await tx.update(schema.property).set({ coverPhotoId: a.id }).where(eq(schema.property.id, id));
  });
  revalidatePath("/", "layout");
  go(`/properties/${id}`, { saved: "cover" });
}

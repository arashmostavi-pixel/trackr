"use server";

import { schema } from "@trackr/db";
import { RESERVATION_DAYS, repriced, type SaleStage, stageDates, today } from "@trackr/domain";
import { applyRentRoll, ensureCharges, type SaleUnitType } from "@trackr/importer";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { fileProblem, storeFile } from "@/lib/files";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STAGES: SaleStage[] = ["available", "reserved", "pre_contract", "sold"];
const TYPES: SaleUnitType[] = ["apartment", "house", "commercial", "parking", "storage", "land_plot", "other"];
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const dateOf = (f: FormData, k: string) => (DATE.test(str(f, k)) ? str(f, k) : null);
const go = (path: string, q: Record<string, string>): never => redirect(`${path}?${new URLSearchParams(q)}`);

/** Accepts 1.200.000 / 1,200,000.50 / 1.200,50 / 58,4. */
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

/** Creates a development: a property of type development with its sales project. */
export async function addProjectAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const name = str(formData, "name");
  if (!name) go("/development", { error: "Give the development a name." });
  const id = await inOrg(ctx, async (tx) => {
    const [p] = await tx.insert(schema.property).values({ orgId: ctx.orgId, name, type: "development", status: "development", city: str(formData, "city") || null, address: str(formData, "address") || null }).returning({ id: schema.property.id });
    const [d] = await tx.insert(schema.developmentProject).values({
      orgId: ctx.orgId, propertyId: p!.id, name, status: "construction", totalBudget: "0", currency: str(formData, "currency") === "RON" ? "RON" : "EUR",
      exitStrategy: "sell", plannedCompletion: dateOf(formData, "plannedCompletion"),
    }).returning({ id: schema.developmentProject.id });
    return d!.id;
  });
  revalidatePath("/", "layout");
  redirect(`/development/${id}?created=1`);
}

/** Adds one unit by hand. */
export async function addUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const projectId = str(formData, "projectId");
  if (!UUID.test(projectId)) redirect("/development");
  const back = `/development/${projectId}`;
  const label = str(formData, "unitLabel");
  const price = numOf(str(formData, "listPrice"));
  if (!label) go(back, { error: "Enter the unit's name or number." });
  if (price == null || price <= 0) go(back, { error: "Enter the list price." });
  await inOrg(ctx, async (tx) => {
    const [proj] = await tx.select().from(schema.developmentProject).where(eq(schema.developmentProject.id, projectId));
    const taken = await tx.select({ l: schema.developmentSale.unitLabel }).from(schema.developmentSale).where(and(eq(schema.developmentSale.projectId, projectId), isNull(schema.developmentSale.deletedAt)));
    if (taken.some((t) => t.l.toLowerCase() === label.toLowerCase())) throw new Error(`Unit ${label} already exists.`);
    const area = numOf(str(formData, "areaSqm"));
    const rooms = numOf(str(formData, "rooms"));
    await tx.insert(schema.developmentSale).values({
      orgId: ctx.orgId, projectId, unitLabel: label, unitType: TYPES.find((t) => t === str(formData, "unitType")) ?? "apartment",
      building: str(formData, "building") || null, floor: str(formData, "floor") || null, rooms: rooms == null ? null : Math.round(rooms),
      areaSqm: area == null ? null : m2(area), listPrice: m2(price!), currency: proj?.currency ?? "EUR",
    });
  }).catch((e: Error) => go(back, { error: e.message }));
  revalidatePath(back);
  go(back, { added: label });
}

/** Quick status change from the list. Missing dates are filled with today; a sale takes the list price if none was agreed. */
export async function setStageAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const ids = formData.getAll("saleId").map(String).filter((s) => UUID.test(s));
  const stage = STAGES.find((s) => s === str(formData, "stage"));
  const back = str(formData, "back").startsWith("/development") ? str(formData, "back") : "/development";
  if (!ids.length || !stage) go(back.split("?")[0]!, { error: "Tick at least one unit and choose a status." });
  await inOrg(ctx, async (tx) => {
    const rows = await tx.select().from(schema.developmentSale).where(inArray(schema.developmentSale.id, ids));
    for (const r of rows) {
      if (r.stage === "withdrawn") continue;
      const dates = stageDates(stage!, r, today());
      await tx.update(schema.developmentSale).set({
        stage: stage!, ...dates,
        agreedPrice: stage === "available" ? null : stage === "reserved" ? r.agreedPrice : (r.agreedPrice ?? r.listPrice),
        buyerName: stage === "available" ? null : r.buyerName,
        buyerContact: stage === "available" ? null : r.buyerContact,
        depositAmount: stage === "available" ? null : r.depositAmount,
      }).where(eq(schema.developmentSale.id, r.id));
    }
  });
  revalidatePath("/", "layout");
  redirect(back);
}

/** Full edit of one unit and its sale. */
export async function saveUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/development");
  const back = `/development/unit/${id}`;
  const stage = STAGES.find((s) => s === str(formData, "stage")) ?? "available";
  const list = numOf(str(formData, "listPrice"));
  if (!str(formData, "unitLabel")) go(back, { error: "The unit needs a name." });
  if (list == null || list <= 0) go(back, { error: "Enter the list price." });
  const agreed = numOf(str(formData, "agreedPrice"));
  const deposit = numOf(str(formData, "depositAmount"));
  const collected = numOf(str(formData, "collectedToDate")) ?? 0;
  const area = numOf(str(formData, "areaSqm"));
  const outdoor = numOf(str(formData, "outdoorSqm"));
  const rooms = numOf(str(formData, "rooms"));
  const vat = numOf(str(formData, "vatPct"));
  const buyer = str(formData, "buyerName").replace(/\b[1-9]\d{12}\b/g, "").trim() || null;
  if (stage !== "available" && !buyer) go(back, { error: "Enter the buyer's name for a reserved or sold unit." });
  const projectId = await inOrg(ctx, async (tx) => {
    const [cur] = await tx.select().from(schema.developmentSale).where(eq(schema.developmentSale.id, id));
    if (!cur) throw new Error("Unit not found");
    const typed = { reservedOn: dateOf(formData, "reservedOn"), reservedUntil: dateOf(formData, "reservedUntil"), preContractOn: dateOf(formData, "preContractOn"), signedOn: dateOf(formData, "signedOn") };
    const dates = stageDates(stage, typed, today());
    if (stage === "reserved" && !typed.reservedUntil && dates.reservedOn) dates.reservedUntil = new Date(Date.parse(`${dates.reservedOn}T00:00:00Z`) + RESERVATION_DAYS * 86_400_000).toISOString().slice(0, 10);
    await tx.update(schema.developmentSale).set({
      unitLabel: str(formData, "unitLabel"), unitType: TYPES.find((t) => t === str(formData, "unitType")) ?? cur.unitType,
      building: str(formData, "building") || null, floor: str(formData, "floor") || null, rooms: rooms == null ? null : Math.round(rooms),
      areaSqm: area == null ? null : m2(area), outdoorSqm: outdoor == null ? null : m2(outdoor),
      listPrice: m2(list!), vatPct: vat == null ? null : vat.toFixed(2), stage, ...dates,
      agreedPrice: stage === "available" ? null : agreed == null ? (stage === "reserved" ? null : m2(list!)) : m2(agreed),
      buyerName: stage === "available" ? null : buyer, buyerContact: stage === "available" ? null : str(formData, "buyerContact") || null,
      depositAmount: stage === "available" || deposit == null ? null : m2(deposit), collectedToDate: m2(collected), notes: str(formData, "notes") || null,
    }).where(eq(schema.developmentSale.id, id));
    const file = formData.get("file");
    if (file instanceof File && file.size > 0) {
      const problem = fileProblem(file);
      if (problem) throw new Error(problem);
      await storeFile(tx, ctx.orgId, "sale", id, file, stage === "reserved" ? "other" : "contract", null);
    }
    return cur.projectId;
  }).catch((e: Error) => go(back, { error: e.message }));
  revalidatePath("/", "layout");
  go(`/development/${projectId}`, { saved: str(formData, "unitLabel") });
}

export async function deleteUnitAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  const projectId = str(formData, "projectId");
  if (UUID.test(id)) await inOrg(ctx, (tx) => tx.update(schema.developmentSale).set({ deletedAt: new Date() }).where(eq(schema.developmentSale.id, id)));
  revalidatePath("/", "layout");
  redirect(UUID.test(projectId) ? `/development/${projectId}` : "/development");
}

/** Changes the list price of the units still for sale by a percentage. */
export async function repriceAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const projectId = str(formData, "projectId");
  if (!UUID.test(projectId)) redirect("/development");
  const pct = numOf(str(formData, "pct"));
  const only = TYPES.find((t) => t === str(formData, "unitType")) ?? null;
  if (pct == null || pct === 0 || Math.abs(pct) > 50) go(`/development/${projectId}`, { error: "Enter a change between -50% and +50%." });
  const n = await inOrg(ctx, async (tx) => {
    const rows = await tx.select().from(schema.developmentSale).where(and(eq(schema.developmentSale.projectId, projectId), eq(schema.developmentSale.stage, "available"), isNull(schema.developmentSale.deletedAt)));
    let count = 0;
    for (const r of rows) {
      if (only && r.unitType !== only) continue;
      await tx.update(schema.developmentSale).set({ listPrice: m2(repriced(Number(r.listPrice), pct!)) }).where(eq(schema.developmentSale.id, r.id));
      count += 1;
    }
    return count;
  });
  revalidatePath("/", "layout");
  go(`/development/${projectId}`, { repriced: String(n) });
}

const USE: Record<string, "apartment" | "retail" | "parking" | "storage" | "other"> = { apartment: "apartment", house: "apartment", commercial: "retail", parking: "parking", storage: "storage" };

/**
 * Takes a unit off the market to rent it: the unit moves to a rental property (an existing one, or a
 * new "<development> – rentals"), optionally with its first lease, and leaves the sales inventory.
 */
export async function moveToRentalAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = str(formData, "id");
  if (!UUID.test(id)) redirect("/development");
  const back = `/development/unit/${id}`;
  const target = str(formData, "target");
  const tenant = str(formData, "tenantName");
  const rent = numOf(str(formData, "rent"));
  const end = dateOf(formData, "end");
  const start = dateOf(formData, "start") ?? today();
  if (tenant && (rent == null || rent <= 0 || !end)) go(back, { error: "For a lease, enter the monthly rent and the end date, or leave the tenant empty." });
  if (end && end <= start) go(back, { error: "The lease must end after it starts." });
  const res = await inOrg(ctx, async (tx) => {
    const [sale] = await tx.select().from(schema.developmentSale).where(and(eq(schema.developmentSale.id, id), isNull(schema.developmentSale.deletedAt)));
    if (!sale) throw new Error("Unit not found");
    if (sale.stage !== "available" && sale.stage !== "reserved") throw new Error("Only units still for sale can be moved to rentals. Set it back to Available first.");
    if (sale.areaSqm == null || Number(sale.areaSqm) <= 0) throw new Error("Enter the unit's area first: rentals need it.");
    const [proj] = await tx.select().from(schema.developmentProject).where(eq(schema.developmentProject.id, sale.projectId));
    const [dev] = await tx.select().from(schema.property).where(eq(schema.property.id, proj!.propertyId));
    let propertyId: string;
    if (UUID.test(target)) {
      const [p] = await tx.select().from(schema.property).where(and(eq(schema.property.id, target), isNull(schema.property.deletedAt)));
      if (!p || p.type === "development" || p.type === "land") throw new Error("Choose a rental property.");
      propertyId = p.id;
    } else {
      const name = `${dev!.name} – ${ctx.locale === "ro" ? "închirieri" : "rentals"}`;
      const [hit] = await tx.select().from(schema.property).where(and(eq(schema.property.name, name), isNull(schema.property.deletedAt)));
      propertyId = hit?.id ?? (await tx.insert(schema.property).values({
        orgId: ctx.orgId, name, type: sale.unitType === "commercial" ? "retail" : "residential", city: dev!.city, address: dev!.address, legalEntityId: dev!.legalEntityId,
      }).returning({ id: schema.property.id }))[0]!.id;
    }
    const codes = new Set((await tx.select({ c: schema.unit.code }).from(schema.unit).where(and(eq(schema.unit.propertyId, propertyId), isNull(schema.unit.deletedAt)))).map((u) => u.c.toLowerCase()));
    let code = sale.building && !sale.unitLabel.startsWith(sale.building) ? `${sale.building}-${sale.unitLabel}` : sale.unitLabel;
    for (let i = 2; codes.has(code.toLowerCase()); i++) code = `${sale.unitLabel} (${i})`;
    const area = Number(sale.areaSqm);
    const r = await applyRentRoll(tx, {
      orgId: ctx.orgId, propertyId, asOf: today(),
      rows: [tenant
        ? { rowNo: 1, tenantName: tenant, taxId: null, naturalPerson: formData.get("person") === "on", unitCode: code, area, rent: rent!, serviceCharge: numOf(str(formData, "serviceCharge")) ?? 0, currency: str(formData, "currency") === "RON" ? "RON" : "EUR", start, end: end!, vatPct: null, comment: null }
        : { rowNo: 1, tenantName: "", taxId: null, naturalPerson: false, unitCode: code, area, rent: 0, serviceCharge: 0, currency: "EUR", start: null, end: today(), vatPct: null, comment: null, vacant: true }],
    });
    if (r.failed.length) throw new Error(r.failed[0]!.message);
    const [u] = await tx.select().from(schema.unit).where(and(eq(schema.unit.propertyId, propertyId), eq(schema.unit.code, code), isNull(schema.unit.deletedAt)));
    await tx.update(schema.unit).set({ useType: USE[sale.unitType] ?? "other" }).where(eq(schema.unit.id, u!.id));
    await tx.update(schema.developmentSale).set({
      stage: "withdrawn", unitId: u!.id, reservedOn: null, reservedUntil: null, buyerName: null, buyerContact: null, depositAmount: null,
      notes: [sale.notes, `${today()}: moved to rentals (${code})`].filter(Boolean).join("\n"),
    }).where(eq(schema.developmentSale.id, id));
    if (tenant) await ensureCharges(tx, ctx.orgId, today().slice(0, 7));
    return { propertyId, unitId: u!.id };
  }).catch((e: Error) => go(back, { error: e.message }));
  revalidatePath("/", "layout");
  redirect(`/properties/${res.propertyId}?unit=${res.unitId}&moved=1#unit`);
}

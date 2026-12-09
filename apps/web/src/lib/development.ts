import { schema } from "@trackr/db";
import { type SaleRow, salesSummary, today } from "@trackr/domain";
import { and, eq, isNull } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";

export type Sale = typeof schema.developmentSale.$inferSelect;
export type Project = typeof schema.developmentProject.$inferSelect;

export const toSaleRow = (s: Sale): SaleRow => ({
  id: s.id, unitLabel: s.unitLabel, unitType: s.unitType, stage: s.stage, areaSqm: s.areaSqm == null ? null : Number(s.areaSqm), listPrice: Number(s.listPrice),
  agreedPrice: s.agreedPrice == null ? null : Number(s.agreedPrice), reservedOn: s.reservedOn, reservedUntil: s.reservedUntil, preContractOn: s.preContractOn,
  signedOn: s.signedOn, depositAmount: s.depositAmount == null ? null : Number(s.depositAmount), collected: Number(s.collectedToDate),
});

/** Natural order: A2 before A10, buildings and floors grouped. */
const TYPE_ORDER = ["apartment", "house", "commercial", "land_plot", "other", "storage", "parking"];
export const byUnit = (a: Sale, b: Sale) =>
  TYPE_ORDER.indexOf(a.unitType) - TYPE_ORDER.indexOf(b.unitType) ||
  (a.building ?? "~").localeCompare(b.building ?? "~", undefined, { numeric: true }) ||
  a.unitLabel.localeCompare(b.unitLabel, undefined, { numeric: true });

export async function loadProjects(ctx: Ctx) {
  const asOf = today();
  return inOrg(ctx, async (tx) => {
    const projects = await tx
      .select({ project: schema.developmentProject, property: schema.property })
      .from(schema.developmentProject)
      .innerJoin(schema.property, eq(schema.property.id, schema.developmentProject.propertyId))
      .where(and(isNull(schema.developmentProject.deletedAt), isNull(schema.property.deletedAt)))
      .orderBy(schema.developmentProject.name);
    const sales = await tx.select().from(schema.developmentSale).where(isNull(schema.developmentSale.deletedAt));
    return projects.map((p) => {
      const rows = sales.filter((s) => s.projectId === p.project.id);
      return { ...p, sales: rows, summary: salesSummary(rows.map(toSaleRow), asOf) };
    });
  });
}

export async function loadProject(ctx: Ctx, id: string) {
  const asOf = today();
  return inOrg(ctx, async (tx) => {
    const [p] = await tx
      .select({ project: schema.developmentProject, property: schema.property })
      .from(schema.developmentProject)
      .innerJoin(schema.property, eq(schema.property.id, schema.developmentProject.propertyId))
      .where(and(eq(schema.developmentProject.id, id), isNull(schema.developmentProject.deletedAt)));
    if (!p) return null;
    const sales = (await tx.select().from(schema.developmentSale).where(and(eq(schema.developmentSale.projectId, id), isNull(schema.developmentSale.deletedAt)))).sort(byUnit);
    const rentals = await tx.select({ id: schema.property.id, name: schema.property.name, type: schema.property.type }).from(schema.property)
      .where(isNull(schema.property.deletedAt)).orderBy(schema.property.name);
    return { ...p, sales, summary: salesSummary(sales.map(toSaleRow), asOf), rentals: rentals.filter((r) => r.type !== "development" && r.type !== "land") };
  });
}

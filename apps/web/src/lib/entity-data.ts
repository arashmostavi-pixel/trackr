import { and, desc, isNull, sql } from "drizzle-orm";
import { schema } from "@trackr/db";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { type Ctx, inOrg } from "./context";
import { type EntityDef, entity, fieldsOf, rowTitle } from "./entities";

type Row = Record<string, unknown> & { id: string };
const col = (def: EntityDef, name: string) => (def.table as unknown as Record<string, AnyPgColumn>)[name]!;

/** Titles of the rows a form's dropdowns can point to, per parent entity. */
export async function parentOptions(ctx: Ctx, def: EntityDef): Promise<Record<string, { id: string; title: string }[]>> {
  const keys = [...new Set(fieldsOf(def).filter((f) => f.parent).map((f) => f.parent!))];
  const out: Record<string, { id: string; title: string }[]> = {};
  await inOrg(ctx, async (tx) => {
    for (const key of keys) {
      const parent = entity(key)!;
      const rows = (await tx.select().from(parent.table).where(isNull(col(parent, "deletedAt"))).orderBy(desc(col(parent, "createdAt"))).limit(5000)) as Row[];
      // Unit codes repeat from building to building, so a unit is listed with its property.
      const names = key === "unit" ? new Map((await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property)).map((p) => [p.id, p.name])) : null;
      out[key] = rows.map((r) => ({ id: r.id, title: names ? `${names.get(String(r.propertyId)) ?? ""} ${rowTitle(parent, r)}`.trim() : rowTitle(parent, r) })).sort((a, b) => a.title.localeCompare(b.title));
    }
  });
  return out;
}

export const DATA_PAGE = 100;

/** One page of records, newest first. The search looks at every field of the record itself. */
export async function listRows(ctx: Ctx, def: EntityDef, opts: { page?: number; q?: string } = {}): Promise<{ rows: Row[]; total: number }> {
  const like = opts.q ? `%${opts.q.replace(/[%_\\]/g, "")}%` : null;
  const where = and(isNull(col(def, "deletedAt")), like ? sql`to_jsonb(${def.table})::text ilike ${like}` : undefined);
  return inOrg(ctx, async (tx) => ({
    rows: (await tx.select().from(def.table).where(where).orderBy(desc(col(def, "createdAt")), desc(col(def, "id"))).limit(DATA_PAGE).offset(((opts.page ?? 1) - 1) * DATA_PAGE)) as Row[],
    total: (await tx.select({ n: sql<number>`count(*)::int` }).from(def.table).where(where))[0]!.n,
  }));
}

export async function getRow(ctx: Ctx, def: EntityDef, id: string): Promise<Row | null> {
  const { eq } = await import("drizzle-orm");
  return inOrg(ctx, async (tx) => ((await tx.select().from(def.table).where(eq(col(def, "id"), id))) as Row[])[0] ?? null);
}

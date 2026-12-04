import { desc, isNull } from "drizzle-orm";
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
      const rows = (await tx.select().from(parent.table).where(isNull(col(parent, "deletedAt"))).orderBy(desc(col(parent, "createdAt"))).limit(1000)) as Row[];
      out[key] = rows.map((r) => ({ id: r.id, title: rowTitle(parent, r) })).sort((a, b) => a.title.localeCompare(b.title));
    }
  });
  return out;
}

export async function listRows(ctx: Ctx, def: EntityDef, limit = 200): Promise<Row[]> {
  return inOrg(ctx, async (tx) => (await tx.select().from(def.table).where(isNull(col(def, "deletedAt"))).orderBy(desc(col(def, "createdAt"))).limit(limit)) as Row[]);
}

export async function getRow(ctx: Ctx, def: EntityDef, id: string): Promise<Row | null> {
  const { eq } = await import("drizzle-orm");
  return inOrg(ctx, async (tx) => ((await tx.select().from(def.table).where(eq(col(def, "id"), id))) as Row[])[0] ?? null);
}

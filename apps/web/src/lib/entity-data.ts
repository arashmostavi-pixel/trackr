import { and, desc, isNull, or, type SQL, sql } from "drizzle-orm";
import { schema } from "@trackr/db";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { type Ctx, inOrg } from "./context";
import { leaseNumber } from "./leasing";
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
      // A lease is known by its tenant.
      const who = key === "lease" ? new Map((await tx.select({ id: schema.tenant.id, name: schema.tenant.name }).from(schema.tenant)).map((x) => [x.id, x.name])) : null;
      out[key] = rows.map((r) => ({ id: r.id, title: who ? [who.get(String(r.tenantId)), leaseNumber(r.reference as string | null)].filter(Boolean).join(" ") : names ? `${names.get(String(r.propertyId)) ?? ""} ${rowTitle(parent, r)}`.trim() : rowTitle(parent, r) })).sort((a, b) => a.title.localeCompare(b.title));
    }
  });
  return out;
}

/** People search by the tenant or the building, which most records only point to. */
function linked(def: EntityDef, like: string): SQL[] {
  const has = (name: string) => name in (def.table as unknown as Record<string, unknown>);
  const out: SQL[] = [];
  if (has("tenantId")) out.push(sql`${col(def, "tenantId")} in (select t.id from tenant t where t.name ilike ${like})`);
  if (has("leaseId")) out.push(sql`${col(def, "leaseId")} in (select l.id from lease l join tenant t on t.id = l.tenant_id where t.name ilike ${like})`);
  if (has("leaseVersionId")) out.push(sql`${col(def, "leaseVersionId")} in (select v.id from lease_version v join lease l on l.id = v.lease_id join tenant t on t.id = l.tenant_id where t.name ilike ${like})`);
  if (has("propertyId")) out.push(sql`${col(def, "propertyId")} in (select p.id from property p where p.name ilike ${like})`);
  if (has("supplierId")) out.push(sql`${col(def, "supplierId")} in (select s.id from supplier s where s.name ilike ${like})`);
  return out;
}

export const DATA_PAGE = 100;

/** One page of records, newest first. The search looks at every field of the record itself. */
export async function listRows(ctx: Ctx, def: EntityDef, opts: { page?: number; q?: string } = {}): Promise<{ rows: Row[]; total: number }> {
  const like = opts.q ? `%${opts.q.replace(/[%_\\]/g, "")}%` : null;
  const where = and(isNull(col(def, "deletedAt")), like ? or(sql`to_jsonb(${def.table})::text ilike ${like}`, ...linked(def, like)) : undefined);
  return inOrg(ctx, async (tx) => ({
    rows: (await tx.select().from(def.table).where(where).orderBy(desc(col(def, "createdAt")), desc(col(def, "id"))).limit(DATA_PAGE).offset(((opts.page ?? 1) - 1) * DATA_PAGE)) as Row[],
    total: (await tx.select({ n: sql<number>`count(*)::int` }).from(def.table).where(where))[0]!.n,
  }));
}

export async function getRow(ctx: Ctx, def: EntityDef, id: string): Promise<Row | null> {
  const { eq } = await import("drizzle-orm");
  return inOrg(ctx, async (tx) => ((await tx.select().from(def.table).where(eq(col(def, "id"), id))) as Row[])[0] ?? null);
}

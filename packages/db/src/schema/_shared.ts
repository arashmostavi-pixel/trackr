import {
  type AnyPgColumn,
  foreignKey,
  numeric,
  pgEnum,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./organization";

/**
 * Columns every organization-owned table carries.
 * Any table with an `org_id` column automatically gets row-level security,
 * audit and touch triggers when migrations run (see src/sql/security.sql).
 */
export const orgCols = () => ({
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organization.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const recordSource = pgEnum("record_source", [
  "manual",
  "excel_import",
  "bank_feed",
  "efactura",
  "api",
]);

export const reconStatus = pgEnum("recon_status", [
  "unreconciled",
  "partial",
  "reconciled",
  "disputed",
]);

/**
 * Columns every financial record carries, so expected and actual data stay
 * separable and bank / e-Factura feeds can reconcile against them later.
 * Pair with `unique().on(t.orgId, t.source, t.externalId)` to make re-import an upsert.
 */
export const finCols = () => ({
  source: recordSource("source").notNull().default("manual"),
  externalId: text("external_id"),
  importBatchId: uuid("import_batch_id"),
  reconStatus: reconStatus("recon_status").notNull().default("unreconciled"),
});

type OrgCol = { orgId: AnyPgColumn };
type OrgParent = { orgId: AnyPgColumn; id: AnyPgColumn };

/** Composite foreign key (org_id, col) -> parent (org_id, id). The parent needs `orgUnique`. */
export const orgFk = (name: string, t: OrgCol, col: AnyPgColumn, parent: OrgParent) =>
  foreignKey({ name, columns: [t.orgId, col], foreignColumns: [parent.orgId, parent.id] });

export const orgUnique = (t: OrgParent) => unique().on(t.orgId, t.id);

/** Money: never floats. Returned to JS as a string; domain code uses a decimal library. */
export const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
export const area = (name: string) => numeric(name, { precision: 12, scale: 2 });

import { numeric, timestamp, uuid } from "drizzle-orm/pg-core";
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

/** Money: never floats. Returned to JS as a string; domain code uses a decimal library. */
export const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
export const area = (name: string) => numeric(name, { precision: 12, scale: 2 });

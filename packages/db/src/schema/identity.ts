import { jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { orgCols } from "./_shared";
import { organization } from "./organization";

export const memberRole = pgEnum("member_role", [
  "owner",
  "asset_manager",
  "property_manager",
  "accountant",
  "viewer",
]);

/** Global user record. Authentication tables are added with the auth increment. */
export const appUser = pgTable("app_user", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  locale: text("locale").notNull().default("ro"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const membership = pgTable(
  "membership",
  {
    ...orgCols(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUser.id),
    role: memberRole("role").notNull(),
  },
  (t) => [unique().on(t.orgId, t.userId)],
);

/** Append-only. Written by triggers; the application role can INSERT and SELECT only. */
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organization.id),
  actorId: uuid("actor_id"),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  action: text("action").notNull(),
  before: jsonb("before"),
  after: jsonb("after"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
});

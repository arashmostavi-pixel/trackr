import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** The SaaS customer. Root of all tenant data. "Tenant" in this codebase always means a lessee. */
export const organization = pgTable("organization", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  country: text("country").notNull().default("RO"),
  reportingCurrency: text("reporting_currency").notNull().default("EUR"),
  defaultLocale: text("default_locale").notNull().default("ro"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

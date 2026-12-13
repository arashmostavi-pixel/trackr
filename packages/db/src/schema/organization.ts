import { jsonb, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** The SaaS customer. Root of all tenant data. "Tenant" in this codebase always means a lessee. */
export const organization = pgTable("organization", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  country: text("country").notNull().default("RO"),
  reportingCurrency: text("reporting_currency").notNull().default("EUR"),
  defaultLocale: text("default_locale").notNull().default("ro"),
  /** VAT % charged on commercial rent and service charges when a lease does not set its own. Residential: 0. */
  commercialVatPct: numeric("commercial_vat_pct", { precision: 5, scale: 2 }).notNull().default("21"),
  /** The organization's own risk targets, leasing assumptions and default rates for the Risks tab. Empty: Trackr's defaults. */
  riskSettings: jsonb("risk_settings"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

import { boolean, date, numeric, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { money, orgCols, orgFk } from "./_shared";
import { property, unit } from "./assets";
import { lease, leaseVersion, tenant } from "./leasing";

/** Personal data lives here and in `tenant` (natural persons) only. */
export const contact = pgTable(
  "contact",
  {
    ...orgCols(),
    tenantId: uuid("tenant_id"),
    supplierId: uuid("supplier_id"),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    role: text("role"),
    /** The contact shown first on the tenant's page. */
    isPrimary: boolean("is_primary").notNull().default(false),
    /** Receives rent reminders by email. */
    receivesReminders: boolean("receives_reminders").notNull().default(true),
  },
  (t) => [orgFk("contact_tenant_fk", t, t.tenantId, tenant)],
);

/** A dated note on a tenant: a call, a meeting, an agreement. Shown in the tenant's history. */
export const tenantNote = pgTable(
  "tenant_note",
  {
    ...orgCols(),
    tenantId: uuid("tenant_id").notNull(),
    notedOn: date("noted_on").notNull(),
    body: text("body").notNull(),
  },
  (t) => [orgFk("tenant_note_tenant_fk", t, t.tenantId, tenant)],
);

/**
 * Every message sent to a tenant, kept as sent. `reminder_keys` lists the charge and step each
 * automatic reminder covered ("<charge id>:due_soon"), so no reminder goes out twice.
 */
export const tenantMessage = pgTable(
  "tenant_message",
  {
    ...orgCols(),
    tenantId: uuid("tenant_id").notNull(),
    contactId: uuid("contact_id"),
    kind: text("kind").$type<"due_soon" | "due_today" | "overdue" | "manual">().notNull(),
    reminderKeys: text("reminder_keys").array(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    language: text("language").$type<"ro" | "en">().notNull(),
    amount: money("amount"),
    currency: text("currency"),
    status: text("status").$type<"sent" | "failed">().notNull(),
    error: text("error"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    /** "schedule" for automatic reminders, otherwise the user who sent it. */
    sentVia: text("sent_via").$type<"schedule" | "user">().notNull(),
  },
  (t) => [orgFk("tenant_message_tenant_fk", t, t.tenantId, tenant)],
);

export const leaseOption = pgTable(
  "lease_option",
  {
    ...orgCols(),
    leaseVersionId: uuid("lease_version_id").notNull(),
    kind: text("kind").$type<"break" | "renewal" | "expansion" | "purchase">().notNull(),
    party: text("party").$type<"tenant" | "landlord" | "mutual">().notNull().default("tenant"),
    exerciseDate: date("exercise_date").notNull(),
    noticeByDate: date("notice_by_date"),
    penalty: money("penalty"),
    status: text("status").$type<"open" | "exercised" | "lapsed">().notNull().default("open"),
  },
  (t) => [orgFk("lease_option_version_fk", t, t.leaseVersionId, leaseVersion)],
);

export const leaseIncentive = pgTable(
  "lease_incentive",
  {
    ...orgCols(),
    leaseVersionId: uuid("lease_version_id").notNull(),
    kind: text("kind").$type<"rent_free" | "fit_out_contribution" | "cash">().notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("EUR"),
    fromDate: date("from_date"),
    toDate: date("to_date"),
  },
  (t) => [orgFk("lease_incentive_version_fk", t, t.leaseVersionId, leaseVersion)],
);

export const leaseSecurity = pgTable(
  "lease_security",
  {
    ...orgCols(),
    leaseId: uuid("lease_id").notNull(),
    kind: text("kind").$type<"cash_deposit" | "bank_guarantee" | "parent_guarantee">().notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("EUR"),
    issuer: text("issuer"),
    expiresOn: date("expires_on"),
  },
  (t) => [orgFk("lease_security_lease_fk", t, t.leaseId, lease)],
);

export const serviceChargeTerm = pgTable(
  "service_charge_term",
  {
    ...orgCols(),
    leaseVersionId: uuid("lease_version_id").notNull(),
    method: text("method")
      .$type<"fixed" | "pro_rata_budget" | "open_book" | "direct_reinvoice">()
      .notNull()
      .default("fixed"),
    /** Monthly amount for `fixed`; share of the property budget (0-1) for `pro_rata_budget`. */
    amountPerMonth: money("amount_per_month"),
    sharePct: numeric("share_pct", { precision: 7, scale: 4 }),
    currency: text("currency").notNull().default("EUR"),
    capPct: numeric("cap_pct", { precision: 7, scale: 4 }),
  },
  (t) => [orgFk("service_charge_term_version_fk", t, t.leaseVersionId, leaseVersion)],
);

/** Lightweight in Phase 1: lets the expiry rule know whether action was taken. */
export const leasingActivity = pgTable(
  "leasing_activity",
  {
    ...orgCols(),
    leaseId: uuid("lease_id"),
    unitId: uuid("unit_id"),
    kind: text("kind").$type<"renewal" | "new_letting">().notNull(),
    stage: text("stage")
      .$type<"none" | "contacted" | "negotiating" | "heads_of_terms" | "signed" | "lost">()
      .notNull()
      .default("none"),
    updatedOn: date("updated_on").notNull(),
    note: text("note"),
  },
  (t) => [
    orgFk("leasing_activity_lease_fk", t, t.leaseId, lease),
    orgFk("leasing_activity_unit_fk", t, t.unitId, unit),
  ],
);

/** ERV at the most specific level available: unit, else use type within the property. */
export const marketRent = pgTable(
  "market_rent",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    unitId: uuid("unit_id"),
    useType: text("use_type"),
    ervPerSqmMonth: money("erv_per_sqm_month").notNull(),
    currency: text("currency").notNull().default("EUR"),
    validFrom: date("valid_from").notNull(),
    source: text("source"),
  },
  (t) => [
    orgFk("market_rent_property_fk", t, t.propertyId, property),
    orgFk("market_rent_unit_fk", t, t.unitId, unit),
  ],
);

/** Derived from leases where possible, manual otherwise. Source for vacancy duration. */
export const unitStatusHistory = pgTable(
  "unit_status_history",
  {
    ...orgCols(),
    unitId: uuid("unit_id").notNull(),
    status: text("status")
      .$type<"let" | "vacant" | "owner_occupied" | "under_refurbishment" | "for_sale" | "sold">()
      .notNull(),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
  },
  (t) => [orgFk("unit_status_history_unit_fk", t, t.unitId, unit)],
);

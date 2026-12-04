import { date, numeric, pgTable, text, uuid } from "drizzle-orm/pg-core";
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
  },
  (t) => [orgFk("contact_tenant_fk", t, t.tenantId, tenant)],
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

import {
  jsonb,
  boolean,
  date,
  numeric,
  foreignKey,
  integer,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { area, money, orgCols } from "./_shared";
import { legalEntity, unit } from "./assets";

export const tenantKind = pgEnum("tenant_kind", ["company", "natural_person"]);
export const leaseType = pgEnum("lease_type", ["commercial", "residential"]);
export const leaseStatus = pgEnum("lease_status", ["draft", "active", "ended", "terminated"]);
export const leaseVersionReason = pgEnum("lease_version_reason", [
  "original",
  "amendment",
  "extension",
]);
export const rentStepKind = pgEnum("rent_step_kind", ["base", "rent_free", "stepped"]);

/** A lessee. Personal ID numbers (CNP) are never stored; `tax_id` holds company tax IDs only. */
export const tenant = pgTable(
  "tenant",
  {
    ...orgCols(),
    name: text("name").notNull(),
    kind: tenantKind("kind").notNull().default("company"),
    taxId: text("tax_id"),
    sectorCode: text("sector_code"),
    parentTenantId: uuid("parent_tenant_id"),
    /**
     * Credit grade from 1 (very strong) to 5 (distressed), from a credit bureau report or the
     * owner's own review. Empty means not graded.
     */
    creditGrade: integer("credit_grade"),
    creditGradeOn: date("credit_grade_on"),
    creditSource: text("credit_source"),
    /** Postal address for notices. */
    address: text("address"),
    /** Language for messages to the tenant: "ro" or "en". */
    language: text("language").$type<"ro" | "en">().notNull().default("ro"),
    /** False stops rent reminders to this tenant. */
    reminders: boolean("reminders").notNull().default(true),
    notes: text("notes"),
    /** The day the tenant promised to pay, and what was said. Cleared once nothing is late. */
    promisedOn: date("promised_on"),
    promiseNote: text("promise_note"),
    /** What ANAF's public register said on the last check (CompanyFacts); companies only. */
    anafProfile: jsonb("anaf_profile"),
    anafCheckedOn: date("anaf_checked_on"),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    foreignKey({
      columns: [t.orgId, t.parentTenantId],
      foreignColumns: [t.orgId, t.id],
    }),
  ],
);

/**
 * The contract. Rent is agreed in `contract_currency` and invoiced in
 * `invoice_currency` at the BNR rate of the invoice date.
 * `end_date` is always entered by the user; an extension is a new lease_version.
 */
export const lease = pgTable(
  "lease",
  {
    ...orgCols(),
    tenantId: uuid("tenant_id").notNull(),
    legalEntityId: uuid("legal_entity_id"),
    reference: text("reference"),
    type: leaseType("type").notNull().default("commercial"),
    status: leaseStatus("status").notNull().default("active"),
    startDate: date("start_date"),
    endDate: date("end_date").notNull(),
    contractCurrency: text("contract_currency").notNull().default("EUR"),
    invoiceCurrency: text("invoice_currency").notNull().default("RON"),
    paymentTermsDays: integer("payment_terms_days").notNull().default(30),
    /** VAT % on this lease's charges. Empty: 0 for residential, the organization default for commercial. */
    vatPct: numeric("vat_pct", { precision: 5, scale: 2 }),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    foreignKey({
      columns: [t.orgId, t.tenantId],
      foreignColumns: [tenant.orgId, tenant.id],
    }),
    foreignKey({
      columns: [t.orgId, t.legalEntityId],
      foreignColumns: [legalEntity.orgId, legalEntity.id],
    }),
  ],
);

export const leaseVersion = pgTable(
  "lease_version",
  {
    ...orgCols(),
    leaseId: uuid("lease_id").notNull(),
    versionNo: integer("version_no").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    endDate: date("end_date").notNull(),
    reason: leaseVersionReason("reason").notNull().default("original"),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    unique().on(t.orgId, t.leaseId, t.versionNo),
    foreignKey({
      columns: [t.orgId, t.leaseId],
      foreignColumns: [lease.orgId, lease.id],
    }),
  ],
);

export const leaseUnit = pgTable(
  "lease_unit",
  {
    ...orgCols(),
    leaseVersionId: uuid("lease_version_id").notNull(),
    unitId: uuid("unit_id").notNull(),
    areaSqm: area("area_sqm").notNull(),
    /** Occupation period. A database constraint forbids two overlapping periods on one unit. */
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
  },
  (t) => [
    unique().on(t.orgId, t.leaseVersionId, t.unitId),
    foreignKey({
      columns: [t.orgId, t.leaseVersionId],
      foreignColumns: [leaseVersion.orgId, leaseVersion.id],
    }),
    foreignKey({
      columns: [t.orgId, t.unitId],
      foreignColumns: [unit.orgId, unit.id],
    }),
  ],
);

/** The rent schedule. A rent-free period is a step with amount 0 and kind `rent_free`. */
export const rentStep = pgTable(
  "rent_step",
  {
    ...orgCols(),
    leaseVersionId: uuid("lease_version_id").notNull(),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date"),
    amountPerMonth: money("amount_per_month").notNull(),
    currency: text("currency").notNull().default("EUR"),
    kind: rentStepKind("kind").notNull().default("base"),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId, t.leaseVersionId],
      foreignColumns: [leaseVersion.orgId, leaseVersion.id],
    }),
  ],
);

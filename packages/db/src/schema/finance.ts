import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { finCols, money, orgCols, orgFk, orgUnique } from "./_shared";
import { legalEntity, property, unit } from "./assets";
import { lease, tenant } from "./leasing";

export const chargeType = pgEnum("charge_type", [
  "rent",
  "service_charge",
  "utilities",
  "parking",
  "penalty",
  "other",
]);
export const expenseNature = pgEnum("expense_nature", ["opex", "capex"]);

/** Fixed P&L lines shared by actuals and budgets, so properties and organizations compare. */
export const PNL_LINES = [
  "rental_income",
  "service_charge_income",
  "other_income",
  "utilities",
  "maintenance",
  "cleaning_security",
  "property_management",
  "insurance",
  "property_tax",
  "marketing_leasing",
  "other_opex",
] as const;
export type PnlLine = (typeof PNL_LINES)[number];

export const supplier = pgTable(
  "supplier",
  {
    ...orgCols(),
    name: text("name").notNull(),
    taxId: text("tax_id"),
    category: text("category"),
  },
  (t) => [orgUnique(t)],
);

export const expenseCategory = pgTable(
  "expense_category",
  {
    ...orgCols(),
    code: text("code").notNull(),
    nameRo: text("name_ro").notNull(),
    nameEn: text("name_en").notNull(),
    pnlLine: text("pnl_line").$type<PnlLine>().notNull(),
    defaultRecoverable: boolean("default_recoverable").notNull().default(false),
  },
  (t) => [orgUnique(t), unique().on(t.orgId, t.code)],
);

/** EXPECTED income. Generated from rent steps and service-charge terms; editable. */
export const charge = pgTable(
  "charge",
  {
    ...orgCols(),
    ...finCols(),
    leaseId: uuid("lease_id").notNull(),
    unitId: uuid("unit_id"),
    type: chargeType("type").notNull(),
    periodFrom: date("period_from").notNull(),
    periodTo: date("period_to").notNull(),
    /** The day it must be paid. Once the charge is on an invoice, the invoice's due date. */
    dueDate: date("due_date").notNull(),
    /** The due date under the lease, kept while an invoice sets another one. */
    leaseDueDate: date("lease_due_date"),
    netAmount: money("net_amount").notNull(),
    vatAmount: money("vat_amount").notNull().default("0"),
    currency: text("currency").notNull().default("EUR"),
    status: text("status").$type<"open" | "cancelled">().notNull().default("open"),
  },
  (t) => [
    orgUnique(t),
    unique("charge_source_external_uq").on(t.orgId, t.source, t.externalId),
    orgFk("charge_lease_fk", t, t.leaseId, lease),
    orgFk("charge_unit_fk", t, t.unitId, unit),
  ],
);

/** ACTUAL cash in. Never overwritten by expected data. */
export const payment = pgTable(
  "payment",
  {
    ...orgCols(),
    ...finCols(),
    legalEntityId: uuid("legal_entity_id"),
    tenantId: uuid("tenant_id").notNull(),
    receivedOn: date("received_on").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("EUR"),
    payerName: text("payer_name"),
    payerIban: text("payer_iban"),
    reference: text("reference"),
    bankTransactionId: uuid("bank_transaction_id"),
  },
  (t) => [
    orgUnique(t),
    unique("payment_source_external_uq").on(t.orgId, t.source, t.externalId),
    orgFk("payment_tenant_fk", t, t.tenantId, tenant),
    orgFk("payment_legal_entity_fk", t, t.legalEntityId, legalEntity),
    index("payment_bank_tx_idx").on(t.orgId, t.bankTransactionId),
  ],
);

/** Collection, arrears and DSO are computed from allocations. */
export const paymentAllocation = pgTable(
  "payment_allocation",
  {
    ...orgCols(),
    paymentId: uuid("payment_id").notNull(),
    chargeId: uuid("charge_id").notNull(),
    amount: money("amount").notNull(),
  },
  (t) => [
    orgFk("payment_allocation_payment_fk", t, t.paymentId, payment),
    orgFk("payment_allocation_charge_fk", t, t.chargeId, charge),
  ],
);

/** Actual costs. The service period drives accrual-basis NOI. */
export const expense = pgTable(
  "expense",
  {
    ...orgCols(),
    ...finCols(),
    propertyId: uuid("property_id").notNull(),
    unitId: uuid("unit_id"),
    supplierId: uuid("supplier_id"),
    categoryId: uuid("category_id").notNull(),
    nature: expenseNature("nature").notNull().default("opex"),
    recoverable: boolean("recoverable").notNull().default(false),
    invoiceNo: text("invoice_no"),
    invoiceDate: date("invoice_date").notNull(),
    serviceFrom: date("service_from").notNull(),
    serviceTo: date("service_to").notNull(),
    netAmount: money("net_amount").notNull(),
    vatAmount: money("vat_amount").notNull().default("0"),
    currency: text("currency").notNull().default("EUR"),
    dueDate: date("due_date"),
    paidOn: date("paid_on"),
  },
  (t) => [
    orgUnique(t),
    unique("expense_source_external_uq").on(t.orgId, t.source, t.externalId),
    orgFk("expense_property_fk", t, t.propertyId, property),
    orgFk("expense_unit_fk", t, t.unitId, unit),
    orgFk("expense_supplier_fk", t, t.supplierId, supplier),
    orgFk("expense_category_fk", t, t.categoryId, expenseCategory),
  ],
);

export const budget = pgTable(
  "budget",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    year: integer("year").notNull(),
    version: integer("version").notNull().default(1),
    status: text("status").$type<"draft" | "approved">().notNull().default("draft"),
  },
  (t) => [
    orgUnique(t),
    unique().on(t.orgId, t.propertyId, t.year, t.version),
    orgFk("budget_property_fk", t, t.propertyId, property),
  ],
);

export const budgetLine = pgTable(
  "budget_line",
  {
    ...orgCols(),
    budgetId: uuid("budget_id").notNull(),
    pnlLine: text("pnl_line").$type<PnlLine>().notNull(),
    month: integer("month").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("EUR"),
  },
  (t) => [
    unique().on(t.orgId, t.budgetId, t.pnlLine, t.month),
    orgFk("budget_line_budget_fk", t, t.budgetId, budget),
  ],
);

/** GAV uses the latest valuation on or before the as-of date. */
export const valuation = pgTable(
  "valuation",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    valuationDate: date("valuation_date").notNull(),
    value: money("value").notNull(),
    currency: text("currency").notNull().default("EUR"),
    kind: text("kind").$type<"external" | "internal" | "acquisition">().notNull(),
    valuer: text("valuer"),
    method: text("method"),
    capRate: numeric("cap_rate", { precision: 7, scale: 4 }),
  },
  (t) => [orgFk("valuation_property_fk", t, t.propertyId, property)],
);

export const capexPlan = pgTable(
  "capex_plan",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    description: text("description").notNull(),
    plannedMonth: date("planned_month").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("EUR"),
    status: text("status").$type<"planned" | "committed" | "done" | "cancelled">().notNull().default("planned"),
  },
  (t) => [orgFk("capex_plan_property_fk", t, t.propertyId, property)],
);

/** Global reference data: official BNR daily rates, stored historically. RON per 1 unit. */
export const fxRate = pgTable(
  "fx_rate",
  {
    rateDate: date("rate_date").notNull(),
    currency: text("currency").notNull(),
    ronPerUnit: numeric("ron_per_unit", { precision: 14, scale: 6 }).notNull(),
    source: text("source").notNull().default("bnr"),
  },
  (t) => [primaryKey({ columns: [t.rateDate, t.currency] })],
);

/** Global reference data: EURIBOR / ROBOR fixings for floating-rate loans. */
export const referenceRate = pgTable(
  "reference_rate",
  {
    rateDate: date("rate_date").notNull(),
    code: text("code").notNull(),
    ratePct: numeric("rate_pct", { precision: 9, scale: 5 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.rateDate, t.code] })],
);

/**
 * The registry behind manual data entry. Forms and lists are generated from the
 * database schema, so a new column appears here without any UI code.
 */
import { schema } from "@trackr/db";
import { getTableColumns } from "drizzle-orm";
import type { AnyPgColumn, AnyPgTable } from "drizzle-orm/pg-core";

export interface EntityDef {
  key: string;
  group: "Assets" | "Leasing" | "Income and costs" | "Debt" | "Development";
  label: string;
  table: AnyPgTable;
  /** Field name (camelCase) -> the entity it points to, for dropdowns. */
  parents?: Record<string, string>;
  /** Fields that make a row recognisable in lists and dropdowns. */
  title: string[];
}

const e = (key: string, group: EntityDef["group"], label: string, table: AnyPgTable, title: string[], parents?: Record<string, string>): EntityDef => ({ key, group, label, table, title, parents });

export const ENTITIES: EntityDef[] = [
  e("legal_entity", "Assets", "Legal entities", schema.legalEntity, ["name"]),
  e("portfolio", "Assets", "Portfolios", schema.portfolio, ["name"]),
  e("property", "Assets", "Properties", schema.property, ["name"], { legalEntityId: "legal_entity" }),
  e("portfolio_property", "Assets", "Portfolio membership", schema.portfolioProperty, ["portfolioId", "propertyId"], { portfolioId: "portfolio", propertyId: "property" }),
  e("building", "Assets", "Buildings", schema.building, ["name"], { propertyId: "property" }),
  e("floor", "Assets", "Floors", schema.floor, ["label"], { buildingId: "building" }),
  e("unit", "Assets", "Units", schema.unit, ["code"], { propertyId: "property", floorId: "floor" }),
  e("unit_area", "Assets", "Unit areas", schema.unitArea, ["glaSqm", "validFrom"], { unitId: "unit" }),
  e("valuation", "Assets", "Valuations", schema.valuation, ["valuationDate", "value"], { propertyId: "property" }),
  e("market_rent", "Assets", "Market rent (ERV)", schema.marketRent, ["useType", "ervPerSqmMonth"], { propertyId: "property", unitId: "unit" }),
  e("capex_plan", "Assets", "CAPEX plan", schema.capexPlan, ["description"], { propertyId: "property" }),

  e("tenant", "Leasing", "Tenants", schema.tenant, ["name"], { parentTenantId: "tenant" }),
  e("contact", "Leasing", "Contacts", schema.contact, ["name"], { tenantId: "tenant", supplierId: "supplier" }),
  e("tenant_note", "Leasing", "Tenant notes", schema.tenantNote, ["notedOn", "body"], { tenantId: "tenant" }),
  e("tenant_message", "Leasing", "Emails to tenants", schema.tenantMessage, ["sentAt", "subject"], { tenantId: "tenant", contactId: "contact" }),
  e("lease", "Leasing", "Leases", schema.lease, ["reference", "endDate"], { tenantId: "tenant", legalEntityId: "legal_entity" }),
  e("lease_version", "Leasing", "Lease versions", schema.leaseVersion, ["versionNo", "effectiveFrom"], { leaseId: "lease" }),
  e("lease_unit", "Leasing", "Lease units", schema.leaseUnit, ["fromDate", "toDate"], { leaseVersionId: "lease_version", unitId: "unit" }),
  e("rent_step", "Leasing", "Rent steps", schema.rentStep, ["fromDate", "amountPerMonth"], { leaseVersionId: "lease_version" }),
  e("service_charge_term", "Leasing", "Service-charge terms", schema.serviceChargeTerm, ["method", "amountPerMonth"], { leaseVersionId: "lease_version" }),
  e("lease_option", "Leasing", "Lease options", schema.leaseOption, ["kind", "exerciseDate"], { leaseVersionId: "lease_version" }),
  e("lease_incentive", "Leasing", "Lease incentives", schema.leaseIncentive, ["kind", "amount"], { leaseVersionId: "lease_version" }),
  e("lease_security", "Leasing", "Deposits and guarantees", schema.leaseSecurity, ["kind", "amount"], { leaseId: "lease" }),
  e("leasing_activity", "Leasing", "Leasing activity", schema.leasingActivity, ["kind", "stage"], { leaseId: "lease", unitId: "unit" }),

  e("charge", "Income and costs", "Charges billed", schema.charge, ["type", "periodFrom", "netAmount"], { leaseId: "lease", unitId: "unit" }),
  e("payment", "Income and costs", "Payments received", schema.payment, ["receivedOn", "amount"], { tenantId: "tenant", legalEntityId: "legal_entity" }),
  e("payment_allocation", "Income and costs", "Payment allocations", schema.paymentAllocation, ["amount"], { paymentId: "payment", chargeId: "charge" }),
  e("supplier", "Income and costs", "Suppliers", schema.supplier, ["name"]),
  e("expense_category", "Income and costs", "Expense categories", schema.expenseCategory, ["code", "nameEn"]),
  e("expense", "Income and costs", "Expenses", schema.expense, ["invoiceDate", "netAmount"], { propertyId: "property", unitId: "unit", supplierId: "supplier", categoryId: "expense_category" }),
  e("budget", "Income and costs", "Budgets", schema.budget, ["year", "version"], { propertyId: "property" }),
  e("budget_line", "Income and costs", "Budget lines", schema.budgetLine, ["pnlLine", "month", "amount"], { budgetId: "budget" }),

  e("loan", "Debt", "Loans", schema.loan, ["name"], { legalEntityId: "legal_entity" }),
  e("loan_property", "Debt", "Loan security", schema.loanProperty, ["loanId", "propertyId"], { loanId: "loan", propertyId: "property" }),
  e("loan_schedule_line", "Debt", "Loan schedule", schema.loanScheduleLine, ["date", "principal"], { loanId: "loan" }),
  e("loan_covenant", "Debt", "Covenants", schema.loanCovenant, ["kind", "threshold"], { loanId: "loan" }),

  e("development_project", "Development", "Development projects", schema.developmentProject, ["name"], { propertyId: "property" }),
  e("development_stage", "Development", "Stages", schema.developmentStage, ["name"], { projectId: "development_project" }),
  e("development_budget_line", "Development", "Development budget", schema.developmentBudgetLine, ["category"], { projectId: "development_project" }),
  e("development_sale", "Development", "Sales", schema.developmentSale, ["unitLabel", "stage"], { projectId: "development_project", unitId: "unit" }),
];

export const entity = (key: string) => ENTITIES.find((x) => x.key === key);

const SYSTEM = new Set(["id", "orgId", "createdAt", "createdBy", "updatedAt", "updatedBy", "deletedAt", "importBatchId", "bankTransactionId"]);

export type FieldKind = "text" | "number" | "integer" | "date" | "boolean" | "enum" | "parent";

export interface FieldDef {
  name: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  /** False for columns that are NOT NULL with a default: left empty, they keep the default. */
  nullable: boolean;
  options?: string[];
  parent?: string;
}

const humanise = (s: string) => s.replace(/Id$/, "").replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).trim();

/** Known value lists for text columns typed in TypeScript rather than as database enums. */
const TEXT_OPTIONS: Record<string, string[]> = {
  "valuation.kind": ["external", "internal", "acquisition"],
  "lease_option.kind": ["break", "renewal", "expansion", "purchase"],
  "lease_option.party": ["tenant", "landlord", "mutual"],
  "lease_option.status": ["open", "exercised", "lapsed"],
  "lease_incentive.kind": ["rent_free", "fit_out_contribution", "cash"],
  "lease_security.kind": ["cash_deposit", "bank_guarantee", "parent_guarantee"],
  "service_charge_term.method": ["fixed", "pro_rata_budget", "open_book", "direct_reinvoice"],
  "leasing_activity.kind": ["renewal", "new_letting"],
  "leasing_activity.stage": ["none", "contacted", "negotiating", "heads_of_terms", "signed", "lost"],
  "charge.status": ["open", "cancelled"],
  "budget.status": ["draft", "approved"],
  "capex_plan.status": ["planned", "committed", "done", "cancelled"],
  "loan.rateType": ["fixed", "floating"],
  "loan.amortisationType": ["bullet", "linear", "annuity", "custom"],
  "loan_schedule_line.kind": ["scheduled", "actual"],
  "loan_covenant.kind": ["ltv", "dscr", "icr", "other"],
  "loan_covenant.operator": ["max", "min"],
  "loan_covenant.testFrequency": ["quarterly", "semi_annual", "annual"],
  "development_project.status": ["planning", "permitting", "construction", "completed", "on_hold"],
  "development_project.exitStrategy": ["hold", "sell"],
  "development_sale.stage": ["available", "reserved", "pre_contract", "sold", "withdrawn"],
  "development_sale.unitType": ["apartment", "house", "commercial", "parking", "storage", "land_plot", "other"],
  "expense_category.pnlLine": [...schema.PNL_LINES],
  "budget_line.pnlLine": [...schema.PNL_LINES],
};

export function fieldsOf(def: EntityDef): FieldDef[] {
  const cols = getTableColumns(def.table) as Record<string, AnyPgColumn>;
  const out: FieldDef[] = [];
  for (const [name, col] of Object.entries(cols)) {
    if (SYSTEM.has(name)) continue;
    const type = col.columnType;
    if (type === "PgJsonb" || type === "PgTimestamp") continue;
    let kind: FieldKind = "text";
    let options: string[] | undefined;
    if (def.parents?.[name]) kind = "parent";
    else if (type === "PgEnumColumn") { kind = "enum"; options = [...(col.enumValues ?? [])]; }
    else if (TEXT_OPTIONS[`${def.key}.${name}`]) { kind = "enum"; options = TEXT_OPTIONS[`${def.key}.${name}`]; }
    else if (type === "PgNumeric") kind = "number";
    else if (type === "PgInteger") kind = "integer";
    else if (type === "PgDate" || type === "PgDateString") kind = "date";
    else if (type === "PgBoolean") kind = "boolean";
    else if (type === "PgUUID") continue; // a reference without a registered parent is not hand-editable
    out.push({ name, label: humanise(name), kind, required: col.notNull && !col.hasDefault, nullable: !col.notNull, options, parent: def.parents?.[name] });
  }
  return out;
}

export function rowTitle(def: EntityDef, row: Record<string, unknown>): string {
  const parts = def.title.map((f) => row[f]).filter((v) => v != null && v !== "").map((v) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? v.slice(0, 8) : String(v)));
  return parts.join(" · ") || String(row.id).slice(0, 8);
}

/** Turns submitted form values into a typed row; empty optional fields become null. */
export function parseForm(def: EntityDef, formData: FormData): { values: Record<string, unknown>; errors: string[] } {
  const values: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of fieldsOf(def)) {
    const raw = formData.get(f.name);
    const s = typeof raw === "string" ? raw.trim() : "";
    if (f.kind === "boolean") {
      values[f.name] = raw === "on";
      continue;
    }
    if (s === "") {
      if (f.required) errors.push(`${f.label} is required`);
      else if (f.nullable) values[f.name] = null;
      continue;
    }
    switch (f.kind) {
      case "number":
        if (!/^-?\d+(\.\d+)?$/.test(s)) errors.push(`${f.label} must be a number`);
        else values[f.name] = s;
        break;
      case "integer":
        if (!/^-?\d+$/.test(s)) errors.push(`${f.label} must be a whole number`);
        else values[f.name] = Number(s);
        break;
      case "date":
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) errors.push(`${f.label} must be a date`);
        else values[f.name] = s;
        break;
      case "enum":
        if (!f.options?.includes(s)) errors.push(`${f.label} has an invalid value`);
        else values[f.name] = s;
        break;
      case "parent":
        if (!/^[0-9a-f-]{36}$/i.test(s)) errors.push(`${f.label} is invalid`);
        else values[f.name] = s;
        break;
      default:
        values[f.name] = s.slice(0, 2000);
    }
  }
  return { values, errors };
}

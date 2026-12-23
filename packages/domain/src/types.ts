/** The in-memory picture of one organization on one as-of date. All money is in the reporting currency. */

export type PnlLine =
  | "rental_income"
  | "service_charge_income"
  | "other_income"
  | "utilities"
  | "maintenance"
  | "cleaning_security"
  | "property_management"
  | "insurance"
  | "property_tax"
  | "marketing_leasing"
  | "other_opex";

export const INCOME_LINES: PnlLine[] = ["rental_income", "service_charge_income", "other_income"];

export interface PropertyRow {
  id: string;
  name: string;
  type: string;
  status: string;
  city: string | null;
  /** Latest valuation on or before the as-of date; falls back to cost (see `valueIsFallback`). */
  value: number | null;
  valueDate: string | null;
  valueIsFallback: boolean;
  /** Acquisition cost plus capitalised CAPEX. */
  totalCost: number | null;
  /** Yield of the latest valuation, as a fraction (0.075), when the valuer gave one. */
  capRate?: number | null;
  yearBuilt?: number | null;
  /** The risk profile. Every field is optional: null means not known. */
  risk?: PropertyRisk;
}

export type EpcClass = "A+" | "A" | "B" | "C" | "D" | "E" | "F" | "G";
export type SeismicClass = "RsI" | "RsII" | "RsIII" | "RsIV" | "not_assessed";

export interface PropertyRisk {
  epc: EpcClass | null;
  energyKwhSqmYear: number | null;
  seismic: SeismicClass | null;
  floodZone: boolean | null;
  /** In the reporting currency. */
  sumInsured: number | null;
  insuranceEndsOn: string | null;
  fireSafetyPermit: boolean | null;
}

export interface UnitRow {
  id: string;
  propertyId: string;
  floorId: string;
  floorLevel: number;
  floorLabel: string;
  code: string;
  useType: string;
  lettable: boolean;
  positionIndex: number;
  gla: number;
  /** Market rent per sqm per month, most specific level available. */
  ervPerSqm: number | null;
  /** First day the unit was empty, when it is vacant and was let before. */
  vacantSince: string | null;
}

/** One let unit under one lease. Rent of a multi-unit lease is split by area. */
export interface LeaseRow {
  leaseId: string;
  reference: string | null;
  unitId: string;
  propertyId: string;
  tenantId: string;
  tenantName: string;
  tenantGroupId: string;
  sector: string | null;
  leaseType: string;
  start: string | null;
  end: string;
  breakDate: string | null;
  area: number;
  /** Monthly base rent payable today (0 during rent-free). */
  passingRent: number;
  /** Monthly base rent ignoring rent-free. */
  contractedRent: number;
  serviceCharge: number;
  renewalStage: string | null;
  /** Currency the rent is agreed in. */
  contractCurrency?: string;
  /** "company" or "natural_person". Private individuals are never credit-graded. */
  tenantKind?: string;
  /** Tenant credit grade 1 (very strong) to 5 (distressed); null when not graded. */
  creditGrade?: number | null;
  /** Deposits and guarantees held for the lease, this unit's share by area, in the reporting currency. */
  security?: number;
}

export interface OpenCharge {
  chargeId: string;
  leaseId: string;
  propertyId: string;
  tenantId: string;
  dueDate: string;
  gross: number;
  paid: number;
}

export interface MonthlyIncome {
  propertyId: string;
  month: string;
  line: PnlLine;
  amount: number;
}

export interface MonthlyExpense {
  propertyId: string;
  month: string;
  line: PnlLine;
  amount: number;
  recoverable: boolean;
}

export interface MonthlyBilling {
  propertyId: string;
  month: string;
  billed: number;
  collected: number;
}

export interface TenantPayStat {
  tenantId: string;
  propertyId: string;
  month: string;
  /** Average days from due date to payment, for charges due that month that are fully paid. */
  avgDaysToPay: number | null;
  paidCount: number;
  unpaidCount: number;
}

export interface BudgetRow {
  propertyId: string;
  month: string;
  line: PnlLine;
  amount: number;
}

export interface LoanRow {
  id: string;
  name: string;
  lender: string;
  maturity: string;
  facility: number;
  propertyIds: string[];
  schedule: { date: string; principal: number; interest: number; balance: number }[];
  covenants: { id: string; kind: string; operator: "max" | "min"; threshold: number }[];
  currency?: string;
  rateType?: "fixed" | "floating";
  /** All-in interest rate today, as a fraction (0.065). */
  rate?: number | null;
  /** Share of the balance hedged, 0 to 1; null when not recorded. */
  hedgedShare?: number | null;
  hedgeKind?: "swap" | "cap" | "none" | null;
  hedgeEndsOn?: string | null;
  amortisation?: string;
}

export interface CapexRow {
  propertyId: string;
  month: string;
  amount: number;
}

export interface Dataset {
  /** The organization's risk targets and lead times; the defaults when none were set. */
  riskSettings?: import("./risk-settings").RiskSettings;
  asOf: string;
  currency: string;
  /**
   * False until the organization has recorded at least one payment. Collection, arrears and
   * payment-behaviour figures are then not computed: every charge would look unpaid.
   */
  tracksPayments: boolean;
  properties: PropertyRow[];
  units: UnitRow[];
  leases: LeaseRow[];
  openCharges: OpenCharge[];
  income: MonthlyIncome[];
  expenses: MonthlyExpense[];
  billing: MonthlyBilling[];
  payStats: TenantPayStat[];
  budgets: BudgetRow[];
  loans: LoanRow[];
  capex: CapexRow[];
}

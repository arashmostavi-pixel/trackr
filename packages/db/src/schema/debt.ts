import { date, integer, numeric, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { money, orgCols, orgFk, orgUnique } from "./_shared";
import { legalEntity, property } from "./assets";

export const loan = pgTable(
  "loan",
  {
    ...orgCols(),
    legalEntityId: uuid("legal_entity_id"),
    name: text("name").notNull(),
    lender: text("lender").notNull(),
    facilityAmount: money("facility_amount").notNull(),
    currency: text("currency").notNull().default("EUR"),
    signedOn: date("signed_on"),
    maturityDate: date("maturity_date").notNull(),
    rateType: text("rate_type").$type<"fixed" | "floating">().notNull(),
    referenceRate: text("reference_rate"),
    marginPct: numeric("margin_pct", { precision: 7, scale: 4 }),
    fixedRatePct: numeric("fixed_rate_pct", { precision: 7, scale: 4 }),
    amortisationType: text("amortisation_type")
      .$type<"bullet" | "linear" | "annuity" | "custom">()
      .notNull()
      .default("linear"),
    /** Months between repayments: 1 monthly, 3 quarterly, 6 semi-annual, 12 annual. */
    paymentFrequencyMonths: integer("payment_frequency_months").notNull().default(3),
    firstPaymentDate: date("first_payment_date"),
    /** Current value of the reference rate (for example EURIBOR), for floating loans. */
    baseRatePct: numeric("base_rate_pct", { precision: 7, scale: 4 }),
    /** Interest-rate hedge on a floating loan: share of the balance hedged (0-100), type and end date. */
    hedgedPct: numeric("hedged_pct", { precision: 6, scale: 2 }),
    hedgeKind: text("hedge_kind").$type<"swap" | "cap" | "none">(),
    hedgeEndsOn: date("hedge_ends_on"),
    /** Strike of an interest-rate cap, as a reference-rate percentage. */
    capStrikePct: numeric("cap_strike_pct", { precision: 7, scale: 4 }),
    notes: text("notes"),
  },
  (t) => [orgUnique(t), orgFk("loan_legal_entity_fk", t, t.legalEntityId, legalEntity)],
);

/** The security pool. LTV is computed per loan and per property. */
export const loanProperty = pgTable(
  "loan_property",
  {
    ...orgCols(),
    loanId: uuid("loan_id").notNull(),
    propertyId: uuid("property_id").notNull(),
  },
  (t) => [
    orgFk("loan_property_loan_fk", t, t.loanId, loan),
    orgFk("loan_property_property_fk", t, t.propertyId, property),
  ],
);

/** Scheduled and actual lines are kept apart. */
export const loanScheduleLine = pgTable(
  "loan_schedule_line",
  {
    ...orgCols(),
    loanId: uuid("loan_id").notNull(),
    date: date("date").notNull(),
    principal: money("principal").notNull().default("0"),
    interest: money("interest").notNull().default("0"),
    fees: money("fees").notNull().default("0"),
    closingBalance: money("closing_balance").notNull(),
    kind: text("kind").$type<"scheduled" | "actual">().notNull().default("scheduled"),
  },
  (t) => [orgFk("loan_schedule_line_loan_fk", t, t.loanId, loan)],
);

export const loanCovenant = pgTable(
  "loan_covenant",
  {
    ...orgCols(),
    loanId: uuid("loan_id").notNull(),
    kind: text("kind").$type<"ltv" | "dscr" | "icr" | "other">().notNull(),
    /** `max`: the value must stay at or below the threshold (LTV). `min`: at or above (DSCR, ICR). */
    operator: text("operator").$type<"max" | "min">().notNull(),
    threshold: numeric("threshold", { precision: 10, scale: 4 }).notNull(),
    testFrequency: text("test_frequency").$type<"quarterly" | "semi_annual" | "annual">().notNull().default("quarterly"),
    definitionNote: text("definition_note"),
  },
  (t) => [orgUnique(t), orgFk("loan_covenant_loan_fk", t, t.loanId, loan)],
);

export const covenantTest = pgTable(
  "covenant_test",
  {
    ...orgCols(),
    covenantId: uuid("covenant_id").notNull(),
    testDate: date("test_date").notNull(),
    value: numeric("value", { precision: 10, scale: 4 }).notNull(),
    headroomPct: numeric("headroom_pct", { precision: 10, scale: 4 }).notNull(),
    result: text("result").$type<"pass" | "breach">().notNull(),
    source: text("source").$type<"computed" | "reported">().notNull().default("computed"),
  },
  (t) => [orgFk("covenant_test_covenant_fk", t, t.covenantId, loanCovenant)],
);

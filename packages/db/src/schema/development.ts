import { date, numeric, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { money, orgCols, orgFk, orgUnique } from "./_shared";
import { property, unit } from "./assets";

/** Excluded from occupancy and yield metrics until completion. */
export const developmentProject = pgTable(
  "development_project",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    name: text("name").notNull(),
    status: text("status")
      .$type<"planning" | "permitting" | "construction" | "completed" | "on_hold">()
      .notNull()
      .default("planning"),
    totalBudget: money("total_budget").notNull(),
    currency: text("currency").notNull().default("EUR"),
    plannedStart: date("planned_start"),
    plannedCompletion: date("planned_completion"),
    exitStrategy: text("exit_strategy").$type<"hold" | "sell">().notNull().default("hold"),
  },
  (t) => [orgUnique(t), orgFk("development_project_property_fk", t, t.propertyId, property)],
);

export const developmentStage = pgTable(
  "development_stage",
  {
    ...orgCols(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    plannedStart: date("planned_start"),
    plannedEnd: date("planned_end"),
    actualStart: date("actual_start"),
    actualEnd: date("actual_end"),
    pctComplete: numeric("pct_complete", { precision: 5, scale: 2 }).notNull().default("0"),
  },
  (t) => [orgFk("development_stage_project_fk", t, t.projectId, developmentProject)],
);

export const developmentBudgetLine = pgTable(
  "development_budget_line",
  {
    ...orgCols(),
    projectId: uuid("project_id").notNull(),
    category: text("category").notNull(),
    budget: money("budget").notNull(),
    committed: money("committed").notNull().default("0"),
    actual: money("actual").notNull().default("0"),
  },
  (t) => [orgFk("development_budget_line_project_fk", t, t.projectId, developmentProject)],
);

/** Sales pipeline for units built to sell. */
export const developmentSale = pgTable(
  "development_sale",
  {
    ...orgCols(),
    projectId: uuid("project_id").notNull(),
    unitId: uuid("unit_id"),
    unitLabel: text("unit_label").notNull(),
    buyerName: text("buyer_name"),
    stage: text("stage")
      .$type<"available" | "reserved" | "pre_contract" | "sold">()
      .notNull()
      .default("available"),
    listPrice: money("list_price").notNull(),
    agreedPrice: money("agreed_price"),
    currency: text("currency").notNull().default("EUR"),
    signedOn: date("signed_on"),
    collectedToDate: money("collected_to_date").notNull().default("0"),
  },
  (t) => [
    orgFk("development_sale_project_fk", t, t.projectId, developmentProject),
    orgFk("development_sale_unit_fk", t, t.unitId, unit),
  ],
);

import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { money, orgCols, orgFk, orgUnique } from "./_shared";
import { appUser } from "./identity";

/** Written nightly and on change. The dashboard reads these, never raw transactions. */
export const metricSnapshot = pgTable(
  "metric_snapshot",
  {
    ...orgCols(),
    scopeType: text("scope_type").$type<"organization" | "portfolio" | "property" | "unit">().notNull(),
    scopeId: uuid("scope_id").notNull(),
    metricKey: text("metric_key").notNull(),
    asOfDate: date("as_of_date").notNull(),
    period: text("period").notNull().default("point"),
    value: numeric("value", { precision: 20, scale: 6 }),
    currency: text("currency"),
    definitionVersion: integer("definition_version").notNull().default(1),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("metric_snapshot_uq").on(
      t.orgId,
      t.scopeType,
      t.scopeId,
      t.metricKey,
      t.asOfDate,
      t.period,
    ),
  ],
);

/** Per-organization thresholds, validated against the rule's parameter schema. */
export const insightRuleConfig = pgTable(
  "insight_rule_config",
  {
    ...orgCols(),
    ruleKey: text("rule_key").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    params: jsonb("params").notNull().default({}),
  },
  (t) => [unique().on(t.orgId, t.ruleKey)],
);

export const insightFinding = pgTable(
  "insight_finding",
  {
    ...orgCols(),
    ruleKey: text("rule_key").notNull(),
    ruleVersion: integer("rule_version").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    propertyId: uuid("property_id"),
    impactEurPerYear: money("impact_eur_per_year"),
    impactClass: text("impact_class").$type<"opportunity" | "risk">().notNull(),
    /** The numbers and links shown in the UI, frozen at detection time. */
    evidence: jsonb("evidence").notNull(),
    status: text("status")
      .$type<"open" | "acknowledged" | "dismissed" | "resolved">()
      .notNull()
      .default("open"),
    /** Who is dealing with it. */
    ownerId: uuid("owner_id").references(() => appUser.id),
    /** The day to look at it again. Until then it waits at the end of the list. */
    followUpOn: date("follow_up_on"),
    note: text("note"),
    firstSeen: date("first_seen").notNull(),
    lastSeen: date("last_seen").notNull(),
  },
  (t) => [orgUnique(t), unique("insight_finding_uq").on(t.orgId, t.ruleKey, t.entityType, t.entityId)],
);

export const insightFindingEvent = pgTable(
  "insight_finding_event",
  {
    ...orgCols(),
    findingId: uuid("finding_id").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    note: text("note"),
  },
  (t) => [orgFk("insight_finding_event_finding_fk", t, t.findingId, insightFinding)],
);

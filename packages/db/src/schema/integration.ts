import {
  boolean,
  date,
  index,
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
import { legalEntity } from "./assets";

/**
 * Connector layer. Excel import and BNR rates use it in Phase 1;
 * PSD2 bank feeds and e-Factura are later implementations of the same pipeline.
 */
export const connection = pgTable(
  "connection",
  {
    ...orgCols(),
    connectorKey: text("connector_key").notNull(),
    legalEntityId: uuid("legal_entity_id"),
    status: text("status").$type<"active" | "paused" | "error">().notNull().default("active"),
    /** A reference to a secret in the vault. Credentials are never stored here. */
    credentialsRef: text("credentials_ref"),
    config: jsonb("config").notNull().default({}),
    cursor: text("cursor"),
  },
  (t) => [orgUnique(t), orgFk("connection_legal_entity_fk", t, t.legalEntityId, legalEntity)],
);

export const syncRun = pgTable(
  "sync_run",
  {
    ...orgCols(),
    connectionId: uuid("connection_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").$type<"running" | "succeeded" | "failed">().notNull().default("running"),
    counts: jsonb("counts"),
    error: text("error"),
  },
  (t) => [orgUnique(t), orgFk("sync_run_connection_fk", t, t.connectionId, connection)],
);

/** Immutable. Stored before anything else happens, so a sync can be replayed. */
export const rawPayload = pgTable(
  "raw_payload",
  {
    ...orgCols(),
    syncRunId: uuid("sync_run_id"),
    importBatchId: uuid("import_batch_id"),
    externalId: text("external_id"),
    contentHash: text("content_hash").notNull(),
    contentType: text("content_type").notNull(),
    body: text("body").notNull(),
  },
  (t) => [orgUnique(t), orgFk("raw_payload_sync_run_fk", t, t.syncRunId, syncRun)],
);

export const importBatch = pgTable(
  "import_batch",
  {
    ...orgCols(),
    fileName: text("file_name").notNull(),
    entityType: text("entity_type").notNull(),
    mapping: jsonb("mapping").notNull().default({}),
    status: text("status")
      .$type<"uploaded" | "validated" | "applied" | "failed" | "rolled_back">()
      .notNull()
      .default("uploaded"),
    rowCounts: jsonb("row_counts"),
  },
  (t) => [orgUnique(t)],
);

/** Saved column mappings for repeat imports. */
export const importMapping = pgTable(
  "import_mapping",
  {
    ...orgCols(),
    name: text("name").notNull(),
    entityType: text("entity_type").notNull(),
    columnMap: jsonb("column_map").notNull(),
  },
  (t) => [unique().on(t.orgId, t.entityType, t.name)],
);

/** Becomes the downloadable error report. */
export const importRowError = pgTable(
  "import_row_error",
  {
    ...orgCols(),
    batchId: uuid("batch_id").notNull(),
    rowNo: integer("row_no").notNull(),
    columnName: text("column_name"),
    code: text("code").notNull(),
    message: text("message").notNull(),
    rawRow: jsonb("raw_row"),
  },
  (t) => [orgFk("import_row_error_batch_fk", t, t.batchId, importBatch)],
);

export const bankAccount = pgTable(
  "bank_account",
  {
    ...orgCols(),
    legalEntityId: uuid("legal_entity_id"),
    name: text("name"),
    iban: text("iban").notNull(),
    bank: text("bank"),
    currency: text("currency").notNull().default("RON"),
    /** From the live bank feed. */
    balance: money("balance"),
    balanceAt: timestamp("balance_at", { withTimezone: true }),
    /** The bank connection that keeps this account up to date; none for accounts fed by statements. */
    connectionId: uuid("connection_id"),
  },
  (t) => [
    orgUnique(t),
    unique().on(t.orgId, t.iban),
    orgFk("bank_account_legal_entity_fk", t, t.legalEntityId, legalEntity),
    orgFk("bank_account_connection_fk", t, t.connectionId, connection),
  ],
);

/** Bank lines, from uploaded statements ("st:" external ids) and the live feed ("eb:"). */
export const bankTransaction = pgTable(
  "bank_transaction",
  {
    ...orgCols(),
    bankAccountId: uuid("bank_account_id").notNull(),
    externalId: text("external_id").notNull(),
    bookedOn: date("booked_on").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    counterpartyName: text("counterparty_name"),
    counterpartyIban: text("counterparty_iban"),
    reference: text("reference"),
    rawPayloadId: uuid("raw_payload_id"),
    importBatchId: uuid("import_batch_id"),
    /** Marked by a person as not rent (for example a transfer between own accounts). */
    ignored: boolean("ignored").notNull().default(false),
  },
  (t) => [
    orgUnique(t),
    unique().on(t.orgId, t.bankAccountId, t.externalId),
    orgFk("bank_transaction_account_fk", t, t.bankAccountId, bankAccount),
    orgFk("bank_transaction_raw_fk", t, t.rawPayloadId, rawPayload),
    index("bank_transaction_booked_idx").on(t.orgId, t.bankAccountId, t.bookedOn),
  ],
);

/** Payers and payees a person said to always set aside (own savings, salaries, loan instalments). */
export const bankRule = pgTable(
  "bank_rule",
  {
    ...orgCols(),
    direction: text("direction").$type<"in" | "out">().notNull(),
    /** banking.payerKey: an IBAN, or "name:" and the folded name. */
    matchKey: text("match_key").notNull(),
    label: text("label").notNull(),
  },
  (t) => [orgUnique(t), unique("bank_rule_uq").on(t.orgId, t.direction, t.matchKey)],
);

/** Staging for e-Factura invoices (UBL 2.1 / RO_CIUS). Empty in Phase 1. */
export const document = pgTable(
  "document",
  {
    ...orgCols(),
    kind: text("kind").$type<"invoice_issued" | "invoice_received">().notNull(),
    externalId: text("external_id").notNull(),
    number: text("number").notNull(),
    issueDate: date("issue_date").notNull(),
    counterpartyTaxId: text("counterparty_tax_id"),
    net: money("net").notNull(),
    vat: money("vat").notNull(),
    total: money("total").notNull(),
    currency: text("currency").notNull(),
    rawPayloadId: uuid("raw_payload_id"),
  },
  (t) => [
    unique().on(t.orgId, t.kind, t.externalId),
    orgFk("document_raw_fk", t, t.rawPayloadId, rawPayload),
  ],
);

/** Links actuals (bank transactions, documents) to expected records (charges, expenses). */
export const reconciliationMatch = pgTable(
  "reconciliation_match",
  {
    ...orgCols(),
    actualType: text("actual_type").$type<"bank_transaction" | "document" | "payment">().notNull(),
    actualId: uuid("actual_id").notNull(),
    expectedType: text("expected_type").$type<"charge" | "expense" | "payment" | "einvoice_received">().notNull(),
    expectedId: uuid("expected_id").notNull(),
    amount: money("amount").notNull(),
    rule: text("rule").notNull(),
    confidence: numeric("confidence", { precision: 5, scale: 4 }).notNull(),
    status: text("status").$type<"proposed" | "confirmed" | "rejected">().notNull().default("proposed"),
    automatic: boolean("automatic").notNull().default(true),
    decidedBy: uuid("decided_by"),
  },
  (t) => [unique().on(t.orgId, t.actualType, t.actualId, t.expectedType, t.expectedId), index("reconciliation_match_expected_idx").on(t.orgId, t.expectedType, t.expectedId)],
);

import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { money, orgCols, orgFk, orgUnique } from "./_shared";
import { legalEntity, property } from "./assets";
import { lease, tenant } from "./leasing";
import { connection } from "./integration";

/**
 * RO e-Factura through ANAF's SPV. Invoices Nerva issues from charges, invoices suppliers send
 * that ANAF delivers, the rules that book them, and the encrypted OAuth tokens.
 *
 * Status of an issued invoice:
 *   draft     built from charges, editable, no number yet
 *   issued    numbered; the 5-working-day clock to ANAF runs from its date
 *   sent      uploaded; ANAF gave an upload index and is processing it
 *   accepted  ANAF validated it ("ok"); the signed copy is stored
 *   rejected  ANAF refused it ("nok" or "XML cu erori"); fix and send again under the same number
 *   cancelled a draft dropped, or an accepted invoice reversed by a storno
 */
export type EInvoiceStatus = "draft" | "issued" | "sent" | "accepted" | "rejected" | "cancelled";

export const einvoice = pgTable(
  "einvoice",
  {
    ...orgCols(),
    legalEntityId: uuid("legal_entity_id").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    leaseId: uuid("lease_id"),
    kind: text("kind").$type<"invoice" | "storno">().notNull().default("invoice"),
    /** The invoice this storno reverses. */
    correctsId: uuid("corrects_id"),
    number: text("number"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date"),
    currency: text("currency").notNull().default("RON"),
    /** RON per EUR at the BNR rate used for the conversion, and its date. */
    fxRate: numeric("fx_rate", { precision: 14, scale: 6 }),
    fxDate: date("fx_date"),
    net: money("net").notNull(),
    vat: money("vat").notNull(),
    total: money("total").notNull(),
    /** Lines and notes as built (efactura.Line[] and string[]), kept so the XML can be rebuilt. */
    lines: jsonb("lines").notNull(),
    notes: jsonb("notes").notNull().default([]),
    exemptionReason: text("exemption_reason"),
    /** Charges this invoice covers; a charge is on at most one live invoice. */
    chargeIds: uuid("charge_ids").array().notNull().default([]),
    /** A private person: sent through the B2C upload with 13 zeros as the tax code. */
    b2c: boolean("b2c").notNull().default(false),
    status: text("status").$type<EInvoiceStatus>().notNull().default("draft"),
    /** Last day it can reach ANAF: 5 working days after the issue date. */
    deadline: date("deadline"),
    /** The day it was really issued. It can be later than the date written on it. */
    issuedOn: date("issued_on"),
    environment: text("environment").$type<"test" | "prod">(),
    uploadId: text("upload_id"),
    downloadId: text("download_id"),
    anafErrors: jsonb("anaf_errors").notNull().default([]),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** The XML sent, and ANAF's signed answer (ZIP), in file_blob. */
    xmlBlobId: uuid("xml_blob_id"),
    signedBlobId: uuid("signed_blob_id"),
  },
  (t) => [
    orgUnique(t),
    unique("einvoice_number_uq").on(t.orgId, t.legalEntityId, t.number),
    orgFk("einvoice_entity_fk", t, t.legalEntityId, legalEntity),
    orgFk("einvoice_tenant_fk", t, t.tenantId, tenant),
    orgFk("einvoice_lease_fk", t, t.leaseId, lease),
    index("einvoice_status_idx").on(t.orgId, t.status),
  ],
);

/** An invoice a supplier sent to one of the organization's companies, delivered by ANAF. */
export const einvoiceReceived = pgTable(
  "einvoice_received",
  {
    ...orgCols(),
    legalEntityId: uuid("legal_entity_id"),
    /** ANAF's message id (the download id) and the supplier's upload index. */
    messageId: text("message_id").notNull(),
    uploadId: text("upload_id"),
    environment: text("environment").$type<"test" | "prod">().notNull().default("prod"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    supplierCui: text("supplier_cui"),
    supplierName: text("supplier_name"),
    number: text("number"),
    issueDate: date("issue_date"),
    dueDate: date("due_date"),
    currency: text("currency"),
    net: money("net"),
    vat: money("vat"),
    total: money("total"),
    /** efactura.ParsedInvoice */
    parsed: jsonb("parsed"),
    /** efactura.Suggestion at the time it arrived. */
    suggestion: jsonb("suggestion"),
    status: text("status").$type<"new" | "booked" | "ignored">().notNull().default("new"),
    propertyId: uuid("property_id"),
    expenseIds: uuid("expense_ids").array().notNull().default([]),
    bookedAt: timestamp("booked_at", { withTimezone: true }),
    /** Day the bank payment that settled it was booked. */
    paidOn: date("paid_on"),
    xmlBlobId: uuid("xml_blob_id"),
    signedBlobId: uuid("signed_blob_id"),
  },
  (t) => [
    orgUnique(t),
    unique("einvoice_received_message_uq").on(t.orgId, t.messageId),
    orgFk("einvoice_received_entity_fk", t, t.legalEntityId, legalEntity),
    orgFk("einvoice_received_property_fk", t, t.propertyId, property),
    index("einvoice_received_status_idx").on(t.orgId, t.status),
  ],
);

/** How a supplier's invoices are booked: learned from the first one, applied to the next. */
export const supplierRule = pgTable(
  "supplier_rule",
  {
    ...orgCols(),
    supplierCui: text("supplier_cui").notNull(),
    supplierName: text("supplier_name"),
    propertyId: uuid("property_id"),
    costLine: text("cost_line").notNull(),
    recoverable: boolean("recoverable").notNull().default(false),
    /** Book without asking when the rule applies. */
    autoBook: boolean("auto_book").notNull().default(false),
    used: integer("used").notNull().default(0),
  },
  (t) => [orgUnique(t), unique("supplier_rule_cui_uq").on(t.orgId, t.supplierCui), orgFk("supplier_rule_property_fk", t, t.propertyId, property)],
);

/**
 * Secrets of a connection, encrypted with AES-256-GCM before they reach the database. Kept out of
 * the audit log and never sent to the browser.
 */
export const connectionSecret = pgTable(
  "connection_secret",
  {
    ...orgCols(),
    connectionId: uuid("connection_id").notNull(),
    ciphertext: text("ciphertext").notNull(),
  },
  (t) => [orgUnique(t), unique("connection_secret_uq").on(t.orgId, t.connectionId), orgFk("connection_secret_connection_fk", t, t.connectionId, connection)],
);

/** Every call to ANAF: what, when, how long and the outcome. No payloads, no tokens. */
export const anafLog = pgTable(
  "anaf_log",
  {
    ...orgCols(),
    endpoint: text("endpoint").notNull(),
    cif: text("cif"),
    httpStatus: integer("http_status"),
    ok: boolean("ok").notNull(),
    ms: integer("ms"),
    message: text("message"),
    refId: text("ref_id"),
  },
  (t) => [index("anaf_log_created_idx").on(t.orgId, t.createdAt)],
);

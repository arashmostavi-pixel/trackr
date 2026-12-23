import { customType, foreignKey, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { orgCols, orgUnique } from "./_shared";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** File contents. Kept apart from the metadata so the audit log never copies a whole file. */
export const fileBlob = pgTable(
  "file_blob",
  {
    ...orgCols(),
    data: bytea("data").notNull(),
  },
  (t) => [orgUnique(t)],
);

/** A file attached to a record: a loan contract, a valuation report, a lease. */
export const attachment = pgTable(
  "attachment",
  {
    ...orgCols(),
    entityType: text("entity_type").$type<"loan" | "property" | "lease" | "bank_account" | "sale" | "expense">().notNull(),
    entityId: uuid("entity_id").notNull(),
    kind: text("kind").$type<"contract" | "amendment" | "schedule" | "statement" | "photo" | "invoice" | "other">().notNull().default("other"),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    blobId: uuid("blob_id").notNull(),
    note: text("note"),
  },
  (t) => [foreignKey({ name: "attachment_blob_fk", columns: [t.orgId, t.blobId], foreignColumns: [fileBlob.orgId, fileBlob.id] })],
);

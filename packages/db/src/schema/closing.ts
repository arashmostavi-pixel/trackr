import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { orgCols, orgFk } from "./_shared";
import { fileBlob } from "./files";

/**
 * A closed month: its report as it stood, kept so later entries cannot change it. The figures are
 * a gzipped JSON in file_blob, out of the audit log. Reopening soft-deletes the row.
 */
export const monthClose = pgTable(
  "month_close",
  {
    ...orgCols(),
    /** YYYY-MM */
    month: text("month").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
    closedBy: text("closed_by"),
    blobId: uuid("blob_id").notNull(),
  },
  (t) => [
    uniqueIndex("month_close_live_uq").on(t.orgId, t.month).where(sql`deleted_at is null`),
    orgFk("month_close_blob_fk", t, t.blobId, fileBlob),
  ],
);

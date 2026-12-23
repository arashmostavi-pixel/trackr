ALTER TABLE "tenant" ADD COLUMN "promised_on" date;--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "promise_note" text;--> statement-breakpoint
ALTER TABLE "charge" ADD COLUMN "lease_due_date" date;--> statement-breakpoint
ALTER TABLE "insight_finding" ADD COLUMN "follow_up_on" date;--> statement-breakpoint
ALTER TABLE "insight_finding" ADD COLUMN "note" text;--> statement-breakpoint
-- Charges on an issued invoice take the invoice's due date; the lease's own date is kept.
ALTER TABLE "charge" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "einvoice" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "charge" DISABLE TRIGGER USER;--> statement-breakpoint
UPDATE "charge" c SET "lease_due_date" = c."due_date", "due_date" = i."due_date"
FROM "einvoice" i
WHERE c."id" = ANY(i."charge_ids") AND i."kind" = 'invoice' AND i."status" <> 'cancelled' AND i."number" IS NOT NULL AND i."deleted_at" IS NULL
  AND i."due_date" IS NOT NULL AND i."due_date" <> c."due_date"
  AND NOT EXISTS (SELECT 1 FROM "einvoice" st WHERE st."corrects_id" = i."id" AND st."deleted_at" IS NULL AND st."number" IS NOT NULL AND st."status" <> 'cancelled');--> statement-breakpoint
ALTER TABLE "charge" ENABLE TRIGGER USER;
